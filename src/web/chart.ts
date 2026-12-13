// The browser part: owns the canvas, listens to pointer, wheel and touch, watches for
// size changes, and redraws once per frame only when something changed.
import type {
  Candle, ChartEvents, ChartOptions, ChartStats, SinceInfo, Timeframe, UpdateEvent, UpdateResult, ViewRange,
} from '../core/types.ts';
import { DEFAULT_OPTIONS, mergeOptions } from '../core/options.ts';
import * as E from '../core/engine.ts';
import * as S from '../core/state.ts';
import { momentumStep, xToTime } from '../core/scale.ts';
import { type Scene, inRect } from '../core/scene.ts';
import { createCanvasPainter } from '../render/canvas.ts';
import { play } from '../render/play.ts';

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export interface Chart {
  /** Replace all data (first load, or a new symbol). */
  setHistory(candles: Candle[]): void;
  /** Add older candles on the left. The view does not move. */
  prependHistory(candles: Candle[]): void;
  /** Apply one live event. Always answers with what happened to it. */
  update(event: UpdateEvent): UpdateResult;
  setTimeframe(tf: Timeframe): void;
  setOptions(partial: DeepPartial<ChartOptions>): void;
  /** Re-measure the container now. Normally automatic. */
  resize(): void;
  getView(): ViewRange;
  setView(range: ViewRange): void;
  /** Jump to the newest candle and follow it. */
  goLive(): void;
  getStats(): ChartStats;
  /** The chart in one plain sentence. Also kept on the canvas as its screen-reader label. */
  describe(): string;
  /** "Since here": measure from the candle at this time until now. Pass null to clear. A tap on a candle does the same. */
  setAnchor(time: number | null): void;
  /** The current "since here" numbers, or null. */
  getSince(): SinceInfo | null;
  /** Listen for an event. Returns a function that stops listening. */
  on<K extends keyof ChartEvents>(name: K, handler: (payload: ChartEvents[K]) => void): () => void;
  /** Remove everything the chart added: canvas, listeners, observers, pending frames. */
  destroy(): void;
}

const EASE_MS = 220;
const TAP_PX = 6;

