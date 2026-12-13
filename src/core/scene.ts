// The scene builder: state + visible data in, a flat list of drawing instructions out.
// It never draws. A painter (canvas today, Flutter tomorrow) plays the list back.
import type { Candle, ChartOptions, CrosshairInfo, Gap, Marker, SinceInfo } from './types.ts';
import type { Columns } from './timeframe.ts';
import { bucketStart, nearestIndex, visibleRange } from './timeframe.ts';
import {
  type PriceRange, decimalsForPrice, decimalsForStep, fitPrice, formatDateTime, formatDuration, formatPrice,
  formatTick, priceTicks, priceToY, timeStep, timeTicks, timeToX, xToTime, yToPrice,
} from './scale.ts';
import { type Rect, type ViewState, plotRect } from './state.ts';
import { type Series, INDICATOR_COLORS, compute, indicatorLabel } from './indicators.ts';

export type Cmd =
  | { k: 'rect'; x: number; y: number; w: number; h: number; fill: string }
  | { k: 'line'; x1: number; y1: number; x2: number; y2: number; color: string; width: number; dash?: number[] }
  | { k: 'path'; pts: number[]; stroke?: string; width?: number; fill?: string; fade?: { to: string; y0: number; y1: number } }
  | { k: 'circle'; x: number; y: number; r: number; fill: string }
  | { k: 'alpha'; a: number }
  | { k: 'text'; text: string; x: number; y: number; color: string; size: number; align: 'left' | 'center' | 'right'; baseline: 'top' | 'middle' | 'bottom'; bold?: boolean }
  | { k: 'clip'; x: number; y: number; w: number; h: number }
  | { k: 'unclip' };

export interface SceneInput {
  state: ViewState;
  /** Candles at the current timeframe. */
  cols: Columns;
  tfMs: number;
  baseMs: number;
  options: ChartOptions;
  /** Viewer's clock offset from UTC in ms. */
  tzOffsetMs: number;
  /** Gaps in the stored data that touch the view (from the update rules). */
  gaps: Gap[];
  /** Text width in pixels. The only thing the core asks of the outside world. */
  measure: (text: string, size: number, bold?: boolean) => number;
  /** Close price to draw for the newest candle while it eases toward the real one. */
  liveClose?: number;
  /** True when the newest candle is on screen. */
  atLive: boolean;
  /** "Since here" numbers, when a candle is chosen. */
  since?: SinceInfo | null;
  markers?: readonly Marker[];
  // ---- motion: each is a value the caller eases over a few frames; leave out for a still picture ----
  /** Price range to draw with while it eases toward the fitted one (`Scene.target`). */
  price?: PriceRange | null;
  /** 0 to 1: how solid the series is (fades in after a switch). */
  fade?: number;
  /** 0 to 1: progress of the ring that spreads from the newest price after an update. */
  pulse?: number;
  /** 0 to 1: how solid the "since here" panel is. */
  sinceAlpha?: number;
}

export interface Scene {
  cmds: Cmd[];
  /** How many candles were drawn. */
  drawn: number;
  price: PriceRange | null;
  /** The price range that fits what is in view. `price` eases toward it. */
  target: PriceRange | null;
  /** Where each marker dot is, for taps. */
  markerHits: { x: number; y: number; marker: Marker }[];
  hover: CrosshairInfo | null;
  /** The width the price labels need. The caller may widen the axis to this. */
  axisWant: number;
  /** Where the "back to live" button is, if shown. */
  liveButton: Rect | null;
  /** Where the "since here" panel's close mark is, if shown. */
  sinceClose: Rect | null;
}

const REASON: Record<Gap['reason'], string> = {
  'disconnect': 'feed disconnected',
  'feed-gap': 'no prices received',
  'history-gap': 'missing in history',
};

