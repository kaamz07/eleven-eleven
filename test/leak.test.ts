// Leak check: create and destroy the chart 200 times on a pretend page and prove that every
// listener, observer, timer, animation frame and element is given back, and that memory use
// returns close to where it started.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import v8 from 'node:v8';
import vm from 'node:vm';
import { createChart } from '../src/index.ts';
import type { Candle, Chart } from '../src/index.ts';
import { installFakePage } from './leak-fake-dom.ts';
import type { FakePage, Held } from './leak-fake-dom.ts';

const ROUNDS = 200;
const WARM_UP = 20;
const CANDLES = 2000;
/** Allowed growth in memory after 200 rounds. One leaked chart with its candles is far larger than 1/200 of this. */
const HEAP_ALLOWANCE_BYTES = 3 * 1024 * 1024;
const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 13, 0, 0, 0);

// Ask Node to let us run the memory cleaner on demand, without changing the npm test script.
v8.setFlagsFromString('--expose-gc');
const collect = vm.runInNewContext('gc') as () => void;

function settledHeap(): number {
  for (let i = 0; i < 4; i++) collect();
  return process.memoryUsage().heapUsed;
}

function makeCandles(count: number): Candle[] {
  let seed = 1111;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out: Candle[] = [];
  let price = 97_000;
  for (let i = 0; i < count; i++) {
    const open = price;
    const close = open + (random() - 0.5) * 120;
    out.push({
      time: START + i * MINUTE, open, close,
      high: Math.max(open, close) + random() * 40,
      low: Math.min(open, close) - random() * 40,
      volume: 1 + random() * 5,
    });
    price = close;
  }
  return out;
}

/** Send a pretend event to everything on the page that listens for it. */
function send(page: FakePage, type: string, init: Record<string, unknown>): void {
  for (const target of page.targetsListeningTo(type)) page.dispatch(target, type, init);
}

/** Use the chart the way a page and a person would, so that every moving part gets started. */
function exercise(page: FakePage, chart: Chart, container: unknown, round: number): void {
  const history = makeCandles(CANDLES);
  const last = history[history.length - 1]!;
  chart.setHistory(history);
  chart.on('crosshair', () => {});
  chart.on('view', () => {});
  chart.on('gap', () => {});
  const offStatus = chart.on('status', () => {});
  chart.update({ type: 'status', status: 'live' });
  chart.update({ type: 'tick', time: last.time + MINUTE + 1000, price: last.close + 5 });
  chart.update({ type: 'tick', time: last.time + MINUTE + 2000, price: last.close - 5 });
  chart.update({ type: 'tick', time: last.time + 6 * MINUTE, price: last.close + 9 }); // leaves a gap
  chart.update({ type: 'candle', candle: { ...last, time: last.time + 7 * MINUTE } });
  chart.update({ type: 'status', status: 'reconnecting' });
  chart.update({ type: 'reconcile', candles: history.slice(-5) });
  chart.prependHistory(history.slice(0, 50).map((c) => ({ ...c, time: c.time - 50 * MINUTE })));
  page.runFrames(2);

  chart.setTimeframe('5m');
  chart.setOptions({ type: round % 2 ? 'line' : 'area' });
  const view = chart.getView();
  chart.setView({ from: view.from - 10 * MINUTE, to: view.to });
  chart.resize();
  page.resizeTo(container, 600 + (round % 5) * 40, 300);
  page.runFrames(2);

  // Pointer: hover, then drag and let go fast so the chart keeps gliding.
  let clock = round * 1000;
  const at = (x: number, y: number, more: Record<string, unknown> = {}) => ({
    clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, timeStamp: (clock += 8), ...more,
  });
  send(page, 'pointermove', at(300, 150));
  send(page, 'pointerdown', at(300, 150, { buttons: 1 }));
  for (let x = 300; x <= 420; x += 40) send(page, 'pointermove', at(x, 150, { buttons: 1 }));
  // Every other round the chart is destroyed in the middle of the drag, with the button still down.
  if (round % 2 === 0) send(page, 'pointerup', at(420, 150));
  // Every third round: two fingers pinch, and one of them is still down at destroy.
  if (round % 3 === 0) {
    const finger = (id: number, x: number) => at(x, 150, { pointerId: id, pointerType: 'touch' });
    send(page, 'pointerdown', finger(11, 200));
    send(page, 'pointerdown', finger(12, 400));
    send(page, 'pointermove', finger(11, 240));
    send(page, 'pointermove', finger(12, 360));
    send(page, 'pointerup', finger(12, 360));
  }
  send(page, 'dblclick', at(300, 150));
  send(page, 'wheel', at(300, 150, { deltaY: -120 }));
  send(page, 'keydown', { key: 'ArrowLeft' });
  page.runFrames(1);
  send(page, 'pointermove', at(310, 160, { pointerId: 2 })); // leave a redraw waiting on purpose

  if (round % 3 === 0) offStatus();
}

