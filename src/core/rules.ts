// The update rules. One function per kind of event; each returns what it did.
// The table in docs/UPDATE_RULES.md is the specification; this file implements exactly that.
import type { Candle, Gap, UpdateResult } from './types.ts';
import { type CandleStore, findIndex, isValidCandle, lowerBound, removeRange, upsert, cleanCandles } from './store.ts';

/** Everything the rules need to remember between events. */
export interface FeedState {
  store: CandleStore;
  baseMs: number;
  /** The last few (time, price) pairs, to spot exact duplicates. Fixed size. */
  recentTime: Float64Array;
  recentPrice: Float64Array;
  recentAt: number;
  recentIds: Set<string | number>;
  /** Start of the first candle that arrived live (not from history). 0 if none yet. */
  liveSince: number;
  /** Spans when the feed was disconnected, as [from, to] pairs in ms. Bounded. */
  disconnects: number[];
  /** When the current disconnect began, or 0. */
  disconnectedAt: number;
  /** A running count of each outcome, for display and tests. */
  counts: Record<string, number>;
}

const RECENT = 256;
const MAX_DISCONNECTS = 64;

export function createFeedState(store: CandleStore, baseMs: number): FeedState {
  return {
    store, baseMs,
    recentTime: new Float64Array(RECENT), recentPrice: new Float64Array(RECENT), recentAt: 0, recentIds: new Set(),
    liveSince: 0, disconnects: [], disconnectedAt: 0, counts: {},
  };
}

export function resetFeedState(f: FeedState): void {
  f.recentTime.fill(0); f.recentPrice.fill(0); f.recentAt = 0; f.recentIds.clear();
  f.liveSince = 0; f.disconnects = []; f.disconnectedAt = 0;
}

function done(f: FeedState, r: UpdateResult): UpdateResult {
  f.counts[r.outcome] = (f.counts[r.outcome] ?? 0) + 1;
  return r;
}

function seenBefore(f: FeedState, time: number, price: number): boolean {
  for (let i = 0; i < RECENT; i++) if (f.recentTime[i] === time && f.recentPrice[i] === price) return true;
  return false;
}

function remember(f: FeedState, time: number, price: number): void {
  f.recentTime[f.recentAt] = time; f.recentPrice[f.recentAt] = price;
  f.recentAt = (f.recentAt + 1) % RECENT;
}

function reasonFor(f: FeedState, from: number, to: number): Gap['reason'] {
  for (let i = 0; i < f.disconnects.length; i += 2) {
    if (f.disconnects[i]! < to && f.disconnects[i + 1]! + f.baseMs > from) return 'disconnect';
  }
  if (f.disconnectedAt && f.disconnectedAt < to) return 'disconnect';
  if (f.liveSince && to >= f.liveSince) return 'feed-gap';
  return 'history-gap';
}

/** The gap (if any) between candle i-1 and candle i. Gaps are worked out from the data, never stored or invented. */
export function gapBefore(f: FeedState, i: number): Gap | undefined {
  const s = f.store;
  if (i <= 0 || i >= s.length) return undefined;
  const from = s.time[i - 1]! + f.baseMs, to = s.time[i]!;
  if (to <= from) return undefined;
  return { from, to, missing: Math.round((to - from) / f.baseMs), reason: reasonFor(f, from, to) };
}

/** All gaps that touch the time span [from, to). */
export function gapsBetween(f: FeedState, from: number, to: number): Gap[] {
  const s = f.store, out: Gap[] = [];
  let i = Math.max(1, lowerBound(s.time, s.length, from));
  for (; i < s.length && s.time[i - 1]! < to; i++) {
    const g = gapBefore(f, i);
    if (g) out.push(g);
  }
  return out;
}

