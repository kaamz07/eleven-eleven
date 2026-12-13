// Candle storage: six fixed-size number columns with a hard cap.
// Memory is allocated once and never grows. Oldest candles are dropped first.
import type { Candle } from './types.ts';

export interface CandleStore {
  readonly cap: number;
  /** How many candles are stored right now. */
  length: number;
  readonly time: Float64Array;
  readonly open: Float64Array;
  readonly high: Float64Array;
  readonly low: Float64Array;
  readonly close: Float64Array;
  readonly volume: Float64Array;
  /** Time of the newest price folded into each candle (ms). 0 for server candles. */
  readonly lastTick: Float64Array;
  /** 1 if the candle was built locally from live prices, 0 if it came from the server. */
  readonly local: Uint8Array;
  /** Goes up by one on every change, so caches know when to refresh. */
  version: number;
  /** How many candles were dropped because of the cap. */
  evicted: number;
}

export function createStore(cap: number): CandleStore {
  const n = Math.max(16, Math.floor(cap));
  return {
    cap: n, length: 0,
    time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n),
    low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n),
    lastTick: new Float64Array(n), local: new Uint8Array(n),
    version: 0, evicted: 0,
  };
}

const columns = (s: CandleStore) => [s.time, s.open, s.high, s.low, s.close, s.volume, s.lastTick, s.local] as const;

/** Index of the first candle whose time is >= t (binary search). Returns length if none. */
export function lowerBound(time: ArrayLike<number>, length: number, t: number): number {
  let lo = 0, hi = length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (time[mid]! < t) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/** Index of the candle that starts exactly at t, or -1. */
export function findIndex(s: CandleStore, t: number): number {
  const i = lowerBound(s.time, s.length, t);
  return i < s.length && s.time[i] === t ? i : -1;
}

export function clearStore(s: CandleStore): void {
  s.length = 0;
  s.version++;
}

function writeAt(s: CandleStore, i: number, c: Candle, local: boolean, lastTick: number): void {
  s.time[i] = c.time; s.open[i] = c.open; s.high[i] = c.high; s.low[i] = c.low; s.close[i] = c.close;
  s.volume[i] = c.volume ?? 0; s.lastTick[i] = lastTick; s.local[i] = local ? 1 : 0;
}

/** Remove `count` candles starting at index `from`. */
export function removeRange(s: CandleStore, from: number, count: number): void {
  if (count <= 0) return;
  for (const col of columns(s)) col.copyWithin(from, from + count, s.length);
  s.length -= count;
  s.version++;
}

/**
 * Put a candle in its sorted place. Replaces a candle with the same time.
 * If the store is full, the oldest candle is dropped to make room.
 * Returns the index it ended up at, or -1 if it was older than everything in a full store.
 */
export function upsert(s: CandleStore, c: Candle, local = false, lastTick = 0): number {
  let i = lowerBound(s.time, s.length, c.time);
  if (i < s.length && s.time[i] === c.time) {
    writeAt(s, i, c, local, lastTick);
    s.version++;
    return i;
  }
  if (s.length === s.cap) {
    if (i === 0) return -1;
    removeRange(s, 0, 1);
    s.evicted++;
    i--;
  }
  if (i < s.length) for (const col of columns(s)) col.copyWithin(i + 1, i, s.length);
  s.length++;
  writeAt(s, i, c, local, lastTick);
  s.version++;
  return i;
}

export function isValidCandle(c: Candle): boolean {
  return Number.isFinite(c.time) && Number.isFinite(c.open) && Number.isFinite(c.high)
    && Number.isFinite(c.low) && Number.isFinite(c.close) && c.high >= c.low;
}

/** Sort, drop invalid and repeated candles, and line times up to the base interval. */
export function cleanCandles(candles: readonly Candle[], baseMs: number): Candle[] {
  const out: Candle[] = [];
  const sorted = candles.filter(isValidCandle).map((c) => ({ ...c, time: Math.floor(c.time / baseMs) * baseMs }));
  sorted.sort((a, b) => a.time - b.time);
  for (const c of sorted) {
    if (out.length && out[out.length - 1]!.time === c.time) out[out.length - 1] = c;
    else out.push(c);
  }
  return out;
}

/** Replace everything. If there are more candles than the cap, the newest are kept. */
export function setAll(s: CandleStore, candles: readonly Candle[], baseMs: number): void {
  const clean = cleanCandles(candles, baseMs);
  const start = Math.max(0, clean.length - s.cap);
  s.evicted += start;
  s.length = 0;
  for (let i = start; i < clean.length; i++) writeAt(s, s.length++, clean[i]!, false, 0);
  s.version++;
}

/**
 * Add older candles in front. Only candles older than the oldest stored one are used,
 * and only as many as there is room for (the newest of them are kept).
 * Returns how many were added.
 */
export function prepend(s: CandleStore, candles: readonly Candle[], baseMs: number): number {
  let clean = cleanCandles(candles, baseMs);
  if (s.length) {
    const first = s.time[0]!;
    clean = clean.filter((c) => c.time < first);
  }
  const room = s.cap - s.length;
  if (clean.length > room) clean = clean.slice(clean.length - room);
  const k = clean.length;
  if (!k) return 0;
  for (const col of columns(s)) col.copyWithin(k, 0, s.length);
  s.length += k;
  for (let i = 0; i < k; i++) writeAt(s, i, clean[i]!, false, 0);
  s.version++;
  return k;
}

export function candleAt(s: CandleStore, i: number): Candle {
  return { time: s.time[i]!, open: s.open[i]!, high: s.high[i]!, low: s.low[i]!, close: s.close[i]!, volume: s.volume[i]! };
}