export function buildScene(input: SceneInput): Scene {
  const { state: s, cols, tfMs, options: o, measure } = input;
  const c = o.colors, fs = o.fontSize;
  const cmds: Cmd[] = [];
  const full = plotRect(s);
  // RSI gets its own strip under the prices, when there is room for one.
  const rsiSpec = o.indicators.find((i) => i.kind === 'rsi');
  const rsiH = rsiSpec && full.h > 240 ? Math.round(Math.min(120, Math.max(64, full.h * 0.2))) : 0;
  const p = rsiH ? { ...full, h: full.h - rsiH } : full;
  const fb = full.y + full.h;
  const scene: Scene = { cmds, drawn: 0, price: null, target: null, markerHits: [], hover: null, axisWant: s.axisW, liveButton: null, sinceClose: null };
  if (s.width <= 0 || s.height <= 0) return scene;

  const [start, end] = visibleRange(cols, tfMs, s.view.from, s.view.to);
  const n = cols.length;
  const last = n - 1;
  const liveClose = input.liveClose;
  const closeAt = (i: number) => (i === last && liveClose !== undefined ? liveClose : cols.close[i]!);
  const target = fitPrice(cols, start, end);
  // A page heading over the top of the chart: fit prices below it, so candles never run under it.
  if (target && o.topInset > 0) {
    // The readout under the heading wraps to two rows on a narrow chart, and indicators add one more.
    const rows = (p.w < 420 ? 2 : 1) + (o.indicators.length ? 1 : 0);
    const keep = Math.min(0.5, (o.topInset + rows * (fs + 6) + 10) / p.h);
    target.max = target.min + (target.max - target.min) / (1 - keep);
  }
  const price = target && input.price ? input.price : target;
  scene.target = target;
  scene.price = price;
  const fade = input.fade ?? 1;
  const X = (t: number) => timeToX(t, s.view, p.x, p.w);
  const ia = Math.max(0, start - 1), ib = Math.min(n, end + 1);
  const drawn: { ind: ChartOptions['indicators'][number]; s: Series; color: string; label: string }[] = [];
  if (n) o.indicators.slice(0, 8).forEach((ind, k) => {
    if (ind.kind === 'rsi' && (!rsiH || ind !== rsiSpec)) return;
    drawn.push({ ind, s: compute(ind, closeAt, ia, ib), color: ind.color ?? INDICATOR_COLORS[k % INDICATOR_COLORS.length]!, label: indicatorLabel(ind) });
  });
  /** Split a line into unbroken stretches: a missing value or missing time ends one. */
  const runs = (v: Float64Array, from: number, emit: (pts: number[], i0: number, i1: number) => void, y: (v: number) => number) => {
    let pts: number[] = [], i0 = 0;
    for (let j = 0; j <= v.length; j++) {
      const i = from + j;
      const ok = j < v.length && v[j] === v[j];
      if (pts.length && (!ok || cols.time[i]! - cols.time[i - 1]! > tfMs)) { if (pts.length >= 4) emit(pts, i0, i); pts = []; }
      if (ok) { if (!pts.length) i0 = i; pts.push(X(cols.time[i]! + tfMs / 2), y(v[j]!)); }
    }
  };

  if (!n || !price) {
    cmds.push({ k: 'text', text: n ? 'No data in this part of the chart' : 'Waiting for data', x: p.x + p.w / 2, y: p.y + p.h / 2, color: c.text, size: fs, align: 'center', baseline: 'middle' });
  }

  // ---- grid and axis labels ----
  let decimals = o.priceDecimals ?? 2;
  if (price) {
    const { step, ticks } = priceTicks(price, Math.max(2, Math.floor(p.h / 56)));
    decimals = o.priceDecimals ?? Math.max(decimalsForStep(step), Math.min(2, decimalsForPrice(price.max)));
    let widest = 0;
    for (const t of ticks) {
      const y = priceToY(t, price, p.y, p.h);
      cmds.push({ k: 'line', x1: p.x, y1: y, x2: p.x + p.w, y2: y, color: c.grid, width: 1 });
      const label = formatPrice(t, decimals);
      widest = Math.max(widest, measure(label, fs));
      cmds.push({ k: 'text', text: label, x: p.x + p.w + 8, y, color: c.text, size: fs, align: 'left', baseline: 'middle' });
    }
    scene.axisWant = Math.ceil(Math.max(widest, measure(formatPrice(price.max, decimals), fs, true)) + 18);
  }
  const step = timeStep(s.view.to - s.view.from, p.w, 84);
  for (const t of timeTicks(s.view.from, s.view.to, step, input.tzOffsetMs)) {
    const x = X(t);
    if (x < p.x + 20 || x > p.x + p.w - 20) continue;
    cmds.push({ k: 'line', x1: x, y1: p.y, x2: x, y2: fb, color: c.grid, width: 1 });
    cmds.push({ k: 'text', text: formatTick(t, step, input.tzOffsetMs), x, y: fb + s.axisH / 2, color: c.text, size: fs, align: 'center', baseline: 'middle' });
  }
  cmds.push({ k: 'line', x1: p.x, y1: fb, x2: s.width, y2: fb, color: c.axis, width: 1 });
  cmds.push({ k: 'line', x1: p.x + p.w, y1: p.y, x2: p.x + p.w, y2: fb, color: c.axis, width: 1 });

  const bands: { x1: number; x2: number; text: string; shown: boolean }[] = [];
  cmds.push({ k: 'clip', x: p.x, y: p.y, w: p.w, h: p.h });
  if (price) {
    const Y = (v: number) => priceToY(v, price, p.y, p.h);
    const cw = (tfMs / (s.view.to - s.view.from)) * p.w;
    const lo = Math.max(1, start), hi = Math.min(n, end + 1);

    // ---- since here: tint from the chosen candle to now, and mark its starting price ----
    const si = input.since;
    if (si) {
      const ax = X(bucketStart(si.time, tfMs));
      const bx = X(cols.time[last]! + tfMs);
      if (bx > p.x && ax < p.x + p.w) {
        const x1 = Math.max(p.x, ax), x2 = Math.min(p.x + p.w, bx);
        cmds.push({ k: 'rect', x: x1, y: p.y, w: x2 - x1, h: p.h, fill: c.sinceFill });
        const y = Y(si.from);
        cmds.push({ k: 'line', x1, y1: y, x2, y2: y, color: c.accent, width: 1, dash: [1, 3] });
      }
      if (ax >= p.x && ax <= p.x + p.w) cmds.push({ k: 'line', x1: ax, y1: p.y, x2: ax, y2: p.y + p.h, color: c.accent, width: 1 });
    }

    // ---- honest gaps: missing time is shown as a marked band, never joined ----
    for (let i = lo; i < hi; i++) {
      const from = cols.time[i - 1]! + tfMs, to = cols.time[i]!;
      if (to - from <= Math.max(0, o.quietGapMs)) continue;
      const x1 = Math.max(p.x - 2, X(from)), x2 = Math.min(p.x + p.w + 2, X(to));
      if (x2 - x1 < 1) continue;
      cmds.push({ k: 'rect', x: x1, y: p.y, w: x2 - x1, h: p.h, fill: c.gapFill });
      cmds.push({ k: 'clip', x: x1, y: p.y, w: x2 - x1, h: p.h });
      for (let hx = x1 - p.h; hx < x2; hx += 10) cmds.push({ k: 'line', x1: hx, y1: p.y + p.h, x2: hx + p.h, y2: p.y, color: c.gapFill, width: 1 });
      cmds.push({ k: 'unclip' });
      cmds.push({ k: 'line', x1, y1: p.y, x2: x1, y2: p.y + p.h, color: c.gap, width: 1, dash: [3, 3] });
      cmds.push({ k: 'line', x1: x2, y1: p.y, x2, y2: p.y + p.h, color: c.gap, width: 1, dash: [3, 3] });
      let reason: Gap['reason'] = 'history-gap';
      for (const g of input.gaps) if (g.from < to && g.to > from) { reason = g.reason; if (reason === 'disconnect') break; }
      const full = 'No data \u00b7 ' + formatDuration(to - from) + ' \u00b7 ' + (reason === 'history-gap' ? o.historyGapNote : REASON[reason]);
      const short = 'No data ' + formatDuration(to - from);
      const room = x2 - x1 - 12;
      const label = measure(full, fs) <= room ? full : measure(short, fs) <= room ? short : '';
      bands.push({ x1, x2, text: full, shown: label === full });
      if (label) cmds.push({ k: 'text', text: label, x: (x1 + x2) / 2, y: p.y + p.h - 12, color: c.gap, size: fs, align: 'center', baseline: 'bottom' });
    }

    // ---- volume: faint bars along the bottom, only when the data has any ----
    if (o.volume) {
      let vmax = 0;
      for (let i = start; i < end; i++) if (cols.volume[i]! > vmax) vmax = cols.volume[i]!;
      if (vmax > 0) {
        const vh = p.h * 0.16, bw = Math.max(1, Math.floor(cw * 0.72));
        cmds.push({ k: 'alpha', a: 0.3 * fade });
        for (let i = start; i < end; i++) {
          const h = (cols.volume[i]! / vmax) * vh;
          if (h > 0) cmds.push({ k: 'rect', x: X(cols.time[i]! + tfMs / 2) - bw / 2, y: p.y + p.h - h, w: bw, h, fill: closeAt(i) >= cols.open[i]! ? c.up : c.down });
        }
      }
    }
    if (fade < 1 || o.volume) cmds.push({ k: 'alpha', a: fade });

    // ---- the series: only what is in view ----
    if (s.type === 'candles') {
      const bodyW = Math.max(1, Math.floor(cw * 0.72));
      const expected = Math.round(tfMs / input.baseMs);
      for (let i = start; i < end; i++) {
        const cl = closeAt(i), op = cols.open[i]!;
        const hi2 = Math.max(cols.high[i]!, cl), lo2 = Math.min(cols.low[i]!, cl);
        const col = cl >= op ? c.up : c.down;
        const cx = X(cols.time[i]! + tfMs / 2);
        const yo = Y(op), yc = Y(cl);
        if (bodyW >= 3) cmds.push({ k: 'line', x1: cx, y1: Y(hi2), x2: cx, y2: Y(lo2), color: col, width: 1 });
        const top = Math.min(yo, yc);
        const bh = Math.max(1, Math.abs(yc - yo));
        if (bodyW >= 3) cmds.push({ k: 'rect', x: cx - bodyW / 2, y: top, w: bodyW, h: bh, fill: col });
        else cmds.push({ k: 'rect', x: cx - bodyW / 2, y: Y(hi2), w: bodyW, h: Math.max(1, Y(lo2) - Y(hi2)), fill: col });
        // A larger candle built from fewer small candles than it should have: mark it as incomplete.
        if (expected > 1 && !o.quietGapMs && i !== last && i !== 0 && cols.count[i]! < expected && bodyW >= 3) {
          cmds.push({ k: 'rect', x: cx - 1.5, y: Y(lo2) + 4, w: 3, h: 3, fill: c.gap });
        }
      }
      scene.drawn = end - start;
    } else {
      // Line and area: one run per unbroken stretch, so a gap is never bridged.
      const a = Math.max(0, start - 1), b = Math.min(n, end + 1);
      let run: number[] = [];
      const flush = () => {
        if (run.length >= 4) {
          if (s.type === 'area') {
            const fill = run.slice();
            fill.push(run[run.length - 2]!, p.y + p.h, run[0]!, p.y + p.h);
            let top = p.y + p.h;
            for (let j = 1; j < run.length; j += 2) if (run[j]! < top) top = run[j]!;
            cmds.push({ k: 'path', pts: fill, fill: c.areaFill, fade: { to: c.areaFade, y0: top, y1: p.y + p.h } });
          }
          cmds.push({ k: 'path', pts: run, stroke: c.line, width: 1.5 });
        } else if (run.length === 2) {
          cmds.push({ k: 'rect', x: run[0]! - 1.5, y: run[1]! - 1.5, w: 3, h: 3, fill: c.line });
        }
        run = [];
      };
      for (let i = a; i < b; i++) {
        if (i > a && cols.time[i]! - cols.time[i - 1]! > tfMs) flush();
        run.push(X(cols.time[i]! + tfMs / 2), Y(closeAt(i)));
      }
      flush();
      scene.drawn = b - a;
    }
    // ---- indicators over the prices: never joined across missing time ----
    for (const d of drawn) {
      if (d.ind.kind === 'rsi') continue;
      if (d.s.upper && d.s.lower) {
        cmds.push({ k: 'alpha', a: 0.08 * fade });
        runs(d.s.upper, d.s.from, (pts, i0, i1) => {
          const back: number[] = [];
          for (let i = i1 - 1; i >= i0; i--) back.push(X(cols.time[i]! + tfMs / 2), Y(d.s.lower![i - d.s.from]!));
          cmds.push({ k: 'path', pts: pts.concat(back), fill: d.color });
        }, Y);
        cmds.push({ k: 'alpha', a: 0.55 * fade });
        runs(d.s.upper, d.s.from, (pts) => cmds.push({ k: 'path', pts, stroke: d.color, width: 1 }), Y);
        runs(d.s.lower, d.s.from, (pts) => cmds.push({ k: 'path', pts, stroke: d.color, width: 1 }), Y);
        cmds.push({ k: 'alpha', a: fade });
      }
      runs(d.s.values, d.s.from, (pts) => cmds.push({ k: 'path', pts, stroke: d.color, width: 1.25 }), Y);
    }
    if (fade < 1) cmds.push({ k: 'alpha', a: 1 });

    // ---- highest and lowest price in view ----
    if (o.highLow && end - start >= 8) {
      let ih = start, il = start;
      for (let i = start; i < end; i++) {
        if (cols.high[i]! > cols.high[ih]!) ih = i;
        if (cols.low[i]! < cols.low[il]!) il = i;
      }
      for (const [i, v] of [[ih, cols.high[ih]!], [il, cols.low[il]!]] as const) {
        const x = X(cols.time[i]! + tfMs / 2), y = Y(v);
        if (x < p.x || x > p.x + p.w || y < p.y + 2 || y > p.y + p.h - 2) continue;
        // The last-price line already says it when they would sit on top of each other.
        if (Math.abs(y - Y(closeAt(last))) < fs) continue;
        const label = formatPrice(v, decimals);
        const dir = x + 26 + measure(label, fs - 1) > p.x + p.w ? -1 : 1;
        cmds.push({ k: 'line', x1: x, y1: y, x2: x + dir * 18, y2: y, color: c.text, width: 1 });
        cmds.push({ k: 'text', text: label, x: x + dir * 22, y, color: c.text, size: fs - 1, align: dir > 0 ? 'left' : 'right', baseline: 'middle' });
      }
    }
  }
  cmds.push({ k: 'unclip' });

  // ---- RSI strip: 0 to 100, with the 30 and 70 lines ----
  const rsi = drawn.find((d) => d.ind.kind === 'rsi');
  if (rsi && rsiH) {
    const top = p.y + p.h, RY = (v: number) => top + 6 + (1 - v / 100) * (rsiH - 12);
    cmds.push({ k: 'line', x1: p.x, y1: top, x2: s.width, y2: top, color: c.axis, width: 1 });
    for (const v of [30, 70]) {
      cmds.push({ k: 'line', x1: p.x, y1: RY(v), x2: p.x + p.w, y2: RY(v), color: c.grid, width: 1, dash: [3, 3] });
      cmds.push({ k: 'text', text: String(v), x: p.x + p.w + 8, y: RY(v), color: c.text, size: fs - 1, align: 'left', baseline: 'middle' });
    }
    cmds.push({ k: 'clip', x: p.x, y: top, w: p.w, h: rsiH });
    if (fade < 1) cmds.push({ k: 'alpha', a: fade });
    runs(rsi.s.values, rsi.s.from, (pts) => cmds.push({ k: 'path', pts, stroke: rsi.color, width: 1.25 }), RY);
    if (fade < 1) cmds.push({ k: 'alpha', a: 1 });
    cmds.push({ k: 'unclip' });
  }

  // ---- markers: a dot on the time axis for each moment the page pointed out ----
  if (n && input.markers) {
    const my = p.y + p.h - 8;
    let prevX = -99;
    for (const m of input.markers) {
      if (m.time < s.view.from || m.time > s.view.to) continue;
      const x = X(m.time);
      if (x - prevX < 10 || x > p.x + p.w - 4) continue;
      prevX = x;
      cmds.push({ k: 'circle', x, y: my, r: 4, fill: c.marker });
      cmds.push({ k: 'circle', x, y: my, r: 1.75, fill: c.background });
      scene.markerHits.push({ x, y: my, marker: m });
    }
  }

  // ---- last price line and label ----
  if (price && n) {
    const lp = closeAt(last);
    const y = priceToY(lp, price, p.y, p.h);
    if (y >= p.y && y <= p.y + p.h) {
      const col = s.type !== 'candles' ? c.line : lp >= cols.open[last]! ? c.up : c.down;
      const lx = X(cols.time[last]! + tfMs / 2);
      if (lx >= p.x && lx <= p.x + p.w) {
        if (input.pulse !== undefined && input.pulse < 1) {
          cmds.push({ k: 'alpha', a: 0.45 * (1 - input.pulse) });
          cmds.push({ k: 'circle', x: lx, y, r: 3 + input.pulse * 13, fill: col });
          cmds.push({ k: 'alpha', a: 1 });
        }
        if (s.type !== 'candles') cmds.push({ k: 'circle', x: lx, y, r: 3, fill: col });
      }
      cmds.push({ k: 'line', x1: p.x, y1: y, x2: p.x + p.w, y2: y, color: col, width: 1, dash: [2, 3] });
      cmds.push({ k: 'rect', x: p.x + p.w + 1, y: y - fs * 0.5 - 4, w: s.axisW - 1, h: fs + 8, fill: col });
      cmds.push({ k: 'text', text: formatPrice(lp, decimals), x: p.x + p.w + 8, y, color: col === c.down ? c.labelText : c.onAccent, size: fs, align: 'left', baseline: 'middle', bold: true });
    }
  }

  // ---- crosshair, snapped to the nearest candle ----
  let shown = last;
  const ch = s.crosshair;
  if (ch && price && n && ch.x >= p.x && ch.x <= p.x + p.w && ch.y >= p.y && ch.y <= fb) {
    const inPrice = ch.y <= p.y + p.h;
    const i = nearestIndex(cols, tfMs, xToTime(ch.x, s.view, p.x, p.w));
    shown = i;
    const cx = X(cols.time[i]! + tfMs / 2);
    const pr = inPrice ? yToPrice(ch.y, price, p.y, p.h) : null;
    cmds.push({ k: 'line', x1: cx, y1: p.y, x2: cx, y2: fb, color: c.crosshair, width: 1, dash: [4, 4] });
    if (pr !== null) {
      cmds.push({ k: 'line', x1: p.x, y1: ch.y, x2: p.x + p.w, y2: ch.y, color: c.crosshair, width: 1, dash: [4, 4] });
      cmds.push({ k: 'rect', x: p.x + p.w + 1, y: ch.y - fs * 0.5 - 4, w: s.axisW - 1, h: fs + 8, fill: c.labelBg });
      cmds.push({ k: 'text', text: formatPrice(pr, decimals), x: p.x + p.w + 8, y: ch.y, color: c.labelText, size: fs, align: 'left', baseline: 'middle' });
    }
    const tl = formatDateTime(cols.time[i]!, input.tzOffsetMs, tfMs < 86_400_000);
    const tw = measure(tl, fs) + 14;
    const tx = Math.min(Math.max(cx - tw / 2, p.x), p.x + p.w - tw);
    cmds.push({ k: 'rect', x: tx, y: fb + 1, w: tw, h: s.axisH - 2, fill: c.labelBg });
    cmds.push({ k: 'text', text: tl, x: tx + tw / 2, y: fb + s.axisH / 2, color: c.labelText, size: fs, align: 'center', baseline: 'middle' });
    // Pointing at a marker dot: say what it is.
    let near: (typeof scene.markerHits)[number] | null = null;
    for (const h of scene.markerHits) if (Math.abs(ch.x - h.x) <= 9 && ch.y >= h.y - 22 && (!near || Math.abs(ch.x - h.x) < Math.abs(ch.x - near.x))) near = h;
    if (near) {
      const when = formatDateTime(near.marker.time, input.tzOffsetMs, true);
      const maxW = Math.min(380, p.w - 16);
      const text = truncate(when + ' \u00b7 ' + near.marker.label, maxW - 20, fs, measure);
      const bw = measure(text, fs) + 20, bh = fs + 14;
      const bx = Math.min(Math.max(near.x - bw / 2, p.x + 4), p.x + p.w - bw - 4), by = near.y - 14 - bh;
      cmds.push({ k: 'rect', x: bx, y: by, w: bw, h: bh, fill: c.panel });
      cmds.push({ k: 'rect', x: bx, y: by + bh - 1, w: bw, h: 1, fill: c.accent });
      cmds.push({ k: 'text', text, x: bx + 10, y: by + bh / 2, color: c.panelText, size: fs, align: 'left', baseline: 'middle' });
      cmds.push({ k: 'circle', x: near.x, y: near.y, r: 5.5, fill: c.accent });
      cmds.push({ k: 'circle', x: near.x, y: near.y, r: 2, fill: c.background });
    }
    // Pointing at a missing stretch too narrow for its label: say what it is next to the pointer.
    const band = bands.find((b) => ch.x >= b.x1 && ch.x <= b.x2 && !b.shown);
    if (band) {
      const bw = measure(band.text, fs) + 16, bh = fs + 12;
      const bx = Math.min(Math.max(ch.x - bw / 2, p.x + 4), p.x + p.w - bw - 4);
      const by = Math.max(p.y + 4, ch.y - bh - 10);
      cmds.push({ k: 'rect', x: bx, y: by, w: bw, h: bh, fill: c.panel });
      cmds.push({ k: 'rect', x: bx, y: by + bh - 1, w: bw, h: 1, fill: c.gap });
      cmds.push({ k: 'text', text: band.text, x: bx + bw / 2, y: by + bh / 2, color: c.gap, size: fs, align: 'center', baseline: 'middle' });
    }
    scene.hover = { candle: candleOf(cols, i), time: cols.time[i]!, price: pr, x: cx, y: ch.y, indicators: drawn.map((d) => ({ label: d.label, value: d.s.values[i - d.s.from] ?? NaN })) };
  }

  // ---- readout: open, high, low, close of the hovered (or newest) candle ----
  let readoutBottom = p.y + 10 + o.topInset + (fs + 6) * (p.w < 420 ? 2 : 1);
  if (n && shown >= 0) {
    const op = cols.open[shown]!, cl = closeAt(shown);
    const d = Math.max(decimals, Math.min(2, decimalsForPrice(cl)));
    const pct = op ? ((cl - op) / op) * 100 : 0;
    const col = cl >= op ? c.positive : c.negative;
    const parts: [string, string][] = [
      ['O', formatPrice(op, d)], ['H', formatPrice(Math.max(cols.high[shown]!, cl), d)],
      ['L', formatPrice(Math.min(cols.low[shown]!, cl), d)], ['C', formatPrice(cl, d)],
    ];
    const change = (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%';
    let x = p.x + 10, y = p.y + 10 + o.topInset;
    const gapPx = 12;
    for (const [k, v] of parts) {
      const w = measure(k, fs) + 4 + measure(v, fs);
      if (x + w > p.x + p.w - 8 && x > p.x + 10) { x = p.x + 10; y += fs + 6; }
      cmds.push({ k: 'text', text: k, x, y, color: c.text, size: fs, align: 'left', baseline: 'top' });
      cmds.push({ k: 'text', text: v, x: x + measure(k, fs) + 4, y, color: col, size: fs, align: 'left', baseline: 'top' });
      x += w + gapPx;
    }
    if (x + measure(change, fs) > p.x + p.w - 8) { x = p.x + 10; y += fs + 6; }
    cmds.push({ k: 'text', text: change, x, y, color: col, size: fs, align: 'left', baseline: 'top' });
    // Each indicator's value at the same candle, in its own colour.
    if (drawn.length) {
      x = p.x + 10; y += fs + 6;
      for (const dr of drawn) {
        const v = dr.s.values[shown - dr.s.from];
        if (v === undefined || v !== v) continue;
        const val = dr.ind.kind === 'rsi' ? v.toFixed(1) : formatPrice(v, d);
        const w = measure(dr.label, fs) + 5 + measure(val, fs);
        if (x + w > p.x + p.w - 8 && x > p.x + 10) { x = p.x + 10; y += fs + 6; }
        cmds.push({ k: 'text', text: dr.label, x, y, color: c.text, size: fs, align: 'left', baseline: 'top' });
        cmds.push({ k: 'text', text: val, x: x + measure(dr.label, fs) + 5, y, color: dr.color, size: fs, align: 'left', baseline: 'top' });
        x += w + gapPx;
      }
    }
    readoutBottom = Math.max(readoutBottom, y + fs + 6);
  }

  // ---- since here: the numbers, kept on the chart ----
  const si = input.since;
  if (si && n) {
    const d = Math.max(decimals, Math.min(2, decimalsForPrice(si.to)));
    const up = si.change >= 0, col = up ? c.positive : c.negative, sign = up ? '+' : '\u2212';
    const head = 'Since ' + formatDateTime(si.time, input.tzOffsetMs, true) + ' \u00b7 ' + formatDuration(si.durationMs);
    const big = sign + Math.abs(si.changePct).toFixed(2) + '%';
    const abs = sign + formatPrice(Math.abs(si.change), d);
    const rows: [string, string][] = [
      ['High', formatPrice(si.high, d)], ['Low', formatPrice(si.low, d)], ['Average', formatPrice(si.average, d)],
    ];
    if (si.volume > 0) rows.push(['Volume', compact(si.volume)]);
    const note = si.gaps ? 'Includes ' + si.gaps + (si.gaps === 1 ? ' gap, ' : ' gaps, ') + formatDuration(si.missingMs) + ' missing' : '';
    const pad = 10, lh = fs + 6, bigSize = fs + 6;
    let w = Math.max(measure(head, fs), measure(big, bigSize, true) + 8 + measure(abs, fs), note ? measure(note, fs) : 0);
    for (const [k, v] of rows) w = Math.max(w, measure(k, fs) + 16 + measure(v, fs));
    w = Math.min(w + pad * 2 + 18, p.w - 16);
    const h = pad * 2 + lh + bigSize + 8 + rows.length * lh + (note ? lh : 0);
    const bx = p.x + 8, by = readoutBottom + 6;
    if (by + h < p.y + p.h) {
      const sa = input.sinceAlpha ?? 1;
      if (sa < 1) cmds.push({ k: 'alpha', a: sa });
      cmds.push({ k: 'rect', x: bx, y: by + (1 - sa) * 6, w, h, fill: c.panel });
      cmds.push({ k: 'rect', x: bx, y: by, w: 2, h, fill: c.accent });
      let y = by + pad;
      cmds.push({ k: 'text', text: head, x: bx + pad, y, color: c.text, size: fs, align: 'left', baseline: 'top' });
      cmds.push({ k: 'text', text: '\u00d7', x: bx + w - pad, y: y - 2, color: c.text, size: fs + 4, align: 'right', baseline: 'top' });
      scene.sinceClose = { x: bx + w - 34, y: by, w: 34, h: 34 };
      y += lh;
      cmds.push({ k: 'text', text: big, x: bx + pad, y, color: col, size: bigSize, align: 'left', baseline: 'top', bold: true });
      cmds.push({ k: 'text', text: abs, x: bx + pad + measure(big, bigSize, true) + 8, y: y + 5, color: col, size: fs, align: 'left', baseline: 'top' });
      y += bigSize + 8;
      for (const [k, v] of rows) {
        cmds.push({ k: 'text', text: k, x: bx + pad, y, color: c.text, size: fs, align: 'left', baseline: 'top' });
        cmds.push({ k: 'text', text: v, x: bx + w - pad, y, color: c.panelText, size: fs, align: 'right', baseline: 'top' });
        y += lh;
      }
      if (note) cmds.push({ k: 'text', text: note, x: bx + pad, y, color: c.gap, size: fs, align: 'left', baseline: 'top' });
      if (sa < 1) cmds.push({ k: 'alpha', a: 1 });
    }
  }

  // ---- "back to live" button ----
  if (n && !input.atLive) {
    const label = 'Back to live \u203a';
    const w = measure(label, fs, true) + 24, h = fs + 16;
    const r = { x: p.x + p.w - w - 12, y: p.y + p.h - h - 12, w, h };
    cmds.push({ k: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, fill: c.accent });
    cmds.push({ k: 'text', text: label, x: r.x + w / 2, y: r.y + h / 2, color: c.onAccent, size: fs, align: 'center', baseline: 'middle', bold: true });
    scene.liveButton = r;
  }
  return scene;
}

function candleOf(cols: Columns, i: number): Candle {
  return { time: cols.time[i]!, open: cols.open[i]!, high: cols.high[i]!, low: cols.low[i]!, close: cols.close[i]!, volume: cols.volume[i]! };
}

export function inRect(r: Rect | null, x: number, y: number): boolean {
  return !!r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

/** Shorten text with an ellipsis until it fits `max` pixels. */
export function truncate(text: string, max: number, size: number, measure: (t: string, size: number) => number): string {
  if (measure(text, size) <= max) return text;
  let t = text;
  while (t.length > 1 && measure(t + '\u2026', size) > max) t = t.slice(0, Math.max(1, Math.floor(t.length * 0.9)));
  return t.trimEnd() + '\u2026';
}

function compact(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return (v / 1e3).toFixed(2) + 'K';
  return v.toFixed(a >= 100 ? 0 : 2);
}
