// The chart's logic, tested in plain Node. No browser, no canvas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, setAll, prepend, candleAt } from '../src/core/store.ts';
import { createFeedState, applyTick, applyCandle, reconcile, noteStatus, gapsBetween } from '../src/core/rules.ts';
import { aggregate, visibleRange, nearestIndex } from '../src/core/timeframe.ts';
import { timeToX, xToTime, priceToY, yToPrice, fitPrice, niceStep, priceTicks, zoomView, panView, momentumStep } from '../src/core/scale.ts';
import { since } from '../src/core/since.ts';
import { describe } from '../src/core/describe.ts';
import * as E from '../src/core/engine.ts';
import * as S from '../src/core/state.ts';
import { DEFAULT_OPTIONS, THEMES, mergeOptions } from '../src/core/options.ts';
import { truncate } from '../src/core/scene.ts';
import type { Candle } from '../src/core/types.ts';

const MIN = 60_000;
const T0 = 1_800_000_000_000 - (1_800_000_000_000 % (24 * 60 * MIN));
const candle = (i: number, p = 100 + i): Candle => ({ time: T0 + i * MIN, open: p, high: p + 2, low: p - 2, close: p + 1, volume: 10 });
const history = (n: number) => Array.from({ length: n }, (_, i) => candle(i));
const feed = (n = 10, cap = 1000) => {
  const store = createStore(cap);
  setAll(store, history(n), MIN);
  return createFeedState(store, MIN);
};

// ---------- update rules ----------

test('a price goes into the candle whose minute contains it', () => {
  const f = feed();
  const r = applyTick(f, T0 + 9 * MIN + 30_000, 111);
  assert.equal(r.outcome, 'applied');
  assert.equal(r.candleTime, T0 + 9 * MIN);
  assert.equal(f.store.close[9], 111);
  assert.equal(f.store.length, 10);
});

test('a price in a new minute starts a new candle', () => {
  const f = feed();
  assert.equal(applyTick(f, T0 + 10 * MIN + 1, 120).outcome, 'applied');
  assert.deepEqual(candleAt(f.store, 10), { time: T0 + 10 * MIN, open: 120, high: 120, low: 120, close: 120, volume: 0 });
});

test('the exact same price event twice is ignored the second time', () => {
  const f = feed();
  applyTick(f, T0 + 9 * MIN + 5000, 111);
  const before = f.store.version;
  assert.equal(applyTick(f, T0 + 9 * MIN + 5000, 111).outcome, 'ignored-duplicate');
  assert.equal(f.store.version, before, 'nothing changed, so nothing redraws');
});

test('a late price can widen high and low but never changes the close', () => {
  const f = feed();
  applyTick(f, T0 + 9 * MIN + 40_000, 111);
  const r = applyTick(f, T0 + 9 * MIN + 10_000, 150); // older than the price above
  assert.equal(r.outcome, 'merged');
  assert.equal(f.store.high[9], 150);
  assert.equal(f.store.close[9], 111);
  applyTick(f, T0 + 9 * MIN + 12_000, 50);
  assert.equal(f.store.low[9], 50);
  assert.equal(f.store.close[9], 111);
});

test('feeds that stamp every price to the minute: arrival order sets the close', () => {
  const f = feed();
  const t = T0 + 10 * MIN;
  for (const p of [235.5, 232.92, 232.92, 235.51, 235.5, 235.51, 239.53]) applyTick(f, t, p);
  assert.equal(f.store.close[10], 239.53);
  applyTick(f, t, 235.5);
  assert.equal(f.store.close[10], 235.5, 'a price seen earlier in the minute can be the newest again');
  assert.equal(f.store.high[10], 239.53);
  assert.equal(f.counts['ignored-duplicate'], 1, 'only the immediate repeat (232.92 twice) changed nothing');
});

test('when the feed gives ids, a repeated id is a duplicate whatever its price', () => {
  const f = feed();
  applyTick(f, T0 + 10 * MIN, 120, 0, 'a1');
  applyTick(f, T0 + 10 * MIN, 121, 0, 'a2');
  assert.equal(applyTick(f, T0 + 10 * MIN, 120, 0, 'a1').outcome, 'ignored-duplicate');
  assert.equal(f.store.close[10], 121);
  assert.equal(applyTick(f, T0 + 10 * MIN, 120, 0, 'a3').outcome, 'applied');
});

test('a finished candle from server history never has its close moved by a live price', () => {
  const f = feed();
  const close = f.store.close[4];
  assert.equal(applyTick(f, T0 + 4 * MIN + 59_000, 104.5).outcome, 'merged');
  assert.equal(f.store.close[4], close);
});

