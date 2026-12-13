// TypeScript integration example. Uses only the public interface.
import { createChart } from '../src/index.ts';
import type { Candle, Chart, ChartType, Timeframe, UpdateEvent, UpdateResult } from '../src/index.ts';

const MINUTE = 60_000;

/** A small repeatable random number maker, so the sample series is the same on every load. */
function seededRandom(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = seededRandom(1111);

/** Made-up one-minute candles ending just before the current minute. */
function sampleCandles(count: number): Candle[] {
  const thisMinute = Math.floor(Date.now() / MINUTE) * MINUTE;
  const candles: Candle[] = [];
  let price = 97_000;
  for (let i = count; i >= 1; i--) {
    const open = price;
    const close = open + (random() - 0.5) * 120;
    candles.push({
      time: thisMinute - i * MINUTE,
      open,
      high: Math.max(open, close) + random() * 40,
      low: Math.min(open, close) - random() * 40,
      close,
      volume: 1 + random() * 5,
    });
    price = close;
  }
  return candles;
}

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing element #${id}`);
  return found as T;
}

const candles = sampleCandles(600);
const chart: Chart = createChart(el('chart'), { type: 'candles', timeframe: '1m' });
chart.setHistory(candles);

let gaps = 0;
const unsubscribe = [
  chart.on('status', ({ status }) => { el('status').textContent = status; }),
  chart.on('gap', () => { el('gaps').textContent = String(++gaps); }),
];

chart.update({ type: 'status', status: 'live' });

let price = candles[candles.length - 1]!.close;
let sent = 0;
const timer = setInterval(() => {
  price += (random() - 0.5) * 30;
  const event: UpdateEvent = { type: 'tick', time: Date.now(), price };
  const result: UpdateResult = chart.update(event);
  el('sent').textContent = String(++sent);
  el('outcome').textContent = result.outcome;
}, 1000);

el<HTMLSelectElement>('timeframe').addEventListener('change', (e) => {
  chart.setTimeframe((e.target as HTMLSelectElement).value as Timeframe);
});

let type: ChartType = 'candles';
el<HTMLButtonElement>('type').addEventListener('click', (e) => {
  type = type === 'candles' ? 'line' : 'candles';
  chart.setOptions({ type });
  (e.target as HTMLButtonElement).textContent = type === 'candles' ? 'Switch to line' : 'Switch to candles';
});

window.addEventListener('pagehide', (e) => {
  if (e.persisted) return; // kept for the Back button: leave the chart running
  clearInterval(timer);
  for (const off of unsubscribe) off();
  chart.destroy();
});
