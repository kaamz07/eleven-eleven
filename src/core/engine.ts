// The engine: storage + update rules + view state, joined behind a few plain functions.
// Still pure: no browser, no timers. The web layer calls these and asks for a scene to draw.
import type { Candle, ChartOptions, Marker, Timeframe, UpdateEvent, UpdateResult, ViewRange } from './types.ts';
import { TIMEFRAME_MS } from './types.ts';
import { type CandleStore, createStore, prepend, setAll } from './store.ts';
import { type FeedState, applyCandle, applyTick, createFeedState, gapsBetween, noteStatus, reconcile, resetFeedState } from './rules.ts';
import { type Columns, aggregate, bucketStart } from './timeframe.ts';
import * as S from './state.ts';
import { type Scene, buildScene } from './scene.ts';
import { since } from './since.ts';
import { describe as describeView } from './describe.ts';
import type { ChartReading, SinceInfo } from './types.ts';
import { read as readView } from './read.ts';

export interface Engine {
  options: ChartOptions;
  store: CandleStore;
  feed: FeedState;
  state: S.ViewState;
  /** Larger candles, rebuilt only when the data or timeframe changed. */
  cache: { version: number; tf: Timeframe; cols: Columns } | null;
  sinceCache: { version: number; anchor: number; info: SinceInfo | null } | null;
  markers: Marker[];
}

export function createEngine(options: ChartOptions): Engine {
  const store = createStore(options.maxCandles);
  return {
    options, store,
    feed: createFeedState(store, options.baseIntervalMs),
    state: S.createState(options.timeframe, options.type),
    cache: null, sinceCache: null, markers: [],
  };
}

/** Candles at the current timeframe. At the base timeframe this is the store itself (no copy). */
export function columns(e: Engine): Columns {
  const tf = e.state.timeframe;
  if (e.cache && e.cache.version === e.store.version && e.cache.tf === tf) return e.cache.cols;
  const s = e.store;
  const cols: Columns = TIMEFRAME_MS[tf] <= e.options.baseIntervalMs
    ? { length: s.length, time: s.time, open: s.open, high: s.high, low: s.low, close: s.close, volume: s.volume, count: ONES }
    : aggregate(s, TIMEFRAME_MS[tf]);
  e.cache = { version: s.version, tf, cols };
  return cols;
}
const ONES: ArrayLike<number> = new Proxy({ length: Infinity } as ArrayLike<number>, { get: (t, k) => (k === 'length' ? t.length : 1) });

export function tfMs(e: Engine): number {
  return Math.max(TIMEFRAME_MS[e.state.timeframe], e.options.baseIntervalMs);
}

export function extent(e: Engine): S.Extent | null {
  const c = columns(e);
  return c.length ? { first: c.time[0]!, last: c.time[c.length - 1]!, count: c.length } : null;
}

export function setHistory(e: Engine, candles: readonly Candle[]): void {
  setAll(e.store, candles, e.options.baseIntervalMs);
  resetFeedState(e.feed);
  e.state = S.resetView({ ...e.state, anchor: null }, extent(e));
}

export function prependHistory(e: Engine, candles: readonly Candle[]): number {
  return prepend(e.store, candles, e.options.baseIntervalMs);
}

/** One live event through the update rules. `now` is the caller's clock in ms. */
export function update(e: Engine, ev: UpdateEvent, now: number): UpdateResult {
  const before = extent(e);
  let r: UpdateResult;
  if (!ev || typeof ev !== 'object') r = { outcome: 'ignored-invalid' };
  else if (ev.type === 'tick') r = applyTick(e.feed, ev.time, ev.price, ev.volume ?? 0, ev.id);
  else if (ev.type === 'candle') r = applyCandle(e.feed, ev.candle);
  else if (ev.type === 'reconcile') r = reconcile(e.feed, ev.candles);
  else if (ev.type === 'status') {
    const wasUp = e.state.status === 'live' || e.state.status === 'delayed';
    const isUp = ev.status === 'live' || ev.status === 'delayed';
    if (wasUp !== isUp || e.state.status === 'connecting') noteStatus(e.feed, isUp, now);
    e.state = { ...e.state, status: ev.status };
    r = { outcome: 'status' };
  } else r = { outcome: 'ignored-invalid' };
  if (r.outcome !== 'status' && r.outcome !== 'ignored-invalid') e.state = S.onData(e.state, before, extent(e));
  return r;
}