test('a late price for an older candle is merged there, not into the newest', () => {
  const f = feed();
  applyTick(f, T0 + 10 * MIN, 120);
  const r = applyTick(f, T0 + 5 * MIN + 30_000, 500);
  assert.equal(r.outcome, 'merged');
  assert.equal(f.store.high[5], 500);
  assert.equal(f.store.close[10], 120);
});

test('a price older than everything we keep is dropped and counted', () => {
  const f = feed();
  assert.equal(applyTick(f, T0 - 60 * MIN, 90).outcome, 'dropped-too-old');
  assert.equal(f.counts['dropped-too-old'], 1);
  assert.equal(f.store.length, 10);
});

test('nonsense is rejected', () => {
  const f = feed();
  for (const p of [NaN, Infinity, 0, -5]) assert.equal(applyTick(f, T0 + 9 * MIN, p).outcome, 'ignored-invalid');
  assert.equal(applyTick(f, NaN, 100).outcome, 'ignored-invalid');
  assert.equal(applyCandle(f, { time: T0, open: 1, high: 0, low: 2, close: 1 }).outcome, 'ignored-invalid');
});

test('missing minutes are recorded as a gap, never filled with invented candles', () => {
  const f = feed();
  const r = applyTick(f, T0 + 15 * MIN + 2000, 130);
  assert.equal(r.outcome, 'gap-opened');
  assert.deepEqual(r.gap, { from: T0 + 10 * MIN, to: T0 + 15 * MIN, missing: 5, reason: 'feed-gap' });
  assert.equal(f.store.length, 11, 'only the one real candle was added');
});

test('a gap during a disconnect says so', () => {
  const f = feed();
  noteStatus(f, false, T0 + 10 * MIN + 5000);
  noteStatus(f, true, T0 + 12 * MIN + 5000);
  const r = applyTick(f, T0 + 13 * MIN, 130);
  assert.equal(r.gap?.reason, 'disconnect');
  assert.equal(r.gap?.missing, 3);
});

test('a late price inside a gap fills that minute and shrinks the gap', () => {
  const f = feed();
  applyTick(f, T0 + 15 * MIN, 130);
  assert.equal(applyTick(f, T0 + 12 * MIN + 1000, 125).outcome, 'merged');
  const gaps = gapsBetween(f, T0, T0 + 20 * MIN);
  assert.deepEqual(gaps.map((g) => g.missing), [2, 2]);
});

test('after a reconnect, server history replaces locally built candles', () => {
  const f = feed();
  applyTick(f, T0 + 10 * MIN, 120);
  applyTick(f, T0 + 14 * MIN, 140); // gap of 3
  const fresh = [10, 11, 12, 13].map((i) => candle(i, 200 + i));
  const r = reconcile(f, fresh);
  assert.equal(r.outcome, 'reconciled');
  assert.equal(r.replaced, 4);
  assert.equal(f.store.open[10], 210, 'the server candle won over the local one');
  assert.equal(gapsBetween(f, T0, T0 + 20 * MIN).length, 0, 'the gap is closed by real data');
  assert.equal(f.store.close[14], 140, 'the newest live candle is untouched');
});

test('reconcile keeps the live close of the candle still being formed', () => {
  const f = feed();
  applyTick(f, T0 + 10 * MIN + 50_000, 175);
  reconcile(f, [candle(9), { time: T0 + 10 * MIN, open: 110, high: 160, low: 105, close: 150, volume: 4 }]);
  const c = candleAt(f.store, 10);
  assert.equal(c.open, 110);
  assert.equal(c.close, 175);
  assert.equal(c.high, 175);
  assert.equal(c.low, 105);
});

test('a repeated whole candle is a duplicate; a changed one is applied', () => {
  const f = feed();
  assert.equal(applyCandle(f, candle(9)).outcome, 'ignored-duplicate');
  assert.equal(applyCandle(f, { ...candle(9), close: 300, high: 300 }).outcome, 'applied');
  assert.equal(applyCandle(f, { ...candle(3), close: 99.5 }).outcome, 'merged');
});

test('every event gets counted under exactly one outcome', () => {
  const f = feed();
  applyTick(f, T0 + 9 * MIN + 1, 100); applyTick(f, T0 + 9 * MIN + 1, 100);
  applyTick(f, T0 - MIN, 100); applyTick(f, T0 + 20 * MIN, 100); applyTick(f, T0 + 2 * MIN, 100);
  const total = Object.values(f.counts).reduce((a, b) => a + b, 0);
  assert.equal(total, 5);
  assert.deepEqual(f.counts, { 'applied': 1, 'ignored-duplicate': 1, 'dropped-too-old': 1, 'gap-opened': 1, 'merged': 1 });
});

