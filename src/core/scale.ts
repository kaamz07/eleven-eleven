// Scale maths. Every function here takes numbers and returns numbers.
import type { ViewRange } from './types.ts';
import type { Columns } from './timeframe.ts';

// ---- time <-> x ----

export function timeToX(t: number, view: ViewRange, plotX: number, plotW: number): number {
  return plotX + ((t - view.from) / (view.to - view.from)) * plotW;
}

export function xToTime(x: number, view: ViewRange, plotX: number, plotW: number): number {
  return view.from + ((x - plotX) / plotW) * (view.to - view.from);
}

// ---- price <-> y ----

export interface PriceRange { min: number; max: number }

export function priceToY(p: number, r: PriceRange, plotY: number, plotH: number): number {
  return plotY + ((r.max - p) / (r.max - r.min)) * plotH;
}

export function yToPrice(y: number, r: PriceRange, plotY: number, plotH: number): number {
  return r.max - ((y - plotY) / plotH) * (r.max - r.min);
}

/** Fit the price range to candles [start, end), with a little air above and below. */
export function fitPrice(cols: Columns, start: number, end: number, pad = 0.08): PriceRange | null {
  let min = Infinity, max = -Infinity;
  for (let i = start; i < end; i++) {
    if (cols.low[i]! < min) min = cols.low[i]!;
    if (cols.high[i]! > max) max = cols.high[i]!;
  }
  if (min === Infinity) return null;
  let span = max - min;
  if (span <= 0) span = Math.abs(max) * 0.002 || 1; // a flat line still needs some height
  return { min: min - span * pad - (max === min ? span / 2 : 0), max: max + span * pad + (max === min ? span / 2 : 0) };
}

// ---- "nice" axis steps ----

/** The smallest step from 1, 2, 2.5, 5 (times a power of ten) that is at least `rough`. */
export function niceStep(rough: number): number {
  if (!(rough > 0) || !Number.isFinite(rough)) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(rough)));
  const f = rough / pow;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * pow;
}

export function priceTicks(r: PriceRange, maxTicks: number): { step: number; ticks: number[] } {
  const step = niceStep((r.max - r.min) / Math.max(1, maxTicks));
  const ticks: number[] = [];
  const first = Math.ceil(r.min / step);
  const last = Math.floor(r.max / step);
  for (let k = first; k <= last && ticks.length < 100; k++) ticks.push(k * step);
  return { step, ticks };
}

/** How many decimal places a step needs so that labels differ. */
export function decimalsForStep(step: number): number {
  if (!(step > 0)) return 2;
  return Math.max(0, Math.min(8, Math.ceil(-Math.log10(step) + 1e-9) + (isHalfStep(step) ? 1 : 0)));
}

function isHalfStep(step: number): boolean {
  const f = step / Math.pow(10, Math.floor(Math.log10(step) + 1e-9));
  return Math.abs(f - 2.5) < 1e-6;
}

/** Decimal places that suit a price of this size. */
export function decimalsForPrice(p: number): number {
  const a = Math.abs(p);
  return a >= 1000 ? 2 : a >= 1 ? 2 : a >= 0.01 ? 4 : 6;
}

export function formatPrice(p: number, decimals: number): string {
  const neg = p < 0;
  const s = Math.abs(p).toFixed(decimals);
  const dot = s.indexOf('.');
  let whole = dot < 0 ? s : s.slice(0, dot);
  const rest = dot < 0 ? '' : s.slice(dot);
  let out = '';
  while (whole.length > 3) { out = ',' + whole.slice(-3) + out; whole = whole.slice(0, -3); }
  return (neg ? '-' : '') + whole + out + rest;
}

// ---- time axis steps and labels ----

const M = 60_000, H = 60 * M, D = 24 * H;
const TIME_STEPS = [M, 2 * M, 5 * M, 10 * M, 15 * M, 30 * M, H, 2 * H, 3 * H, 4 * H, 6 * H, 12 * H, D, 2 * D, 7 * D, 14 * D, 30 * D, 90 * D, 365 * D];

/** The smallest clock-friendly step that keeps labels at least `minPx` apart. */
export function timeStep(spanMs: number, plotW: number, minPx: number): number {
  const rough = (spanMs / Math.max(1, plotW)) * minPx;
  for (const s of TIME_STEPS) if (s >= rough) return s;
  return TIME_STEPS[TIME_STEPS.length - 1]!;
}

