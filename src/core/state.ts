// View state: one plain object. Every user action is a named function: state in, state out.
import type { ChartType, FeedStatus, Timeframe, ViewRange } from './types.ts';
import { TIMEFRAME_MS } from './types.ts';
import { type ViewLimits, clampView, panView, xToTime, zoomView } from './scale.ts';

export interface ViewState {
  /** Size of the whole chart in logical pixels. */
  width: number;
  height: number;
  /** Width kept for the price labels on the right, and height for the time labels below. */
  axisW: number;
  axisH: number;
  view: ViewRange;
  timeframe: Timeframe;
  type: ChartType;
  /** Pointer position, or null when the pointer is away. */
  crosshair: { x: number; y: number } | null;
  /** True while the view is glued to the newest candle. */
  follow: boolean;
  /** "Since here": start time of the chosen candle, or null. */
  anchor: number | null;
  status: FeedStatus;
}

/** Where the data starts and ends, at the current timeframe. */
export interface Extent {
  /** Start time of the oldest and newest candle. */
  first: number;
  last: number;
  count: number;
}

export interface Rect { x: number; y: number; w: number; h: number }

export const MIN_CANDLE_PX = 2;
export const MAX_CANDLE_PX = 60;
const DEFAULT_CANDLE_PX = 9;
/** Empty room kept right of the newest candle, as a share of the plot width. */
const RIGHT_ROOM = 0.06;

export function createState(timeframe: Timeframe, type: ChartType): ViewState {
  return {
    width: 0, height: 0, axisW: 64, axisH: 26,
    view: { from: 0, to: 1 }, timeframe, type,
    crosshair: null, follow: true, anchor: null, status: 'connecting',
  };
}

export function plotRect(s: ViewState): Rect {
  return { x: 0, y: 0, w: Math.max(1, s.width - s.axisW), h: Math.max(1, s.height - s.axisH) };
}

export function tfMs(s: ViewState): number {
  return TIMEFRAME_MS[s.timeframe];
}

export function limits(s: ViewState, e: Extent | null): ViewLimits {
  const tf = tfMs(s), w = plotRect(s).w;
  const minSpan = (w / MAX_CANDLE_PX) * tf;
  const maxSpan = (w / MIN_CANDLE_PX) * tf;
  if (!e) return { minSpan, maxSpan, minFrom: -Infinity, maxTo: Infinity };
  // You can scroll until only a sliver of data is left on screen, never into pure emptiness.
  const span = s.view.to - s.view.from;
  return { minSpan, maxSpan, minFrom: e.first - span * 0.5, maxTo: e.last + tf + span * 0.5 };
}

/** The view that shows the newest candles with a little room on the right. */
export function liveView(s: ViewState, e: Extent, span: number): ViewRange {
  const to = e.last + tfMs(s) + span * RIGHT_ROOM;
  return { from: to - span, to };
}

/** True if the newest candle is on screen (so new prices are visible as they arrive). */
export function atLiveEdge(s: ViewState, e: Extent | null): boolean {
  return !e || s.view.to >= e.last + tfMs(s) * 0.5;
}

/** First view after data is loaded. */
export function resetView(s: ViewState, e: Extent | null): ViewState {
  if (!e) return s;
  const span = (plotRect(s).w / DEFAULT_CANDLE_PX) * tfMs(s);
  return { ...s, view: liveView(s, e, span), follow: true };
}

/** The chart's box changed size. Candles keep their width; the right edge stays put. */
export function resize(s: ViewState, width: number, height: number, e: Extent | null): ViewState {
  if (width === s.width && height === s.height) return s;
  const oldW = plotRect(s).w;
  const next = { ...s, width, height };
  const newW = plotRect(next).w;
  if (s.width <= 0 || !e) return s.width <= 0 ? resetView(next, e) : next;
  const span = ((s.view.to - s.view.from) / oldW) * newW;
  next.view = clampView({ from: s.view.to - span, to: s.view.to }, limits(next, e));
  return next;
}

/** The price axis needs a different width. Keeps candle width and right edge, like a resize. */
export function setAxisWidth(s: ViewState, axisW: number, e: Extent | null): ViewState {
  if (axisW === s.axisW) return s;
  const oldW = plotRect(s).w;
  const next = { ...s, axisW };
  const span = ((s.view.to - s.view.from) / oldW) * plotRect(next).w;
  next.view = clampView({ from: s.view.to - span, to: s.view.to }, limits(next, e));
  return next;
}