// ---------- memory cap ----------

test('memory is capped: the oldest candles are dropped first', () => {
  const store = createStore(100);
  const f = createFeedState(store, MIN);
  for (let i = 0; i < 5000; i++) applyTick(f, T0 + i * MIN, 100 + (i % 7));
  assert.equal(store.length, 100);
  assert.equal(store.time.length, 100, 'the columns never grow');
  assert.equal(store.time[0], T0 + 4900 * MIN);
  assert.equal(store.evicted, 4900);
});

test('loading more history than the cap keeps the newest', () => {
  const store = createStore(50);
  setAll(store, history(500), MIN);
  assert.equal(store.length, 50);
  assert.equal(store.time[49], T0 + 499 * MIN);
});

test('history is cleaned: sorted, de-duplicated, bad rows removed', () => {
  const store = createStore(100);
  setAll(store, [candle(3), candle(1), candle(3, 500), { time: NaN, open: 1, high: 1, low: 1, close: 1 }, candle(2)], MIN);
  assert.deepEqual(Array.from(store.time.subarray(0, store.length)), [1, 2, 3].map((i) => T0 + i * MIN));
});

test('older history can be added on the left without touching newer candles', () => {
  const store = createStore(100);
  setAll(store, history(10).slice(5), MIN);
  const added = prepend(store, history(7), MIN);
  assert.equal(added, 5);
  assert.equal(store.length, 10);
  assert.equal(store.time[0], T0);
});

// ---------- timeframes ----------

test('five one-minute candles make one five-minute candle', () => {
  const store = createStore(100);
  setAll(store, history(10), MIN);
  const a = aggregate(store, 5 * MIN);
  assert.equal(a.length, 2);
  assert.equal(a.time[0], T0);
  assert.equal(a.open[0], 100);
  assert.equal(a.close[0], 105);
  assert.equal(a.high[0], 106);
  assert.equal(a.low[0], 98);
  assert.equal(a.volume[0], 50);
  assert.equal(a.count[0], 5);
});

test('larger candles keep gaps: an empty stretch makes no candle', () => {
  const store = createStore(100);
  setAll(store, [...history(5), ...history(25).slice(20)], MIN);
  const a = aggregate(store, 5 * MIN);
  assert.deepEqual(Array.from({ length: a.length }, (_, i) => a.time[i]), [T0, T0 + 20 * MIN]);
});

test('a partly filled larger candle says how many small candles it holds', () => {
  const store = createStore(100);
  setAll(store, history(7), MIN);
  const a = aggregate(store, 5 * MIN);
  assert.equal(a.count[1], 2);
});

test('only candles in view are picked, by binary search', () => {
  const store = createStore(20000);
  setAll(store, history(10000), MIN);
  const cols = aggregate(store, MIN);
  const [a, b] = visibleRange(cols, MIN, T0 + 5000 * MIN, T0 + 5100 * MIN);
  assert.ok(b - a <= 102 && b - a >= 100);
  assert.equal(nearestIndex(cols, MIN, T0 + 77 * MIN + 30_000), 77);
});

// ---------- scales ----------

test('time and price map to pixels and back', () => {
  const view = { from: T0, to: T0 + 100 * MIN }, range = { min: 90, max: 110 };
  for (const t of [T0, T0 + 33 * MIN, T0 + 100 * MIN]) assert.ok(Math.abs(xToTime(timeToX(t, view, 10, 800), view, 10, 800) - t) < 1e-3);
  for (const p of [90, 101.37, 110]) assert.ok(Math.abs(yToPrice(priceToY(p, range, 5, 400), range, 5, 400) - p) < 1e-9);
  assert.equal(priceToY(110, range, 5, 400), 5, 'higher prices are higher on screen');
});

test('price range fits the visible candles with a little room', () => {
  const store = createStore(100);
  setAll(store, history(10), MIN);
  const r = fitPrice(aggregate(store, MIN), 2, 5)!;
  assert.ok(r.min < 100 && r.min > 95);
  assert.ok(r.max > 106 && r.max < 111);
  assert.equal(fitPrice(aggregate(store, MIN), 3, 3), null);
});

test('axis steps are round numbers', () => {
  assert.deepEqual([0.013, 0.3, 4, 70, 1234].map(niceStep), [0.02, 0.5, 5, 100, 2000]);
  const { ticks, step } = priceTicks({ min: 48_112, max: 48_705 }, 8);
  assert.equal(step, 100);
  assert.deepEqual(ticks, [48_200, 48_300, 48_400, 48_500, 48_600, 48_700]);
});