export function createChart(container: HTMLElement, options?: DeepPartial<ChartOptions>): Chart {
  const win = container.ownerDocument.defaultView!;
  const engine = E.createEngine(mergeOptions(DEFAULT_OPTIONS, options));
  const canvas = container.ownerDocument.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;outline:none';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Price chart');
  container.appendChild(canvas);
  const painter = createCanvasPainter(canvas, engine.options.fontFamily);

  let destroyed = false;
  let frame = 0;
  let scene: Scene | null = null;
  let frames = 0, drawMs = 0;
  const handlers: { [K in keyof ChartEvents]?: Set<(p: ChartEvents[K]) => void> } = {};
  const emit = <K extends keyof ChartEvents>(name: K, payload: ChartEvents[K]) => {
    const set = handlers[name];
    if (set) for (const h of [...set]) h(payload);
  };

  // Newest candle's close eases to its new value instead of jumping.
  let easeFrom = NaN, easeTo = NaN, easeStart = 0, easeTime = -1;
  // Glide after a flick, in pixels per ms.
  let velocity = 0, glideAt = 0;
  let labelAt = 0, lastLabel = '';
  let lastView = '', lastHover = '', lastSince = '';

  const tz = () => (engine.options.tzOffsetMinutes ?? -new Date().getTimezoneOffset()) * 60_000;
  const invalidate = () => {
    if (!frame && !destroyed) frame = win.requestAnimationFrame(draw);
  };

  function draw(now: number) {
    frame = 0;
    if (destroyed) return;
    const t0 = win.performance.now();
    let more = false;

    if (velocity) {
      const step = momentumStep(velocity, Math.min(48, now - glideAt));
      glideAt = now;
      const before = engine.state.view.from;
      engine.state = S.panBy(engine.state, step.distance, E.extent(engine));
      velocity = engine.state.view.from === before ? 0 : step.velocity;
      more = velocity !== 0;
    }

    let liveClose: number | undefined;
    if (easeTime >= 0) {
      const k = Math.min(1, (now - easeStart) / EASE_MS);
      liveClose = easeFrom + (easeTo - easeFrom) * (1 - (1 - k) * (1 - k));
      if (k >= 1) easeTime = -1; else more = true;
    }

    const s = engine.state;
    if (s.width > 0 && s.height > 0) {
      scene = E.scene(engine, painter.measureText, tz(), liveClose);
      // Price labels got wider or narrower: adjust the axis once and rebuild, so nothing is cut off.
      if (Math.abs(scene.axisWant - s.axisW) > 6) {
        engine.state = S.setAxisWidth(s, scene.axisWant, E.extent(engine));
        scene = E.scene(engine, painter.measureText, tz(), liveClose);
      }
      painter.begin(s.width, s.height, engine.options.colors.background);
      play(scene.cmds, painter);
      painter.end();
      frames++;
    }
    // Keep the screen-reader label fresh, but not chatty: at most once every few seconds.
    if (now - labelAt > 4000 || labelAt === 0) {
      labelAt = now || 1;
      const label = E.describe(engine, tz());
      if (label !== lastLabel) { lastLabel = label; canvas.setAttribute('aria-label', label); }
    }
    drawMs = win.performance.now() - t0;
    announce();
    if (more) invalidate();
  }

  function announce() {
    const s = engine.state, v = s.view;
    const key = v.from + '|' + v.to + '|' + s.timeframe + '|' + s.follow;
    if (key !== lastView) {
      lastView = key;
      emit('view', { from: v.from, to: v.to, timeframe: s.timeframe, atLiveEdge: S.atLiveEdge(s, E.extent(engine)) });
    }
    const si = E.sinceInfo(engine);
    const sk = si ? si.time + '|' + si.to + '|' + si.high + '|' + si.low + '|' + si.candles + '|' + si.volume : '';
    if (sk !== lastSince) { lastSince = sk; emit('since', si); }
    const h = scene?.hover ?? null;
    const hk = h ? h.time + '|' + h.x + '|' + h.y + '|' + h.candle?.close : '';
    if (hk !== lastHover) {
      lastHover = hk;
      emit('crosshair', h ?? { candle: null, time: null, price: null, x: 0, y: 0 });
    }
  }

  // ---- size ----
  function measure() {
    if (destroyed) return;
    const w = container.clientWidth, h = container.clientHeight;
    const dpr = Math.min(3, win.devicePixelRatio || 1);
    const pw = Math.max(1, Math.round(w * dpr)), ph = Math.max(1, Math.round(h * dpr));
    const sizeChanged = w !== engine.state.width || h !== engine.state.height;
    if (!sizeChanged && canvas.width === pw && canvas.height === ph) return;
    engine.state = S.resize(engine.state, w, h, E.extent(engine));
    if (w <= 0 || h <= 0) return;
    // Setting the size clears the canvas, so draw again in the same task: no blank flash.
    canvas.width = pw; canvas.height = ph;
    if (frame) win.cancelAnimationFrame(frame);
    draw(win.performance.now());
  }
  const observer = new win.ResizeObserver(measure);
  observer.observe(container);
  win.addEventListener('resize', measure);

  // ---- pointer, wheel, touch ----
  const pointers = new Map<number, { x: number; y: number }>();
  let downX = 0, downY = 0, moved = false, pinchDist = 0, lastMoveAt = 0;
  const local = (ev: { clientX: number; clientY: number }) => {
    const r = canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  };

  function onDown(ev: PointerEvent) {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    const p = local(ev);
    pointers.set(ev.pointerId, p);
    try { canvas.setPointerCapture(ev.pointerId); } catch { /* pointer already gone */ }
    velocity = 0;
    if (pointers.size === 1) { downX = p.x; downY = p.y; moved = false; lastMoveAt = ev.timeStamp; }
    else if (pointers.size === 2) { pinchDist = spread(); moved = true; engine.state = S.clearCrosshair(engine.state); invalidate(); }
  }
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a!.x - b!.x, a!.y - b!.y);
  };

  function onMove(ev: PointerEvent) {
    const p = local(ev);
    const prev = pointers.get(ev.pointerId);
    if (!prev) {
      if (ev.pointerType === 'mouse') { engine.state = S.setCrosshair(engine.state, p.x, p.y); invalidate(); }
      return;
    }
    pointers.set(ev.pointerId, p);
    const ext = E.extent(engine);
    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = spread(), mid = (a!.x + b!.x) / 2;
      if (pinchDist > 0 && d > 0) engine.state = S.zoomAt(engine.state, mid, pinchDist / d, ext);
      pinchDist = d;
      invalidate();
      return;
    }
    const dx = p.x - prev.x;
    if (!moved && Math.hypot(p.x - downX, p.y - downY) < TAP_PX) { pointers.set(ev.pointerId, prev); return; }
    moved = true;
    engine.state = S.panBy(engine.state, dx, ext);
    const dt = Math.max(1, ev.timeStamp - lastMoveAt);
    velocity = velocity * 0.4 + (dx / dt) * 0.6;
    lastMoveAt = ev.timeStamp;
    engine.state = ev.pointerType === 'mouse' ? S.setCrosshair(engine.state, p.x, p.y) : S.clearCrosshair(engine.state);
    invalidate();
  }

  function onUp(ev: PointerEvent) {
    const p = pointers.get(ev.pointerId);
    if (!p) return;
    pointers.delete(ev.pointerId);
    if (pointers.size) { velocity = 0; pinchDist = 0; return; }
    if (!moved && ev.type === 'pointerup') {
      velocity = 0;
      if (inRect(scene?.sinceClose ?? null, p.x, p.y)) api.setAnchor(null);
      else if (inRect(scene?.liveButton ?? null, p.x, p.y)) api.goLive();
      else {
        const plot = S.plotRect(engine.state);
        if (p.x <= plot.w && p.y <= plot.h && engine.store.length) {
          const tf = E.tfMs(engine);
          const t = Math.floor(xToTime(p.x, engine.state.view, plot.x, plot.w) / tf) * tf;
          // Tap a candle to measure from it; tap the same one again to stop.
          api.setAnchor(engine.state.anchor !== null && Math.floor(engine.state.anchor / tf) * tf === t ? null : t);
        } engine.state = S.setCrosshair(engine.state, p.x, p.y); invalidate(); }
      return;
    }
    // A flick keeps gliding; a drag that stopped before release does not.
    if (ev.timeStamp - lastMoveAt > 60 || Math.abs(velocity) < 0.05) velocity = 0;
    else { glideAt = win.performance.now(); invalidate(); }
  }

  function onLeave(ev: PointerEvent) {
    if (ev.pointerType === 'mouse' && !pointers.size) { engine.state = S.clearCrosshair(engine.state); invalidate(); }
  }

  function onWheel(ev: WheelEvent) {
    ev.preventDefault();
    velocity = 0;
    const p = local(ev), ext = E.extent(engine);
    const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? engine.state.height : 1;
    // Sideways scroll (trackpad) pans; up and down zooms around the pointer.
    if (Math.abs(ev.deltaX) > Math.abs(ev.deltaY) && !ev.ctrlKey) engine.state = S.panBy(engine.state, -ev.deltaX * unit, ext);
    else {
      const d = Math.max(-120, Math.min(120, ev.deltaY * unit));
      engine.state = S.zoomAt(engine.state, p.x, Math.exp(d * (ev.ctrlKey ? 0.01 : 0.0022)), ext);
    }
    engine.state = S.setCrosshair(engine.state, p.x, p.y);
    invalidate();
  }

  function onDouble() { api.goLive(); }

  const listeners: [string, EventListener, AddEventListenerOptions?][] = [
    ['pointerdown', onDown as EventListener], ['pointermove', onMove as EventListener],
    ['pointerup', onUp as EventListener], ['pointercancel', onUp as EventListener],
    ['pointerleave', onLeave as EventListener], ['wheel', onWheel as EventListener, { passive: false }],
    ['dblclick', onDouble],
  ];
  for (const [n, h, o] of listeners) canvas.addEventListener(n, h, o);

  const api: Chart = {
    setHistory(candles) {
      if (destroyed) return;
      E.setHistory(engine, candles);
      easeTime = -1; velocity = 0;
      invalidate();
    },
    prependHistory(candles) {
      if (destroyed) return;
      E.prependHistory(engine, candles);
      invalidate();
    },
    update(event) {
      if (destroyed) return { outcome: 'ignored-invalid' };
      const st = engine.store;
      const n = st.length;
      const lastTime = n ? st.time[n - 1]! : -1;
      const shown = n ? (easeTime === lastTime ? easeTo : st.close[n - 1]!) : NaN;
      const version = st.version, status = engine.state.status;
      const r = E.update(engine, event, Date.now());
      if (st.version !== version) {
        const m = st.length;
        // Same newest candle, new close: glide to it. Anything else: show it straight away.
        if (m && st.time[m - 1] === lastTime && st.close[m - 1] !== shown && r.outcome !== 'reconciled' && engine.state.width > 0) {
          const now = win.performance.now();
          const k = easeTime === lastTime ? Math.min(1, (now - easeStart) / EASE_MS) : 1;
          easeFrom = easeTime === lastTime ? easeFrom + (easeTo - easeFrom) * (1 - (1 - k) * (1 - k)) : shown;
          easeTo = st.close[m - 1]!; easeStart = now; easeTime = lastTime;
        } else if (!m || st.time[m - 1] !== lastTime || r.outcome === 'reconciled') easeTime = -1;
        invalidate();
      }
      if (r.gap) emit('gap', r.gap);
      if (engine.state.status !== status) { emit('status', { status: engine.state.status }); invalidate(); }
      return r;
    },
    setTimeframe(tf) {
      if (destroyed) return;
      E.setTimeframe(engine, tf);
      easeTime = -1; velocity = 0;
      invalidate();
    },
    setOptions(partial) {
      if (destroyed) return;
      const prev = engine.options;
      const next = mergeOptions(prev, partial);
      // These two are fixed when the chart is created: changing them would mean new storage.
      next.maxCandles = prev.maxCandles; next.baseIntervalMs = prev.baseIntervalMs;
      engine.options = { ...next, timeframe: prev.timeframe };
      if (next.type !== engine.state.type) engine.state = { ...engine.state, type: next.type };
      if (next.fontFamily !== prev.fontFamily) painter.setFont(next.fontFamily);
      if (next.timeframe !== prev.timeframe) E.setTimeframe(engine, next.timeframe);
      invalidate();
    },
    resize: measure,
    getView: () => ({ ...engine.state.view }),
    setView(range) {
      if (destroyed) return;
      velocity = 0;
      E.setView(engine, range);
      invalidate();
    },
    goLive() {
      if (destroyed) return;
      velocity = 0;
      engine.state = S.goLive(engine.state, E.extent(engine));
      invalidate();
    },
    setAnchor(time) {
      if (destroyed) return;
      E.setAnchor(engine, time);
      invalidate();
    },
    getSince: () => E.sinceInfo(engine),
    describe: () => E.describe(engine, tz()),
    getStats: () => ({
      stored: engine.store.length, cap: engine.store.cap, drawn: scene?.drawn ?? 0, drawMs, frames,
      outcomes: { ...engine.feed.counts }, evicted: engine.store.evicted,
    }),
    on(name, handler) {
      const set = (handlers[name] ??= new Set() as never) as Set<typeof handler>;
      set.add(handler);
      return () => { set.delete(handler); };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (frame) win.cancelAnimationFrame(frame);
      frame = 0;
      observer.disconnect();
      win.removeEventListener('resize', measure);
      for (const [n, h, o] of listeners) canvas.removeEventListener(n, h, o);
      pointers.clear();
      for (const k of Object.keys(handlers)) delete handlers[k as keyof ChartEvents];
      scene = null;
      // Give the bitmap memory back straight away, then leave the page as we found it.
      canvas.width = 0; canvas.height = 0;
      canvas.remove();
    },
  };

  measure();
  return api;
}
