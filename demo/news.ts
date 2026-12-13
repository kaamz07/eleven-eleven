// The news strip under the chart. Headlines come from the relay's /news route (Context.dev News Search).
// Click a headline to measure the price move since it was published; the arrow opens the article.
import type { Chart } from '../src/index.ts';

export interface NewsItem { id: string; time: number; title: string; source: string; url: string }
export interface NewsOptions {
  chart: Chart; getSymbol: () => string; strip: HTMLElement; relayUrl: string;
  /** How many days of headlines to ask for: 2 (default), 14 or 60. */
  days?: number;
}
export interface News { refresh(): void; setOpen(open: boolean): void; destroy(): void }

const EVERY = 3 * 60_000;
const DRAG_PX = 5;
const SVG = 'http://www.w3.org/2000/svg';

/** The parts of the chart this file uses that may not be in the library yet. */
interface MarkerChart {
  setMarkers?: (markers: { id: string; time: number; label: string }[]) => void;
  on(name: string, handler: (payload: unknown) => void): () => void;
}

export function ago(time: number, now: number): string {
  const min = Math.floor((now - time) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.floor(h / 24)} days ago`;
}

export function initNews(opts: NewsOptions): News {
  const { chart, getSymbol, strip } = opts;
  const markers = chart as unknown as MarkerChart;
  const canMark = typeof markers.setMarkers === 'function';
  const base = opts.relayUrl.replace(/\/$/, '');
  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  let items: NewsItem[] = [];
  let shownFor = '';                 // the symbol the current list belongs to
  let activeId: string | null = null;
  let anchorCandle = -1;             // the candle the chart snapped our headline to
  let hitId: string | null = null;   // the headline whose dot was tapped on the chart
  let hitTimer = 0;
  let request = 0;
  let lastFetch = 0;
  let open = true;
  let dead = false;
  let abort: AbortController | null = null;
  const offs: (() => void)[] = [];

  strip.classList.add('nw');
  strip.setAttribute('role', 'region');
  strip.setAttribute('aria-label', 'News headlines');
  strip.textContent = '';
  const label = el('span', 'nw-label', 'News');
  const list = el('div', 'nw-list');
  strip.append(label, list);
  strip.hidden = false;

  function el(tag: string, cls: string, text?: string): HTMLElement {
    const e = document.createElement(tag);
    e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function listen(target: EventTarget, name: string, fn: (e: never) => void, o?: AddEventListenerOptions): void {
    target.addEventListener(name, fn as EventListener, o);
    offs.push(() => target.removeEventListener(name, fn as EventListener, o));
  }

  // ---------- drawing ----------

  function say(text: string): void {
    list.textContent = '';
    list.append(el('span', 'nw-note', text));
  }

  function render(): void {
    if (!items.length) { say('No headlines in the last two days'); return; }
    const now = Date.now();
    list.textContent = '';
    for (const it of items) {
      const row = el('div', 'nw-item');
      row.dataset.id = it.id;
      const head = el('button', 'nw-head') as HTMLButtonElement;
      head.type = 'button';
      head.title = `${it.title}\nClick to measure the price move since this headline`;
      const time = el('span', 'nw-time', ago(it.time, now));
      head.append(time, el('span', 'nw-source', it.source), el('span', 'nw-title', it.title));
      const link = el('a', 'nw-link') as HTMLAnchorElement;
      link.href = it.url;
      link.target = '_blank';
      link.rel = 'noopener';
      link.setAttribute('aria-label', `Open the article at ${it.source} in a new tab`);
      link.title = 'Open the article';
      link.append(arrow());
      row.append(head, link);
      list.append(row);
    }
    mark();
  }

  function arrow(): SVGElement {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 12 12');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', 'M4.5 2.5h5v5M9.5 2.5l-7 7');
    svg.append(path);
    return svg;
  }

  function mark(): void {
    for (const row of Array.from(list.children) as HTMLElement[]) {
      const on = row.dataset.id === activeId;
      row.classList.toggle('is-active', on);
      row.classList.toggle('is-hit', row.dataset.id === hitId);
      row.querySelector('button')?.setAttribute('aria-pressed', String(on));
    }
  }

  function retime(): void {
    const now = Date.now();
    const rows = list.querySelectorAll('.nw-time');
    if (rows.length !== items.length) return;
    rows.forEach((r, i) => { const t = ago(items[i].time, now); if (r.textContent !== t) r.textContent = t; });
  }

  function reveal(id: string): void {
    const row = Array.from(list.children).find((r) => (r as HTMLElement).dataset.id === id) as HTMLElement | undefined;
    if (!row) return;
    const left = row.offsetLeft - list.offsetLeft - (list.clientWidth - row.offsetWidth) / 2;
    list.scrollTo({ left: Math.max(0, left), behavior: calm ? 'auto' : 'smooth' });
  }

  // ---------- data ----------

  async function load(): Promise<void> {
    if (dead) return;
    const symbol = getSymbol();
    const id = ++request;
    lastFetch = Date.now();
    if (symbol !== shownFor) {
      items = [];
      shownFor = symbol;
      activeId = null;
      hitId = null;
      setMarkers();
      say('Loading headlines');
    }
    abort?.abort();
    abort = typeof AbortController === 'function' ? new AbortController() : null;
    let next: NewsItem[] | null = null;
    try {
      const r = await fetch(`${base}/news?symbol=${encodeURIComponent(symbol)}${opts.days && opts.days !== 2 ? `&days=${opts.days}` : ''}`, { signal: abort?.signal });
      const body = (await r.json()) as { items?: NewsItem[]; error?: string };
      if (r.ok && Array.isArray(body.items) && !(body.error && !body.items.length)) {
        next = body.items.filter((i) => i && i.id && i.url && i.title && Number.isFinite(i.time));
      }
    } catch { /* handled below */ }
    if (dead || id !== request) return;
    if (!next) {
      // Keep the headlines already shown; only say so when there is nothing to show.
      if (!items.length) say('News is unavailable right now');
      return;
    }
    const scroll = list.scrollLeft;
    items = next;
    if (activeId && !items.some((i) => i.id === activeId)) activeId = null;
    render();
    list.scrollLeft = scroll;
    setMarkers();
  }

  function setMarkers(): void {
    if (!canMark) return;
    try { markers.setMarkers!(items.map((i) => ({ id: i.id, time: i.time, label: i.source + ': ' + i.title }))); } catch { /* chart is gone */ }
  }

  // ---------- the chart ----------

  function pick(id: string): void {
    const it = items.find((i) => i.id === id);
    if (!it) return;
    if (activeId === id) {
      activeId = null;
      chart.setAnchor(null);
    } else {
      chart.setAnchor(it.time);
      const since = chart.getSince();
      activeId = since ? id : null; // no price history yet: nothing to measure from
      anchorCandle = since ? since.time : -1;
    }
    mark();
  }

  offs.push(chart.on('since', (info) => {
    // Cleared, or moved to another candle by a tap on the chart: the headline is no longer the start.
    if (activeId && (!info || info.time !== anchorCandle)) { activeId = null; mark(); }
  }));
  if (canMark) {
    try {
      offs.push(markers.on('marker', (m) => {
        const id = m && typeof m === 'object' ? (m as { id?: string }).id : undefined;
        if (!id || !items.some((i) => i.id === id)) return;
        hitId = id;
        // The chart already measures from a tapped dot, so its headline is the active one.
        const since = chart.getSince();
        activeId = since ? id : null;
        anchorCandle = since ? since.time : -1;
        mark();
        reveal(id);
        clearTimeout(hitTimer);
        hitTimer = window.setTimeout(() => { hitId = null; mark(); }, 4000);
      }));
    } catch { /* this chart has no marker event */ }
  }

  // ---------- moving along the strip ----------

  let dragFrom = 0, dragScroll = 0, dragging = false, dragged = false, pointer = -1;
  listen(list, 'click', (e: MouseEvent) => {
    if (dragged) { dragged = false; e.preventDefault(); return; }
    const t = e.target as HTMLElement;
    if (t.closest('.nw-link')) return;
    const row = t.closest('.nw-item') as HTMLElement | null;
    if (row?.dataset.id && t.closest('.nw-head')) pick(row.dataset.id);
  });
  listen(list, 'wheel', (e: WheelEvent) => {
    if (list.scrollWidth <= list.clientWidth) return;
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (!d) return;
    e.preventDefault();
    list.scrollLeft += e.deltaMode === 1 ? d * 16 : d;
  }, { passive: false });
  // Touch scrolls by itself; this is the mouse drag.
  listen(list, 'pointerdown', (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    dragging = true; dragged = false; pointer = e.pointerId;
    dragFrom = e.clientX; dragScroll = list.scrollLeft;
  });
  listen(window, 'pointermove', (e: PointerEvent) => {
    if (!dragging || e.pointerId !== pointer) return;
    const dx = e.clientX - dragFrom;
    if (!dragged && Math.abs(dx) < DRAG_PX) return;
    dragged = true;
    list.classList.add('is-dragging');
    list.scrollLeft = dragScroll - dx;
  });
  const endDrag = (e: PointerEvent): void => {
    if (!dragging || e.pointerId !== pointer) return;
    dragging = false;
    list.classList.remove('is-dragging');
    // The click that follows a drag is swallowed above; forget the drag if no click comes.
    if (dragged) setTimeout(() => { dragged = false; }, 0);
  };
  listen(window, 'pointerup', endDrag);
  listen(window, 'pointercancel', endDrag);
  listen(list, 'dragstart', (e: Event) => e.preventDefault());

  // ---------- keeping it fresh ----------

  const due = (): boolean => open && !document.hidden && Date.now() - lastFetch >= EVERY - 1000;
  const poll = setInterval(() => { if (due()) void load(); }, EVERY);
  const clock = setInterval(() => { if (open && !document.hidden) retime(); }, 30_000);
  listen(document, 'visibilitychange', () => { if (due()) void load(); else if (!document.hidden) retime(); });

  void load();

  return {
    refresh() { void load(); },
    setOpen(next) {
      if (dead) return;
      open = next;
      strip.hidden = !next;
      if (due()) void load(); else if (next) retime();
    },
    destroy() {
      if (dead) return;
      dead = true;
      clearInterval(poll);
      clearInterval(clock);
      clearTimeout(hitTimer);
      abort?.abort();
      for (const off of offs) { try { off(); } catch { /* chart already gone */ } }
      offs.length = 0;
      if (canMark) { try { markers.setMarkers!([]); } catch { /* chart already gone */ } }
      strip.textContent = '';
      strip.classList.remove('nw');
      strip.hidden = true;
    },
  };
}