test('zoom keeps the point under the pointer still; pan and zoom respect limits', () => {
  const lim = { minSpan: 10 * MIN, maxSpan: 1000 * MIN, minFrom: T0, maxTo: T0 + 2000 * MIN };
  const view = { from: T0 + 100 * MIN, to: T0 + 200 * MIN };
  const anchor = T0 + 130 * MIN;
  const z = zoomView(view, anchor, 0.5, lim);
  assert.equal(z.to - z.from, 50 * MIN);
  assert.ok(Math.abs((anchor - z.from) / (z.to - z.from) - 0.3) < 1e-9);
  assert.equal(zoomView(view, anchor, 0.0001, lim).to - zoomView(view, anchor, 0.0001, lim).from, lim.minSpan);
  assert.equal(panView(view, -1e12, lim).from, T0);
  assert.equal(panView(view, 1e12, lim).to, lim.maxTo);
});

test('a flick glides and then comes to rest', () => {
  let v = 2, travelled = 0, steps = 0;
  while (v !== 0 && steps < 1000) { const s = momentumStep(v, 16); v = s.velocity; travelled += s.distance; steps++; }
  assert.ok(steps < 200, 'it stops');
  assert.ok(travelled > 100 && travelled < 1000);
});

// ---------- view state ----------

const engine = (n = 600) => {
  const e = E.createEngine({ ...DEFAULT_OPTIONS, maxCandles: 5000 });
  e.state = S.resize(e.state, 1000, 500, null);
  E.setHistory(e, history(n));
  return e;
};

test('the first view shows the newest candles and follows live', () => {
  const e = engine();
  assert.ok(e.state.follow);
  assert.ok(e.state.view.to > T0 + 600 * MIN && e.state.view.from > T0);
});

test('while following, a new candle slides the view; while looking at history it does not', () => {
  const e = engine();
  const span = e.state.view.to - e.state.view.from;
  E.update(e, { type: 'tick', time: T0 + 600 * MIN, price: 700 }, 0);
  assert.equal(e.state.view.to - e.state.view.from, span);
  const to = e.state.view.to;
  e.state = S.panBy(e.state, 400, E.extent(e));
  assert.equal(e.state.follow, false);
  const parked = e.state.view;
  E.update(e, { type: 'tick', time: T0 + 601 * MIN, price: 701 }, 0);
  assert.deepEqual(e.state.view, parked, 'no layout jump while reading history');
  e.state = S.goLive(e.state, E.extent(e));
  assert.ok(e.state.follow && e.state.view.to > to);
});

test('switching timeframe keeps the same moment in the middle and the same number of candles', () => {
  const e = engine(3000);
  e.state = S.panBy(e.state, 3000, E.extent(e));
  const mid = (e.state.view.from + e.state.view.to) / 2;
  const candles = (e.state.view.to - e.state.view.from) / MIN;
  E.setTimeframe(e, '5m');
  assert.ok(Math.abs((e.state.view.from + e.state.view.to) / 2 - mid) < 1);
  assert.ok(Math.abs((e.state.view.to - e.state.view.from) / (5 * MIN) - candles) < 1e-6);
  E.setTimeframe(e, '1m');
  assert.ok(Math.abs((e.state.view.from + e.state.view.to) / 2 - mid) < 1);
});

test('resizing keeps candle width and the right edge', () => {
  const e = engine();
  const before = e.state.view, pxPerMs = S.plotRect(e.state).w / (before.to - before.from);
  e.state = S.resize(e.state, 500, 300, E.extent(e));
  assert.equal(e.state.view.to, before.to);
  assert.ok(Math.abs(S.plotRect(e.state).w / (e.state.view.to - e.state.view.from) - pxPerMs) < 1e-12);
});

// ---------- the scene ----------

const measure = (t: string, size: number) => t.length * size * 0.6;

test('the scene only contains candles in view', () => {
  const e = engine(5000);
  const sc = E.scene(e, measure, 0);
  assert.ok(sc.drawn > 50 && sc.drawn < 200, `drew ${sc.drawn} of 5000`);
  assert.ok(sc.cmds.length < 1000);
});

