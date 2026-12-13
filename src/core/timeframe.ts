// Building larger candles from smaller ones. One pure function.
import { lowerBound } from './store.ts';

/** Plain columns the scene builder reads. The store itself has the same shape. */
export interface Columns {
  length: number;
  time: ArrayLike<number>;
  open: ArrayLike<number>;
  high: ArrayLike<number>;
  low: ArrayLike<number>;
  close: ArrayLike<number>;
  volume: ArrayLike<number>;
  /** How many base candles went into each candle. Less than expected means data is missing inside it. */
  count: ArrayLike<number>;
}

/**
 * Group base candles into candles of `tfMs` length. Buckets are aligned to the clock
 * (a 5-minute candle starts at :00, :05, ...). A bucket with no base candles produces
 * no candle at all: missing time is never invented.
 */
const WEEK = 604_800_000;
/** 1 January 1970 was a Thursday, so weeks counted from zero would start on Thursdays. Start them on Monday. */
const WEEK_SHIFT = 4 * 86_400_000;

/** Start of the candle of length tfMs that contains time t. */
export function bucketStart(t: number, tfMs: number): number {
  const shift = tfMs === WEEK ? WEEK_SHIFT : 0;
  return Math.floor((t - shift) / tfMs) * tfMs + shift;
}

export function aggregate(src: Omit<Columns, 'count'>, tfMs: number): Columns {
  const n = src.length;
  const time: number[] = [], open: number[] = [], high: number[] = [], low: number[] = [];
  const close: number[] = [], volume: number[] = [], count: number[] = [];
  let k = -1, bucket = NaN;
  for (let i = 0; i < n; i++) {
    const b = bucketStart(src.time[i]!, tfMs);
    if (b !== bucket) {
      bucket = b; k++;
      time[k] = b; open[k] = src.open[i]!; high[k] = src.high[i]!; low[k] = src.low[i]!;
      close[k] = src.close[i]!; volume[k] = src.volume[i]!; count[k] = 1;
    } else {
      if (src.high[i]! > high[k]!) high[k] = src.high[i]!;
      if (src.low[i]! < low[k]!) low[k] = src.low[i]!;
      close[k] = src.close[i]!; volume[k] = volume[k]! + src.volume[i]!; count[k] = count[k]! + 1;
    }
  }
  return { length: k + 1, time, open, high, low, close, volume, count };
}

/** Indexes [start, end) of the candles that overlap the time span [from, to). */
export function visibleRange(cols: Columns, tfMs: number, from: number, to: number): [number, number] {
  const start = lowerBound(cols.time, cols.length, from - tfMs + 1);
  const end = lowerBound(cols.time, cols.length, to);
  return [start, end];
}

/** Index of the candle whose time span contains t, or the nearest one. -1 if there are none. */
export function nearestIndex(cols: Columns, tfMs: number, t: number): number {
  if (!cols.length) return -1;
  const i = lowerBound(cols.time, cols.length, t - tfMs + 1);
  if (i >= cols.length) return cols.length - 1;
  if (i === 0) return 0;
  const mid = t - tfMs / 2;
  return Math.abs(cols.time[i]! - mid) < Math.abs(cols.time[i - 1]! - mid) ? i : i - 1;
}
