// Indicators: plain maths over closing prices. Each is worked out only for the candles in view
// (plus a short run-up), so the cost follows what is on screen, not how much is stored.
import type { Indicator } from './types.ts';

export interface Series {
  /** Index of the first candle these values belong to. */
  from: number;
  /** One value per candle from `from`. NaN where there are not enough candles yet. */
  values: Float64Array;
  /** Bollinger only: the outer lines. */
  upper?: Float64Array;
  lower?: Float64Array;
}

export const INDICATOR_COLORS = ['#5b9cf5', '#b07ce8', '#2bb3a3', '#e8845b'];

export function indicatorLabel(i: Indicator): string {
  return (i.kind === 'sma' ? 'MA ' : i.kind === 'ema' ? 'EMA ' : i.kind === 'bollinger' ? 'BB ' : 'RSI ') + period(i);
}

function period(i: Indicator): number {
  const p = Math.floor(i.period);
  return p >= 2 && p <= 500 ? p : i.kind === 'rsi' ? 14 : 20;
}

/**
 * Work out one indicator for candles `from` (inclusive) to `to` (exclusive).
 * `close(i)` returns candle i's closing price.
 */
export function compute(ind: Indicator, close: (i: number) => number, from: number, to: number): Series {
  const n = period(ind);
  const len = Math.max(0, to - from);
  const values = new Float64Array(len).fill(NaN);
  if (ind.kind === 'sma' || ind.kind === 'bollinger') {
    const k = ind.kind === 'bollinger' ? ind.width ?? 2 : 0;
    const upper = k ? new Float64Array(len).fill(NaN) : undefined;
    const lower = k ? new Float64Array(len).fill(NaN) : undefined;
    const a = Math.max(0, from - n + 1);
    let sum = 0, sq = 0;
    for (let i = a; i < to; i++) {
      const v = close(i);
      sum += v; sq += v * v;
      if (i - a >= n) { const old = close(i - n); sum -= old; sq -= old * old; }
      if (i >= from && i - a >= n - 1) {
        const mean = sum / n;
        values[i - from] = mean;
        if (upper && lower) {
          const sd = Math.sqrt(Math.max(0, sq / n - mean * mean));
          upper[i - from] = mean + k * sd;
          lower[i - from] = mean - k * sd;
        }
      }
    }
    return { from, values, upper, lower };
  }
  // EMA and RSI carry memory, so start a few periods early: by then the starting point no longer matters.
  const a = Math.max(0, from - n * (ind.kind === 'rsi' ? 20 : 8));
  if (ind.kind === 'ema') {
    const alpha = 2 / (n + 1);
    let ema = 0, sum = 0;
    for (let i = a; i < to; i++) {
      const v = close(i), c = i - a;
      if (c < n) { sum += v; ema = sum / (c + 1); } else ema += alpha * (v - ema);
      if (i >= from && c >= n - 1) values[i - from] = ema;
    }
    return { from, values };
  }
  // RSI, Wilder's smoothing.
  let gain = 0, loss = 0;
  for (let i = a + 1; i < to; i++) {
    const d = close(i) - close(i - 1), c = i - a;
    const up = d > 0 ? d : 0, down = d < 0 ? -d : 0;
    if (c <= n) { gain += up / n; loss += down / n; }
    else { gain = (gain * (n - 1) + up) / n; loss = (loss * (n - 1) + down) / n; }
    if (i >= from && c >= n) values[i - from] = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
  }
  return { from, values };
}