test('a gap is drawn as a labelled band and the line is not joined across it', () => {
  const e = engine(100);
  E.update(e, { type: 'tick', time: T0 + 130 * MIN, price: 205 }, 0);
  e.state = { ...e.state, type: 'line' };
  const sc = E.scene(e, measure, 0);
  const label = sc.cmds.find((c) => c.k === 'text' && c.text.startsWith('No data'));
  assert.ok(label, 'the band says why it is empty');
  assert.match((label as { text: string }).text, /30 min/);
  const lines = sc.cmds.filter((c) => c.k === 'path' && c.stroke);
  const gapX1 = timeToX(T0 + 100 * MIN, e.state.view, 0, S.plotRect(e.state).w);
  for (const l of lines) {
    const pts = (l as { pts: number[] }).pts;
    const xs = pts.filter((_, i) => i % 2 === 0);
    assert.ok(Math.max(...xs) <= gapX1 || Math.min(...xs) >= gapX1, 'no line segment crosses the gap');
  }
});

// ---------- since here ----------

test('since here: change, high, low, average and volume from the chosen candle to now', () => {
  const store = createStore(100);
  setAll(store, history(10), MIN);
  const s = since(store, MIN, T0 + 4 * MIN)!;
  assert.equal(s.from, 104);
  assert.equal(s.to, 110);
  assert.equal(s.change, 6);
  assert.ok(Math.abs(s.changePct - (6 / 104) * 100) < 1e-9);
  assert.equal(s.high, 111);
  assert.equal(s.low, 102);
  assert.equal(s.average, (105 + 106 + 107 + 108 + 109 + 110) / 6);
  assert.equal(s.volume, 60);
  assert.equal(s.candles, 6);
  assert.equal(s.gaps, 0);
});

test('since here updates with live prices and counts gaps inside its span', () => {
  const e = engine(10);
  E.setAnchor(e, T0 + 4 * MIN + 20_000);
  assert.equal(E.sinceInfo(e)!.time, T0 + 4 * MIN);
  E.update(e, { type: 'tick', time: T0 + 9 * MIN + 30_000, price: 150 }, 0);
  assert.equal(E.sinceInfo(e)!.to, 150);
  assert.equal(E.sinceInfo(e)!.high, 150);
  E.update(e, { type: 'tick', time: T0 + 13 * MIN, price: 90 }, 0);
  const s = E.sinceInfo(e)!;
  assert.equal(s.gaps, 1);
  assert.equal(s.missingMs, 3 * MIN);
  assert.equal(s.low, 90);
  E.setAnchor(e, null);
  assert.equal(E.sinceInfo(e), null);
});

test('since here measures from the same moment at any timeframe', () => {
  const e = engine(100);
  E.setAnchor(e, T0 + 50 * MIN);
  const a = E.sinceInfo(e)!;
  E.setTimeframe(e, '5m');
  assert.deepEqual(E.sinceInfo(e), a);
});

// ---------- the chart describes itself ----------

test('the chart can describe what it shows in one plain sentence', () => {
  const store = createStore(100);
  setAll(store, [...history(5), ...history(12).slice(8)], MIN);
  const text = describe(aggregate(store, MIN), MIN, { from: T0, to: T0 + 20 * MIN }, 0, 'live', null);
  assert.match(text, /^Price chart, 1 min candles/);
  assert.match(text, /up 12\.00%/);
  assert.match(text, /between 98\.00 and 113\.00/);
  assert.match(text, /1 gap with no data \(3 min missing\)/);
  assert.match(text, /Feed is live\.$/);
  assert.equal(describe(aggregate(createStore(4), MIN), MIN, { from: 0, to: 1 }, 0, 'connecting', null), 'Price chart. Waiting for data.');
});

test('remembered event ids are bounded', () => {
  const f = feed();
  for (let i = 0; i < 5000; i++) applyTick(f, T0 + 9 * MIN, 100 + (i % 3), 0, 'id' + i);
  assert.ok(f.recentIds.size <= 1024);
});

// ---------- polish: themes, markers, volume, high and low, motion inputs ----------

test('choosing a theme swaps every colour, and single colours can still be overridden', () => {
  const light = mergeOptions(DEFAULT_OPTIONS, { theme: 'light' });
  assert.equal(light.colors.background, THEMES.light.background);
  const custom = mergeOptions(light, { colors: { up: '#123456' } });
  assert.equal(custom.colors.up, '#123456');
  assert.equal(custom.colors.background, THEMES.light.background);
  assert.equal(mergeOptions(custom, { theme: 'dark' }).colors.up, THEMES.dark.up);
  assert.deepEqual(Object.keys(THEMES.light).sort(), Object.keys(THEMES.dark).sort());
});