/** Drag: move the view by a number of pixels (positive = drag right = see older data). */
export function panBy(s: ViewState, dxPx: number, e: Extent | null): ViewState {
  const p = plotRect(s);
  const dt = (-dxPx / p.w) * (s.view.to - s.view.from);
  const view = panView(s.view, dt, limits(s, e));
  const next = { ...s, view };
  next.follow = atLiveEdge(next, e);
  return next;
}

/** Wheel or pinch: zoom around the pixel x. Factor below 1 zooms in. */
export function zoomAt(s: ViewState, x: number, factor: number, e: Extent | null): ViewState {
  const p = plotRect(s);
  let anchor = xToTime(Math.min(Math.max(x, p.x), p.x + p.w), s.view, p.x, p.w);
  // While following live, zoom around the newest candle so it does not slide away.
  if (s.follow && e) anchor = Math.min(anchor, e.last + tfMs(s));
  const lim = limits(s, e);
  const span = s.view.to - s.view.from;
  const nextSpan = Math.min(Math.max(span * factor, lim.minSpan), lim.maxSpan);
  let view: ViewRange;
  if (s.follow && e) view = liveView(s, e, nextSpan);
  else view = zoomView(s.view, anchor, factor, { ...lim, minFrom: e ? e.first - nextSpan * 0.5 : -Infinity, maxTo: e ? e.last + tfMs(s) + nextSpan * 0.5 : Infinity });
  const next = { ...s, view };
  next.follow = atLiveEdge(next, e);
  return next;
}

export function setCrosshair(s: ViewState, x: number, y: number): ViewState {
  return { ...s, crosshair: { x, y } };
}

export function clearCrosshair(s: ViewState): ViewState {
  return s.crosshair ? { ...s, crosshair: null } : s;
}

/** Jump back to the newest candle, keeping the zoom level. */
export function goLive(s: ViewState, e: Extent | null): ViewState {
  if (!e) return s;
  return { ...s, view: liveView(s, e, s.view.to - s.view.from), follow: true };
}

/** Set the visible span directly. */
export function setView(s: ViewState, v: ViewRange, e: Extent | null): ViewState {
  if (!(v.to > v.from)) return s;
  const next = { ...s, view: clampView(v, { ...limits(s, e), minFrom: e ? e.first - (v.to - v.from) * 0.5 : -Infinity, maxTo: e ? e.last + tfMs(s) + (v.to - v.from) * 0.5 : Infinity }) };
  next.follow = atLiveEdge(next, e);
  return next;
}

/**
 * Switch timeframe. The same number of candles stays on screen, and the same moment
 * stays in view: the live edge if we were following it, otherwise the middle of the screen.
 */
export function setTimeframe(s: ViewState, tf: Timeframe, e: Extent | null): ViewState {
  if (tf === s.timeframe) return s;
  const candles = (s.view.to - s.view.from) / tfMs(s);
  const mid = (s.view.from + s.view.to) / 2;
  const next: ViewState = { ...s, timeframe: tf };
  const span = candles * TIMEFRAME_MS[tf];
  if (!e) { next.view = { from: mid - span / 2, to: mid + span / 2 }; return next; }
  if (s.follow) { next.view = liveView(next, e, span); return next; }
  next.view = clampView({ from: mid - span / 2, to: mid + span / 2 }, { ...limits(next, e), minFrom: e.first - span * 0.5, maxTo: e.last + TIMEFRAME_MS[tf] + span * 0.5 });
  next.follow = atLiveEdge(next, e);
  return next;
}

/** New data arrived. If we are following live and a new candle started, slide along with it. */
export function onData(s: ViewState, before: Extent | null, after: Extent | null): ViewState {
  if (!after) return s;
  if (!before) return resetView(s, after);
  if (s.follow && after.last > before.last) return { ...s, view: liveView(s, after, s.view.to - s.view.from) };
  return s;
}

/** "Since here": choose a candle (by its start time), or pass null to clear. */
export function setAnchor(s: ViewState, time: number | null): ViewState {
  return { ...s, anchor: time };
}