export function setTimeframe(e: Engine, tf: Timeframe): void {
  if (tf === e.state.timeframe || !TIMEFRAME_MS[tf]) return;
  // Work out the new extent first, so the view lands on real candles of the new size.
  const probe: Engine = { ...e, state: { ...e.state, timeframe: tf }, cache: null };
  e.state = S.setTimeframe(e.state, tf, extent(probe));
  e.cache = probe.cache;
  e.options = { ...e.options, timeframe: tf };
}

export function setView(e: Engine, v: ViewRange): void {
  e.state = S.setView(e.state, v, extent(e));
}

/** "Since here" numbers for the chosen candle, or null. Recomputed only when data changed. */
export function sinceInfo(e: Engine): SinceInfo | null {
  const a = e.state.anchor;
  if (a === null) return null;
  const c = e.sinceCache;
  if (c && c.version === e.store.version && c.anchor === a) return c.info;
  const info = since(e.store, e.options.baseIntervalMs, a);
  e.sinceCache = { version: e.store.version, anchor: a, info };
  return info;
}

/** Choose the candle under a time (at the current timeframe), or clear with null. */
export function setAnchor(e: Engine, time: number | null): void {
  if (time !== null) {
    const tf = tfMs(e), s = e.store;
    if (!s.length) return;
    time = Math.min(Math.max(bucketStart(time, tf), s.time[0]!), s.time[s.length - 1]!);
  }
  e.state = S.setAnchor(e.state, time);
}

/** Replace the marker dots. Kept oldest first; anything that is not a real time is dropped. */
export function setMarkers(e: Engine, markers: readonly Marker[]): void {
  e.markers = markers.filter((m) => m && Number.isFinite(m.time)).slice(0, 500).sort((a, b) => a.time - b.time);
}

/** Values that are mid-ease this frame. All optional: without them the scene is the settled picture. */
export interface Motion {
  liveClose?: number;
  price?: { min: number; max: number } | null;
  fade?: number;
  pulse?: number;
  sinceAlpha?: number;
  /** Slide the view sideways by this many ms (a new candle easing in). */
  shift?: number;
}

export function scene(e: Engine, measure: (t: string, size: number, bold?: boolean) => number, tzOffsetMs: number, m: Motion = {}): Scene {
  const tf = tfMs(e), liveClose = m.liveClose;
  const state = m.shift ? { ...e.state, view: { from: e.state.view.from + m.shift, to: e.state.view.to + m.shift } } : e.state;
  return buildScene({
    markers: e.markers, price: m.price, fade: m.fade, pulse: m.pulse, sinceAlpha: m.sinceAlpha,
    state, cols: columns(e), tfMs: tf, baseMs: e.options.baseIntervalMs, options: e.options,
    tzOffsetMs, gaps: gapsBetween(e.feed, e.state.view.from - tf, e.state.view.to + tf), measure, liveClose,
    atLive: S.atLiveEdge(e.state, extent(e)),
    since: liveSince(sinceInfo(e), liveClose),
  });
}

/** While the newest price eases on screen, the "since here" numbers ease with it. */
function liveSince(info: SinceInfo | null, liveClose?: number): SinceInfo | null {
  if (!info || liveClose === undefined) return info;
  const change = liveClose - info.from;
  return { ...info, to: liveClose, change, changePct: info.from ? (change / info.from) * 100 : 0 };
}

export function describe(e: Engine, tzOffsetMs: number): string {
  return describeView(columns(e), tfMs(e), e.state.view, tzOffsetMs, e.state.status, sinceInfo(e), e.options.quietGapMs);
}

/** What is on screen, as data. */
export function read(e: Engine, tzOffsetMs: number): ChartReading | null {
  return readView(columns(e), tfMs(e), e.state.view, tzOffsetMs, e.state.status, sinceInfo(e), e.options.quietGapMs);
}