test('markers in view become dots, crowded ones are thinned, and bad ones are dropped', () => {
  const e = engine(600);
  const v = e.state.view, mid = (v.from + v.to) / 2;
  E.setMarkers(e, [
    { id: 'b', time: mid, label: 'Second' }, { id: 'a', time: mid - 30 * MIN, label: 'First' },
    { id: 'c', time: mid + 1000, label: 'Too close to b' }, { id: 'old', time: v.from - 99 * MIN, label: 'Out of view' },
    { id: 'bad', time: NaN, label: 'No time' },
  ]);
  const sc = E.scene(e, measure, 0);
  assert.deepEqual(sc.markerHits.map((h) => h.marker.id), ['a', 'b']);
  assert.equal(sc.cmds.filter((c) => c.k === 'circle').length, 4);
});

test('volume bars are drawn only when the data has volume', () => {
  const bars = (e: E.Engine) => { const h = e.state.height - e.state.axisH; return E.scene(e, measure, 0).cmds.filter((c) => c.k === 'rect' && Math.abs(c.y + c.h - h) < 0.01 && c.h < h * 0.17).length; };
  const withVol = engine(600);
  const without = engine(600);
  E.setHistory(without, history(600).map((c) => ({ ...c, volume: 0 })));
  assert.ok(bars(withVol) > 10);
  assert.equal(bars(without), 0);
});

test('the highest and lowest price in view are labelled', () => {
  const e = engine(600);
  const texts = E.scene(e, measure, 0).cmds.filter((c) => c.k === 'text').map((c) => (c as { text: string }).text);
  const [a, b] = visibleRange(E.columns(e), MIN, e.state.view.from, e.state.view.to);
  let hi = -Infinity, lo = Infinity;
  for (let i = a; i < b; i++) { hi = Math.max(hi, e.store.high[i]!); lo = Math.min(lo, e.store.low[i]!); }
  assert.ok(texts.some((t) => Number(t.replace(/,/g, '')) === hi));
  assert.ok(texts.some((t) => Number(t.replace(/,/g, '')) === lo));
});

test('an easing price range is used for drawing while the fitted one is still reported', () => {
  const e = engine(600);
  const settled = E.scene(e, measure, 0);
  const eased = E.scene(e, measure, 0, { price: { min: 0, max: 10_000 } });
  assert.deepEqual(eased.target, settled.price);
  assert.deepEqual(eased.price, { min: 0, max: 10_000 });
});

test('long labels are shortened to fit', () => {
  const t = truncate('A very long headline about something', 100, 10, measure);
  assert.ok(measure(t, 10) <= 100 && t.endsWith('\u2026'));
  assert.equal(truncate('Short', 100, 10, measure), 'Short');
});

test('a top inset keeps candles below the page heading', () => {
  const e = engine(600);
  e.options = { ...e.options, topInset: 120 };
  const sc = E.scene(e, measure, 0);
  const [a, b] = visibleRange(E.columns(e), MIN, e.state.view.from, e.state.view.to);
  let hi = -Infinity;
  for (let i = a; i < b; i++) hi = Math.max(hi, e.store.high[i]!);
  assert.ok(priceToY(hi, sc.price!, 0, e.state.height - e.state.axisH) >= 120);
});

// ---------- indicators ----------

test('a moving average is the mean of the last N closes, and blank before there are N', async () => {
  const { compute } = await import('../src/core/indicators.ts');
  const closes = [1, 2, 3, 4, 5, 6];
  const s = compute({ kind: 'sma', period: 3 }, (i) => closes[i]!, 0, 6);
  assert.ok(Number.isNaN(s.values[1]!));
  assert.deepEqual(Array.from(s.values.slice(2)), [2, 3, 4, 5]);
});

test('an indicator worked out for the view only matches one worked out over everything', async () => {
  const { compute } = await import('../src/core/indicators.ts');
  const closes = Array.from({ length: 2000 }, (_, i) => 100 + Math.sin(i / 7) * 5 + Math.cos(i / 31) * 9);
  const c = (i: number) => closes[i]!;
  for (const ind of [{ kind: 'sma', period: 20 }, { kind: 'ema', period: 20 }, { kind: 'rsi', period: 14 }, { kind: 'bollinger', period: 20 }] as const) {
    const all = compute(ind, c, 0, 2000), part = compute(ind, c, 1500, 1600);
    for (let i = 1500; i < 1600; i++) assert.ok(Math.abs(all.values[i]! - part.values[i - 1500]!) < 1e-6, ind.kind);
  }
});