/** One raw live price. */
export function applyTick(f: FeedState, time: number, price: number, volume = 0, id?: string | number): UpdateResult {
  const s = f.store;
  if (!Number.isFinite(time) || !Number.isFinite(price) || price <= 0) return done(f, { outcome: 'ignored-invalid' });
  const t = Math.floor(time / f.baseMs) * f.baseMs;
  if (s.length && t < s.time[0]!) return done(f, { outcome: 'dropped-too-old', candleTime: t });
  if (id !== undefined) {
    if (f.recentIds.has(id)) return done(f, { outcome: 'ignored-duplicate', candleTime: t });
    f.recentIds.add(id);
    // Forget the oldest ids so this never grows without limit.
    if (f.recentIds.size > RECENT * 4) for (const old of f.recentIds) { f.recentIds.delete(old); if (f.recentIds.size <= RECENT * 2) break; }
  }
  const newest = s.length ? s.time[s.length - 1]! : -Infinity;
  const i = findIndex(s, t);
  if (i >= 0) {
    // A finished candle from server history has its final close: no live price may move it.
    const lastTick = s.local[i] || t === newest ? s.lastTick[i]! : Infinity;
    // A repeat is: the same moment and price as the candle's current close (nothing would change),
    // or an older moment and price we have already taken in.
    if (id === undefined && (time === lastTick ? price === s.close[i] : time < lastTick && seenBefore(f, time, price))) {
      return done(f, { outcome: 'ignored-duplicate', candleTime: t });
    }
    remember(f, time, price);
    // The candle exists. High and low can always widen.
    if (price > s.high[i]!) s.high[i] = price;
    if (price < s.low[i]!) s.low[i] = price;
    s.volume[i] = s.volume[i]! + volume;
    // Only a price at least as new as the newest one seen may set the close.
    // Feeds that stamp to the minute send many prices with one time: arrival order decides.
    const isNewestPrice = time >= lastTick;
    if (isNewestPrice) { s.close[i] = price; s.lastTick[i] = time; }
    s.version++;
    // "applied" only when this moved the live edge forward; anything late is "merged".
    return done(f, { outcome: t === newest && isNewestPrice ? 'applied' : 'merged', candleTime: t });
  }
  remember(f, time, price);
  const candle: Candle = { time: t, open: price, high: price, low: price, close: price, volume };
  const at = upsert(s, candle, true, time);
  if (!f.liveSince) f.liveSince = t;
  if (t > newest) {
    const gap = gapBefore(f, at);
    return done(f, gap ? { outcome: 'gap-opened', candleTime: t, gap } : { outcome: 'applied', candleTime: t });
  }
  // A late price for a minute we had no candle for: it fills part of a gap.
  return done(f, { outcome: 'merged', candleTime: t });
}

/** One whole base-interval candle from a stream. */
export function applyCandle(f: FeedState, c: Candle): UpdateResult {
  const s = f.store;
  if (!c || !isValidCandle(c)) return done(f, { outcome: 'ignored-invalid' });
  const t = Math.floor(c.time / f.baseMs) * f.baseMs;
  if (s.length && t < s.time[0]!) return done(f, { outcome: 'dropped-too-old', candleTime: t });
  const newest = s.length ? s.time[s.length - 1]! : -Infinity;
  const i = findIndex(s, t);
  if (i >= 0 && s.open[i] === c.open && s.high[i] === c.high && s.low[i] === c.low
    && s.close[i] === c.close && s.volume[i] === (c.volume ?? 0)) {
    return done(f, { outcome: 'ignored-duplicate', candleTime: t });
  }
  const at = upsert(s, { ...c, time: t }, false, 0);
  if (!f.liveSince) f.liveSince = t;
  if (t > newest) {
    const gap = gapBefore(f, at);
    return done(f, gap ? { outcome: 'gap-opened', candleTime: t, gap } : { outcome: 'applied', candleTime: t });
  }
  return done(f, { outcome: t === newest ? 'applied' : 'merged', candleTime: t });
}

/**
 * Fresh server history after a reconnect. Inside the span it covers, the server's record wins:
 * locally built candles are removed and the server's candles take their place.
 * One exception: the newest candle is still being formed, so live prices newer than the
 * server's snapshot keep their close and can only widen its high and low.
 */
export function reconcile(f: FeedState, candles: readonly Candle[]): UpdateResult {
  const s = f.store;
  const clean = cleanCandles(candles ?? [], f.baseMs);
  if (!clean.length) return done(f, { outcome: 'ignored-invalid' });
  const from = clean[0]!.time, to = clean[clean.length - 1]!.time;
  const newest = s.length ? s.time[s.length - 1]! : -Infinity;
  let keep: Candle | undefined, keepTick = 0;
  if (s.length && newest <= to && newest >= from && s.local[s.length - 1]) {
    keep = { time: newest, open: s.open[s.length - 1]!, high: s.high[s.length - 1]!, low: s.low[s.length - 1]!, close: s.close[s.length - 1]!, volume: s.volume[s.length - 1]! };
    keepTick = s.lastTick[s.length - 1]!;
  }
  const a = lowerBound(s.time, s.length, from);
  const b = lowerBound(s.time, s.length, to + 1);
  removeRange(s, a, b - a);
  let replaced = 0;
  for (const c of clean) {
    if (keep && c.time === keep.time) {
      upsert(s, { time: c.time, open: c.open, high: Math.max(c.high, keep.high), low: Math.min(c.low, keep.low), close: keep.close, volume: c.volume ?? 0 }, true, keepTick);
      replaced++;
    } else if (upsert(s, c, false, 0) >= 0) replaced++;
  }
  return done(f, { outcome: 'reconciled', candleTime: from, replaced });
}

/** Tell the rules the feed went down or came back, so gaps can say why they exist. */
export function noteStatus(f: FeedState, connected: boolean, now: number): UpdateResult {
  if (!connected && !f.disconnectedAt) f.disconnectedAt = now;
  else if (connected && f.disconnectedAt) {
    f.disconnects.push(f.disconnectedAt, now);
    if (f.disconnects.length > MAX_DISCONNECTS * 2) f.disconnects.splice(0, 2);
    f.disconnectedAt = 0;
  }
  return done(f, { outcome: 'status' });
}
