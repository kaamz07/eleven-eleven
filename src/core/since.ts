// "Since here": pick one candle, get what happened from its open until now.
// One pass over plain columns. No browser, no state of its own.
import type { SinceInfo } from './types.ts';
import { lowerBound } from './store.ts';

interface Cols {
  length: number;
  time: ArrayLike<number>; open: ArrayLike<number>; high: ArrayLike<number>;
  low: ArrayLike<number>; close: ArrayLike<number>; volume: ArrayLike<number>;
}

/**
 * @param anchor start time of the chosen candle (any timeframe)
 * @param baseMs length of one stored candle
 * @param lastPrice price to measure to (defaults to the newest close)
 */
export function since(cols: Cols, baseMs: number, anchor: number, lastPrice?: number): SinceInfo | null {
  const n = cols.length;
  const i0 = lowerBound(cols.time, n, anchor);
  if (i0 >= n) return null;
  const from = cols.open[i0]!;
  const to = lastPrice ?? cols.close[n - 1]!;
  let high = -Infinity, low = Infinity, highTime = 0, lowTime = 0, sum = 0, volume = 0, gaps = 0, missingMs = 0;
  for (let i = i0; i < n; i++) {
    if (cols.high[i]! > high) { high = cols.high[i]!; highTime = cols.time[i]!; }
    if (cols.low[i]! < low) { low = cols.low[i]!; lowTime = cols.time[i]!; }
    sum += cols.close[i]!;
    volume += cols.volume[i]!;
    if (i > i0) {
      const hole = cols.time[i]! - cols.time[i - 1]! - baseMs;
      if (hole > 0) { gaps++; missingMs += hole; }
    }
  }
  if (to > high) high = to;
  if (to < low) low = to;
  return {
    time: cols.time[i0]!, from, to,
    change: to - from, changePct: from ? ((to - from) / from) * 100 : 0,
    high, low, highTime, lowTime, average: sum / (n - i0), volume,
    candles: n - i0, durationMs: cols.time[n - 1]! + baseMs - cols.time[i0]!,
    gaps, missingMs,
  };
}