test('Bollinger lines sit either side of the average; RSI stays between 0 and 100', async () => {
  const { compute } = await import('../src/core/indicators.ts');
  const closes = Array.from({ length: 300 }, (_, i) => 100 + Math.sin(i / 5) * 10);
  const c = (i: number) => closes[i]!;
  const bb = compute({ kind: 'bollinger', period: 20 }, c, 0, 300);
  for (let i = 19; i < 300; i++) assert.ok(bb.upper![i]! >= bb.values[i]! && bb.lower![i]! <= bb.values[i]!);
  const rsi = compute({ kind: 'rsi', period: 14 }, c, 0, 300);
  for (let i = 14; i < 300; i++) assert.ok(rsi.values[i]! >= 0 && rsi.values[i]! <= 100);
  const rising = compute({ kind: 'rsi', period: 14 }, (i) => i, 0, 50);
  assert.equal(rising.values[49], 100);
});

test('indicators are drawn, never across missing time, and RSI takes its own strip', () => {
  const e = engine(600);
  const before = E.scene(e, measure, 0);
  e.options = mergeOptions(e.options, { indicators: [{ kind: 'sma', period: 20 }, { kind: 'rsi', period: 14 }, { kind: 'nonsense', period: 3 }] });
  assert.equal(e.options.indicators.length, 2);
  const sc = E.scene(e, measure, 0);
  const paths = (s: typeof sc) => s.cmds.filter((c) => c.k === 'path' && c.stroke).length;
  assert.equal(paths(sc) - paths(before), 2);
  assert.ok(sc.cmds.some((c) => c.k === 'text' && c.text === 'MA 20'));
  assert.ok(sc.cmds.some((c) => c.k === 'text' && c.text === '70'));
  // Take ten minutes out of the middle of the view: both lines break in two there.
  const cut = history(600).filter((_, i) => i < 560 || i >= 570);
  E.setHistory(e, cut);
  assert.equal(paths(E.scene(e, measure, 0)) - paths(before), 4);
});

// ---------- the chart as data ----------

test('read() gives the facts a person would read off the chart', () => {
  const e = engine(600);
  const r = E.read(e, 0)!;
  const [a, b] = visibleRange(E.columns(e), MIN, e.state.view.from, e.state.view.to);
  assert.equal(r.candles, b - a);
  assert.equal(r.price, e.store.close[b - 1]);
  assert.equal(r.open, e.store.open[a]);
  assert.equal(r.trend, 'up');
  assert.equal(r.high.price, e.store.high[b - 1]);
  assert.equal(r.low.time, e.store.time[a]);
  assert.equal(r.gaps.length, 0);
  assert.ok(Math.abs(r.indicators.sma20! - (r.price - 9.5)) < 1e-9);
  assert.equal(r.indicators.rsi14, 100);
  assert.equal(r.summary, E.describe(e, 0));
});

test('read() reports missing time as gaps and never fills it', () => {
  const e = engine(600);
  E.setHistory(e, history(600).filter((_, i) => i < 560 || i >= 570));
  const r = E.read(e, 0)!;
  assert.deepEqual(r.gaps, [{ from: T0 + 560 * MIN, to: T0 + 570 * MIN, missingMs: 10 * MIN }]);
  assert.equal(r.missingMs, 10 * MIN);
});

test('the agent endpoint runs the same core on a server', async () => {
  const { agent } = await import('../feed/src/agent.ts');
  const src = {
    candles: async (_s: string, n: number) => ({ candles: history(Math.min(n, 900)) }),
    headlines: async () => [{ time: T0 + 880 * MIN, title: 'Something happened', source: 'Wire', url: 'https://example.com/a' }],
  };
  const r = await agent(new URL('https://x/agent?symbol=BTC/USD&timeframe=5m&candles=24'), src);
  const b = r.body as { reading: { candles: number; candleMs: number; price: number; indicators: { sma20: number | null } }; headlines: unknown[]; fresh: boolean; summary: string };
  assert.equal(r.status, 200);
  assert.equal(b.reading.candles, 24);
  assert.equal(b.reading.candleMs, 5 * MIN);
  assert.equal(b.reading.price, 1000);
  assert.ok(b.reading.indicators.sma20 !== null);
  assert.equal(b.headlines.length, 1);
  assert.equal(typeof b.fresh, 'boolean');
  assert.match(b.summary, /^BTC\/USD\. 5 min candles/);
  assert.equal((await agent(new URL('https://x/agent?timeframe=2m'), src)).status, 400);
  assert.equal((await agent(new URL('https://x/agent'), { ...src, candles: async () => ({ error: 'Unknown symbol. Use one of: A' }) })).status, 400);
});