/** One round. Returns what the chart was holding just before it was destroyed. */
function cycle(page: FakePage, round: number): Held {
  const container = page.container();
  const chart = createChart(container);
  exercise(page, chart, container, round);
  const live = page.held();
  chart.destroy();
  container.remove();
  return live;
}

function explain(page: FakePage, before: Held, after: Held): string {
  return `Still held after destroy. Before: ${JSON.stringify(before)}. After: ${JSON.stringify(after)}. ` +
    `Listeners left: ${page.describeListeners().join(', ') || 'none'}`;
}

test('the pretend page notices a chart that does not clean up', () => {
  const page = installFakePage();
  try {
    const before = page.held();
    const container = page.container();
    const canvas = page.document.createElement('canvas');
    container.appendChild(canvas);
    const onMove = () => {};
    canvas.addEventListener('pointermove', onMove);
    page.window.addEventListener('resize', onMove);
    const observer = new page.window.ResizeObserver(() => {});
    observer.observe(container);
    const timer = page.window.setInterval(() => {}, 1000);
    const frame = page.window.requestAnimationFrame(() => {});
    const media = page.window.matchMedia('(resolution: 2dppx)');
    media.addEventListener('change', onMove);
    container.remove(); // a careless destroy: only the element goes away

    assert.deepEqual(page.held(), { listeners: 3, observed: 1, timers: 1, frames: 1, nodes: 0 });

    canvas.removeEventListener('pointermove', onMove);
    page.window.removeEventListener('resize', onMove);
    media.removeEventListener('change', onMove);
    observer.disconnect();
    page.window.clearInterval(timer);
    page.window.cancelAnimationFrame(frame);
    assert.deepEqual(page.held(), before);
  } finally {
    page.uninstall();
  }
});

test(`creating and destroying the chart ${ROUNDS} times gives everything back`, () => {
  const page = installFakePage();
  try {
    const clean = page.held();
    // First prove the check is not empty: a living chart must be holding things for destroy to give back.
    const live = cycle(page, 0);
    assert.ok(live.listeners >= 5, `a living chart should hold listeners, saw ${live.listeners}`);
    assert.ok(live.observed >= 1, 'a living chart should be watching its container for size changes');
    assert.ok(live.frames >= 1, 'a living chart should have a redraw waiting');
    assert.ok(live.nodes > clean.nodes, 'a living chart should have added its canvas to the page');
    for (let i = 0; i < WARM_UP; i++) cycle(page, i);
    assert.deepEqual(page.held(), clean, explain(page, clean, page.held()));
    const heapBefore = settledHeap();

    for (let i = 0; i < ROUNDS; i++) {
      cycle(page, i);
      const now = page.held();
      assert.deepEqual(now, clean, `Round ${i + 1}. ${explain(page, clean, now)}`);
    }

    const grown = settledHeap() - heapBefore;
    assert.ok(
      grown < HEAP_ALLOWANCE_BYTES,
      `Memory grew by ${(grown / 1024 / 1024).toFixed(2)} MB over ${ROUNDS} rounds (allowed ${HEAP_ALLOWANCE_BYTES / 1024 / 1024} MB)`,
    );
  } finally {
    page.uninstall();
  }
});

test('a destroyed chart stays quiet: later calls and late events do nothing', () => {
  const page = installFakePage();
  try {
    const clean = page.held();
    const container = page.container();
    const chart = createChart(container);
    exercise(page, chart, container, 1);
    chart.destroy();
    chart.destroy();

    const history = makeCandles(10);
    assert.doesNotThrow(() => {
      chart.setHistory(history);
      chart.prependHistory(history);
      chart.update({ type: 'tick', time: START, price: 1 });
      chart.setTimeframe('1h');
      chart.setOptions({ type: 'line' });
      chart.resize();
      chart.setView(chart.getView());
      chart.on('view', () => {})();
      page.resizeTo(container, 500, 200);
      page.runFrames(3);
      page.runTimers();
    });
    container.remove();
    assert.deepEqual(page.held(), clean, explain(page, clean, page.held()));
  } finally {
    page.uninstall();
  }
});