/** Tick times in [from, to], lined up with the viewer's clock (tzOffsetMs = local minus UTC). */
export function timeTicks(from: number, to: number, step: number, tzOffsetMs: number): number[] {
  const ticks: number[] = [];
  let t = Math.ceil((from + tzOffsetMs) / step) * step - tzOffsetMs;
  for (; t <= to && ticks.length < 200; t += step) ticks.push(t);
  return ticks;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2 = (n: number) => (n < 10 ? '0' : '') + n;

/** Break a time into calendar parts without using the platform's date formatting. */
export function calendar(t: number, tzOffsetMs: number) {
  const local = t + tzOffsetMs;
  const days = Math.floor(local / D);
  const ms = local - days * D;
  // Days since 1970 to year/month/day (civil calendar).
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  const year = yoe + era * 400 + (month <= 2 ? 1 : 0);
  return { year, month, day, hour: Math.floor(ms / H), minute: Math.floor((ms % H) / M), second: Math.floor((ms % M) / 1000) };
}

/** Axis label: the date at midnight, otherwise the clock time. */
export function formatTick(t: number, step: number, tzOffsetMs: number): string {
  const c = calendar(t, tzOffsetMs);
  if (step >= 30 * D) return MONTHS[c.month - 1] + ' ' + c.year;
  if (step >= D || (c.hour === 0 && c.minute === 0)) return c.day + ' ' + MONTHS[c.month - 1];
  return pad2(c.hour) + ':' + pad2(c.minute);
}

/** Full label for the crosshair: "13 Dec 14:05". */
export function formatDateTime(t: number, tzOffsetMs: number, withTime = true): string {
  const c = calendar(t, tzOffsetMs);
  const d = c.day + ' ' + MONTHS[c.month - 1];
  return withTime ? d + ' ' + pad2(c.hour) + ':' + pad2(c.minute) : d + ' ' + c.year;
}

/** "45 sec", "5 min", "2 h 10 min", "3 days". */
export function formatDuration(ms: number): string {
  if (ms < M) return Math.max(1, Math.round(ms / 1000)) + ' sec';
  if (ms < H) return Math.round(ms / M) + ' min';
  if (ms < D) { const h = Math.floor(ms / H), m = Math.round((ms % H) / M); return h + ' h' + (m ? ' ' + m + ' min' : ''); }
  const d = Math.floor(ms / D), h = Math.round((ms % D) / H);
  return d + (d === 1 ? ' day' : ' days') + (h ? ' ' + h + ' h' : '');
}

// ---- zoom and pan ----

export interface ViewLimits {
  /** Smallest and largest time span that may be on screen. */
  minSpan: number;
  maxSpan: number;
  /** The view may not go further left than this, or further right than that. */
  minFrom: number;
  maxTo: number;
}

/** Keep a view inside its limits. The span is fixed first, then the position. */
export function clampView(v: ViewRange, lim: ViewLimits): ViewRange {
  let span = v.to - v.from;
  const mid = (v.from + v.to) / 2;
  const maxSpan = Math.max(lim.minSpan, lim.maxSpan);
  if (span < lim.minSpan) span = lim.minSpan; else if (span > maxSpan) span = maxSpan;
  let from = mid - span / 2;
  if (span !== v.to - v.from) from = mid - span / 2; else from = v.from;
  if (from + span > lim.maxTo) from = lim.maxTo - span;
  if (from < lim.minFrom) from = Math.min(lim.minFrom, Math.max(from, lim.maxTo - span));
  return { from, to: from + span };
}

/** Zoom by `factor` (below 1 zooms in) keeping the moment `anchor` under the same pixel. */
export function zoomView(v: ViewRange, anchor: number, factor: number, lim: ViewLimits): ViewRange {
  const span = v.to - v.from;
  const next = Math.min(Math.max(span * factor, lim.minSpan), Math.max(lim.minSpan, lim.maxSpan));
  const k = (anchor - v.from) / span;
  const from = anchor - k * next;
  return clampView({ from, to: from + next }, lim);
}

/** Slide the view by `dt` milliseconds. */
export function panView(v: ViewRange, dt: number, lim: ViewLimits): ViewRange {
  return clampView({ from: v.from + dt, to: v.to + dt }, lim);
}

/** Glide after a flick: speed fades out smoothly. Returns how far to move and the new speed. */
export function momentumStep(velocity: number, dtMs: number, halfLifeMs = 160): { distance: number; velocity: number } {
  const decay = Math.pow(0.5, dtMs / halfLifeMs);
  const next = velocity * decay;
  // Distance is the average of old and new speed over the step.
  return { distance: ((velocity + next) / 2) * dtMs, velocity: Math.abs(next) < 0.01 ? 0 : next };
}