test('the MCP server lists its tools and answers calls through the same sources', async () => {
  const { mcp, TOOLS } = await import('../feed/src/mcp.ts');
  const asked: Record<string, string>[] = [];
  const src = {
    chart: async (p: Record<string, string>) => { asked.push(p); return p.symbol === 'NOPE' ? { status: 400, body: { error: 'Unknown symbol' } } : { status: 200, body: { symbol: p.symbol, summary: 'ok' } }; },
    symbols: () => [{ symbol: 'BTC/USD' }],
    headlines: async () => ({ items: [] }),
  };
  const rpc = async (method: string, params?: unknown, id: unknown = 1) => (await mcp({ jsonrpc: '2.0', id, method, params }, src)).body as any;

  const init = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '0' } });
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.ok(init.result.capabilities.tools);
  assert.deepEqual((await mcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, src)), { status: 202 });

  const list = await rpc('tools/list');
  assert.deepEqual(list.result.tools.map((t: any) => t.name), TOOLS.map((t) => t.name));

  const read = await rpc('tools/call', { name: 'read_chart', arguments: { symbol: 'BTC/USD', timeframe: '5m', candles: 48 } });
  assert.deepEqual(asked[0], { symbol: 'BTC/USD', timeframe: '5m', candles: '48' });
  assert.equal(JSON.parse(read.result.content[0].text).summary, 'ok');
  assert.equal(read.result.isError, undefined);

  assert.equal((await rpc('tools/call', { name: 'read_chart', arguments: { symbol: 'NOPE' } })).result.isError, true);
  assert.equal((await rpc('tools/call', { name: 'read_chart', arguments: {} })).result.isError, true);
  assert.equal((await rpc('tools/call', { name: 'nope' })).error.code, -32602);
  assert.equal((await rpc('nope')).error.code, -32601);
  const batch = (await mcp([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }], src)).body as any[];
  assert.equal(batch.length, 1);
});

test('weekly candles start on Monday, and long candles can be built from daily ones', async () => {
  const { bucketStart } = await import('../src/core/timeframe.ts');
  const DAYMS = 86_400_000, WEEK = 7 * DAYMS;
  const monday = Date.UTC(2026, 11, 7); // Monday 7 December 2026
  assert.equal(new Date(monday).getUTCDay(), 1);
  assert.equal(bucketStart(monday, WEEK), monday);
  assert.equal(bucketStart(monday + 6 * DAYMS + 23 * 3_600_000, WEEK), monday);
  assert.equal(bucketStart(monday - 1, WEEK), monday - WEEK);
  assert.equal(bucketStart(monday + 5 * 3_600_000, DAYMS), monday); // other lengths are unchanged

  // Fourteen daily candles from a Monday make exactly two weekly candles.
  const days: Candle[] = [];
  for (let i = 0; i < 14; i++) days.push({ time: monday + i * DAYMS, open: 100 + i, high: 110 + i, low: 90 + i, close: 101 + i, volume: 1 });
  const e = E.createEngine(mergeOptions(DEFAULT_OPTIONS, { baseIntervalMs: DAYMS, timeframe: '1w' }));
  E.setHistory(e, days);
  const w = E.columns(e);
  assert.equal(w.length, 2);
  assert.deepEqual([w.time[0], w.time[1]], [monday, monday + WEEK]);
  assert.deepEqual([w.open[0], w.high[0], w.low[0], w.close[0], w.volume[0]], [100, 116, 90, 107, 7]);
  // A live price lands in the newest daily candle, and so in the newest week.
  E.update(e, { type: 'tick', time: monday + 13 * DAYMS + 5 * 3_600_000, price: 500 }, monday + 13 * DAYMS + 5 * 3_600_000);
  const w2 = E.columns(e);
  assert.equal(w2.length, 2);
  assert.equal(w2.close[1], 500);
  assert.equal(w2.high[1], 500);
});

test('the agent endpoint asks for hourly and daily candles on long timeframes', async () => {
  const { agent } = await import('../feed/src/agent.ts');
  const asked: (string | undefined)[] = [];
  const DAYMS = 86_400_000;
  const start = Date.UTC(2026, 0, 5);
  const src = {
    candles: async (_s: string, n: number, interval?: string) => {
      asked.push(interval);
      const step = interval === '1day' ? DAYMS : interval === '1h' ? 3_600_000 : MIN;
      const out: Candle[] = [];
      for (let i = 0; i < Math.min(n, 300); i++) out.push({ time: start + i * step, open: 10, high: 12, low: 9, close: 11 });
      return { candles: out };
    },
    headlines: async () => [],
  };
  for (const tf of ['15m', '4h', '1d', '1w']) {
    const r = await agent(new URL(`https://x/agent?symbol=BTC/USD&timeframe=${tf}&candles=10`), src);
    assert.equal(r.status, 200);
    assert.equal((r.body as { reading: { candles: number } }).reading.candles, 10);
  }
  assert.deepEqual(asked, ['1min', '1h', '1day', '1day']);
});
