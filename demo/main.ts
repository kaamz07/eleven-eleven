// The demo page. It owns the feed and the controls; the chart only ever sees `chart.update(...)`.
// Uses nothing but the public interface from `src/index.ts`.
import { createChart } from '../src/index.ts';
import type {
  Candle, Chart, ChartType, FeedStatus, TickEvent, Timeframe, UpdateEvent, UpdateOutcome, UpdateResult,
} from '../src/index.ts';
import { createFeed } from './feed.ts';
import { DEFAULT_SYMBOL, KIND_NAME, MARKETS, RELAY_URL } from './config.ts';
import type { Kind, Market } from './config.ts';
import { initNews } from './news.ts';
import { initIndicators } from './indicators.ts';
import type { News } from './news.ts';

type Source = 'real' | 'test';

const MINUTE = 60_000;
const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d', '1w'];
const icon = (paths: string): string => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
const TYPES: { id: ChartType; label: string; icon: string }[] = [
  { id: 'candles', label: 'Candles', icon: icon('<path d="M8 3.5v3M8 15.5v5M16 3.5v5M16 17.5v3"/><rect x="5.5" y="6.5" width="5" height="9" rx="1"/><rect x="13.5" y="8.5" width="5" height="9" rx="1"/>') },
  { id: 'line', label: 'Line', icon: icon('<path d="M3.5 16.5 9 10l4.5 4 7-8"/>') },
  { id: 'area', label: 'Area', icon: icon('<path d="M3.5 15 9 9l4.5 4 7-7.5"/><path class="fill" opacity="0.35" d="M3.5 15 9 9l4.5 4 7-7.5V20h-17z"/>') },
];
const CANDLE_NAME: Record<Timeframe, string> = {
  '1m': '1 minute', '5m': '5 minute', '15m': '15 minute', '1h': '1 hour', '4h': '4 hour', '1d': '1 day', '1w': '1 week',
};
const DAY = 24 * 60 * MINUTE;
/** A market that does not trade all week counts as closed once its newest candle is this old and no live price has come. */
const CLOSED_AFTER = 5 * MINUTE;
/** A hole this long between two candles is the end of one trading day and the start of the next. */
const SESSION_BREAK = 4 * 60 * MINUTE;
/** Height the chart needs under the price overlay to draw its "Since here" numbers. */
const SINCE_ROOM = 235;
const HOUR = 60 * MINUTE;
/**
 * The candle length loaded from the server for each timeframe. Minutes for the short ones; for the
 * long ones the source's own hourly and daily candles, so 1h reaches back months and 1d and 1w years.
 */
const BASE: Record<Timeframe, number> = { '1m': MINUTE, '5m': MINUTE, '15m': MINUTE, '1h': HOUR, '4h': HOUR, '1d': DAY, '1w': DAY };
const INTERVAL = new Map<number, '1min' | '1h' | '1day'>([[MINUTE, '1min'], [HOUR, '1h'], [DAY, '1day']]);
/** How many loaded candles (of that length) a timeframe needs before it looks right. */
const DEPTH: Record<Timeframe, number> = { '1m': 2000, '5m': 2000, '15m': 5000, '1h': 5000, '4h': 10000, '1d': 5000, '1w': 5000 };
/** The price source publishes a finished minute roughly this long after it ends. */
const PUBLISH_DELAY = 30_000;
const MAX_LOADED = 20000; // the chart's own cap on stored candles
const OUTCOMES: { id: UpdateOutcome; label: string }[] = [
  { id: 'applied', label: 'Taken in' },
  { id: 'merged', label: 'Merged into an older candle' },
  { id: 'ignored-duplicate', label: 'Ignored: duplicate' },
  { id: 'dropped-too-old', label: 'Dropped: too old' },
  { id: 'gap-opened', label: 'Taken in, gap marked' },
  { id: 'reconciled', label: 'Replaced by server history' },
  { id: 'ignored-invalid', label: 'Rejected: not a price' },
];
const STATUS_TEXT: Record<FeedStatus, string> = {
  connecting: 'Connecting', live: 'Live', delayed: 'Delayed', reconnecting: 'Reconnecting', offline: 'Offline',
};
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const chartEl = $('chart');
const statusEl = $('status');
const statusText = $('status-text');
const app = $('app');
const head = $('head');
const priceEl = $('price');
const priceText = $('price-text');
const priceDigits = $('price-digits');
const changeEl = $('change');
const readoutEl = $('readout');
const sinceToggle = $<HTMLButtonElement>('since-toggle');
const newsToggle = $<HTMLButtonElement>('news-toggle');
const themeToggle = $<HTMLButtonElement>('theme-toggle');
const keysToggle = $<HTMLButtonElement>('keys-toggle');
const notice = $('notice');
const noticeText = $('notice-text');
const panel = $('panel');
const panelToggle = $<HTMLButtonElement>('panel-toggle');
const testLog = $('test-log');
const tip = $('tip');
const countsBody = document.querySelector('#counts tbody') as HTMLElement;

// What the big price shows now. Declared before the feed starts, because the feed reports its status at once.
/** The market to open with: the one named in the address (?symbol=AAPL), else the last one picked here, else Bitcoin. */
function firstMarket(): Market {
  const find = (v: string | null): Market | undefined => {
    const want = (v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return want ? MARKETS.find((m) => m.symbol.replace('/', '') === want) : undefined;
  };
  let saved: string | null = null;
  try { saved = localStorage.getItem('eleven-symbol'); } catch { /* private mode */ }
  return find(new URLSearchParams(location.search).get('symbol')) ?? find(saved) ?? MARKETS.find((m) => m.symbol === DEFAULT_SYMBOL)!;
}
const priceFormat = (m: Market): Intl.NumberFormat => new Intl.NumberFormat('en-US', { minimumFractionDigits: m.decimals, maximumFractionDigits: m.decimals });
let market = firstMarket();
let money = priceFormat(market);
const dayTime = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
let shownPrice = '';
let shownValue = 0;
let tint = 0;

const feed = createFeed({ relayUrl: RELAY_URL });
let theme: 'light' | 'dark' = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
let symbol: string = market.symbol;
let timeframe: Timeframe = '1m';
let chartType: ChartType = 'candles';
let chart: Chart;
let offView: () => void = () => {};
let offSince: () => void = () => {};
let news: News | undefined;
let newsOpen = !matchMedia('(max-width: 720px)').matches;
let unsubscribe: () => void = () => {};

let loadId = 0;            // goes up on every (re)load so late answers from an older load are thrown away
let ready = false;         // history is on the chart, live prices may be applied
let pending: TickEvent[] = [];
let seed: Candle[] = [];   // the last real history we loaded, used to refill a recreated chart
let oldest: number | undefined;
let loaded = 0;
let loadingOlder = false;
let noMoreOlder = false;
let historyError = '';

let feedStatus: FeedStatus = 'connecting';
let lastTick: TickEvent | undefined;
let lastTickAt = 0;
let tickStamps: number[] = [];
let lostAt = 0;            // when live prices stopped, 0 while connected
let dropUntil = 0;
let testEvents = 0;
let serverNewest = 0;      // start of the newest finished one-minute candle the server has given us
let baseMs = BASE[timeframe]; // length of the candles the chart holds
let longNewest = 0;        // on hourly or daily candles: start of the newest one the server has given us
let syncing = false;
let backOnline = false;    // just reconnected: fetch the missed minutes straight away
const counts: Record<Source, Partial<Record<UpdateOutcome, number>>> = { real: {}, test: {} };

const indicators = initIndicators($('ind'), $<HTMLButtonElement>('ind-toggle'), $('ind-menu'), () => { if (chart) styleChart(); });

// ---------- chart ----------

function mountChart(): void {
  chart = createChart(chartEl, { type: chartType, timeframe, baseIntervalMs: baseMs });
  offView = chart.on('view', (v) => {
    if (oldest !== undefined && v.from < oldest + (v.to - v.from) * 0.25) void loadOlder(2000);
  });
  // Once a candle is picked the hint has done its job, and the dock button shows the measure is on.
  offSince = chart.on('since', (info) => {
    if (info) tip.hidden = true;
    sinceToggle.setAttribute('aria-pressed', String(!!info || !tip.hidden));
    sinceToggle.dataset.tip = info ? 'Clear the measure' : 'Since here';
  });
  styleChart();
  chart.update({ type: 'status', status: feedStatus });
  news?.destroy();
  // Headlines reach as far back as the candles are long: two days on minutes, two weeks on hours, two months on days.
  news = initNews({ chart, getSymbol: () => symbol, strip: $('news-strip'), relayUrl: RELAY_URL, days: baseMs === DAY ? 60 : baseMs === HOUR ? 14 : 2 });
  showNews(newsOpen);
}

/** Page settings the chart follows: the theme, and room at the top for the price shown over it. */
function styleChart(): void {
  // On a short chart there is no room below the price for the "Since here" numbers, so give the room back.
  const below = head.offsetTop + head.offsetHeight + 8;
  const topInset = chartEl.clientHeight - below >= SINCE_ROOM ? Math.round(below) : 0;
  // A market that shuts has honest holes overnight and at weekends: say so on them.
  chart.setOptions({ theme, topInset, indicators: indicators.current(), priceDecimals: market.decimals, historyGapNote: market.always ? 'missing in history' : 'market closed',
    // On daily candles a weekend or holiday is not missing data, so it is left blank rather than banded.
    quietGapMs: !market.always && baseMs === DAY ? 4 * DAY : 0,
  });
}

function apply(event: UpdateEvent, source: Source, tally?: Partial<Record<UpdateOutcome, number>>): UpdateResult {
  const result = chart.update(event);
  if (result.outcome !== 'status') {
    counts[source][result.outcome] = (counts[source][result.outcome] ?? 0) + 1;
    if (tally) tally[result.outcome] = (tally[result.outcome] ?? 0) + 1;
    if (source === 'test') testEvents++;
    dirty = true;
  }
  return result;
}

// ---------- real data ----------

async function loadReal(): Promise<void> {
  const id = ++loadId;
  ready = false;
  pending = [];
  oldest = undefined;
  loaded = 0;
  noMoreOlder = false;
  loadingOlder = false;
  historyError = '';
  serverNewest = 0;
  longNewest = 0;
  backOnline = false;
  lastTick = undefined;
  testEvents = 0;
  counts.real = {};
  counts.test = {};
  dirty = true;
  unsubscribe();
  const forSymbol = symbol;
  unsubscribe = feed.subscribe(forSymbol, (e) => onTick(e));
  let candles: Candle[];
  let shown: Candle[];
  try {
    // The header (price, change, open or closed) always reads recent minutes. A long timeframe also loads its own candles.
    const base = baseMs;
    const [minutes, long] = await Promise.all([
      feed.history(forSymbol, { count: 2000 }),
      base === MINUTE ? undefined : feed.history(forSymbol, { count: 5000, interval: INTERVAL.get(base) }),
    ]);
    if (id !== loadId) return;
    candles = minutes;
    shown = long ?? minutes;
  } catch {
    if (id !== loadId) return;
    historyError = 'Could not load price history. Retrying';
    renderStatus();
    setTimeout(() => { if (id === loadId) void loadReal(); }, 3000);
    return;
  }
  if (id !== loadId) return;
  seed = candles;
  chart.setHistory(shown);
  oldest = shown[0]?.time;
  loaded = shown.length;
  longNewest = baseMs === MINUTE || !shown.length ? 0 : shown[shown.length - 1].time;
  serverNewest = candles.length ? candles[candles.length - 1].time : 0;
  ready = true;
  for (const e of pending) apply(e, 'real');
  pending = [];
  renderStatus();
  void ensureDepth();
}

async function loadOlder(count: number): Promise<void> {
  if (!ready || loadingOlder || noMoreOlder || oldest === undefined || loaded >= MAX_LOADED) return;
  const id = loadId;
  loadingOlder = true;
  try {
    const older = await feed.history(symbol, { before: oldest, count: Math.min(count, MAX_LOADED - loaded), interval: INTERVAL.get(baseMs) });
    if (id !== loadId) return;
    if (older.length === 0) { noMoreOlder = true; return; }
    chart.prependHistory(older);
    oldest = older[0].time;
    loaded += older.length;
  } catch {
    // Leave it: the next scroll to the left edge tries again.
  } finally {
    if (id === loadId) loadingOlder = false;
  }
}

/** Longer candles need more history loaded. Fetch it quietly in the background. */
async function ensureDepth(): Promise<void> {
  const id = loadId;
  while (id === loadId && ready && !noMoreOlder && loaded < DEPTH[timeframe]) {
    if (loadingOlder) { await new Promise((r) => setTimeout(r, 200)); continue; }
    const before = loaded;
    await loadOlder(5000);
    if (loaded === before) break;
  }
}

function onTick(e: TickEvent): void {
  lastTick = e;
  lastTickAt = Date.now();
  tickStamps.push(lastTickAt);
  if (tickStamps.length > 120) tickStamps = tickStamps.slice(-60);
  if (ready) apply(e, 'real'); else pending.push(e);
  dirty = true;
}

/**
 * Keep finished candles equal to the server's record.
 * The price source publishes each minute about 40 seconds after it ends, so history is always a
 * minute or two behind the live stream. This asks for whatever the server has finished since the
 * last time and sends it as one 'reconcile'. It closes the hole between history and the first live
 * price after loading, fills the minutes missed while disconnected, and replaces each candle built
 * from live prices with the server's exact one.
 */
async function syncFinished(): Promise<void> {
  if (!ready || syncing || !serverNewest || isClosed()) return; // a closed market has nothing new to fetch
  const now = Date.now();
  if (!backOnline && now < serverNewest + 2 * MINUTE + PUBLISH_DELAY) return; // nothing new can exist yet
  const id = loadId;
  const report = backOnline;
  backOnline = false;
  syncing = true;
  try {
    const count = Math.min(5000, Math.ceil((now - serverNewest) / MINUTE) + 1);
    const candles = (await feed.history(symbol, { count })).filter((c) => c.time > serverNewest);
    if (id !== loadId || !ready) return;
    let replaced = 0;
    if (baseMs !== MINUTE) await syncLong(id, now, report);
    if (id !== loadId || !ready) return;
    if (candles.length) {
      // On hourly or daily candles the minutes only feed the header; the chart is reconciled by syncLong.
      if (baseMs === MINUTE) replaced = apply({ type: 'reconcile', candles }, 'real').replaced ?? 0;
      // Keep our own copy of history in step, so the header price and its change follow the newest finished candle.
      const have = seed.length ? seed[seed.length - 1].time : 0;
      const fresh = candles.filter((c) => c.time > have);
      if (fresh.length) { seed = seed.concat(fresh); dirty = true; }
      // The minute of the newest live price keeps its live close in the chart, so do not tick it off
      // as settled until a newer price has arrived: the next check then replaces it with the server's.
      const settled = Math.min(candles[candles.length - 1].time, (lastTick ? lastTick.time : Infinity) - MINUTE);
      serverNewest = Math.max(serverNewest, settled);
    }
    if (report && baseMs !== MINUTE) say('Back online. Finished candles are checked against the server\'s record.');
    else if (report) {
      say(replaced
        ? `Back online. The server sent ${replaced} finished ${replaced === 1 ? 'minute' : 'minutes'} to fill what was missed.`
        : 'Back online. No whole minute was missed, so there is no hole to fill. The minutes that lost some prices are replaced by the server\'s record as soon as it publishes them (under a minute).');
    }
  } catch {
    if (report && id === loadId) say('Back online, but the missed minutes could not be fetched yet. Trying again.');
    if (report) backOnline = true;
  } finally {
    syncing = false;
  }
}

/** On hourly or daily candles: once a candle has finished, replace it with the server's own record of it. */
async function syncLong(id: number, now: number, force: boolean): Promise<void> {
  if (!longNewest || (!force && now < longNewest + baseMs + PUBLISH_DELAY)) return;
  const count = Math.min(5000, Math.ceil((now - longNewest) / baseMs) + 2);
  const got = await feed.history(symbol, { count, interval: INTERVAL.get(baseMs) });
  if (id !== loadId || !ready || !got.length) return;
  // The newest one is still forming, and live prices own it.
  const done = got.slice(0, -1).filter((c) => c.time >= longNewest);
  if (done.length) apply({ type: 'reconcile', candles: done }, 'real');
  longNewest = Math.max(longNewest, got[got.length - 1].time);
}

feed.onStatus((s) => {
  const was = feedStatus;
  feedStatus = s;
  if (chart) chart.update({ type: 'status', status: s });
  const down = s === 'reconnecting' || s === 'offline';
  if (down && !lostAt && lastTickAt) lostAt = lastTickAt;
  if (s === 'live' && lostAt && was !== 'live') {
    lostAt = 0;
    dropUntil = 0;
    backOnline = true;
    void syncFinished();
  }
  renderStatus();
});

// ---------- controls ----------

/** A group of pill buttons with one highlight that glides to the chosen button. */
function pills<T extends string>(host: HTMLElement, items: { id: T; label: string; icon?: string }[], current: () => T, pick: (id: T) => void): void {
  const glide = document.createElement('span');
  glide.className = 'glide still';
  host.appendChild(glide);
  const buttons = items.map((it) => {
    const b = document.createElement('button');
    b.type = 'button';
    if (it.icon) { b.innerHTML = it.icon; b.setAttribute('aria-label', it.label); b.title = it.label; } else b.textContent = it.label;
    b.addEventListener('click', () => { pick(it.id); sync(); });
    host.appendChild(b);
    return b;
  });
  const sync = (): void => {
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(items[i].id === current())));
    const on = buttons[items.findIndex((it) => it.id === current())];
    if (!on) return;
    glide.style.width = `${on.offsetWidth}px`;
    glide.style.transform = `translateX(${on.offsetLeft}px)`;
  };
  sync();
  requestAnimationFrame(() => glide.classList.remove('still')); // placed without sliding the first time
  // Button sizes change with the window (phone layout) and once fonts settle: re-place without sliding.
  new ResizeObserver(() => {
    glide.classList.add('still');
    sync();
    requestAnimationFrame(() => glide.classList.remove('still'));
  }).observe(host);
}

// ---------- market picker ----------

const symbolButton = $<HTMLButtonElement>('symbol-button');
const picker = $('picker');
const pickerSearch = $<HTMLInputElement>('picker-search');
const pickerList = $('picker-list');
const KINDS: Kind[] = ['crypto', 'forex', 'metal', 'stock', 'etf'];
let options: HTMLElement[] = [];
let active = -1;
let pickerClosing = 0;

function setSymbol(m: Market): void {
  if (m.symbol === symbol) return;
  market = m;
  symbol = m.symbol;
  money = priceFormat(m);
  try { localStorage.setItem('eleven-symbol', symbol); } catch { /* private mode: the choice lasts for this visit only */ }
  const url = new URL(location.href);
  url.searchParams.set('symbol', symbol.replace('/', ''));
  history.replaceState(null, '', url);
  $('symbol-name').textContent = symbol;
  chart.setAnchor(null);
  chart.setHistory([]);
  styleChart();
  news?.refresh();
  void loadReal();
}

function listMarkets(): void {
  const words = pickerSearch.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const plain = (t: string): string => t.toLowerCase();
  const found = MARKETS.filter((m) => {
    const hay = `${plain(m.symbol)} ${plain(m.symbol.replace('/', ''))} ${plain(m.name)} ${plain(KIND_NAME[m.kind])}`;
    return words.every((w) => hay.includes(w));
  });
  pickerList.textContent = '';
  options = [];
  for (const kind of KINDS) {
    const group = found.filter((m) => m.kind === kind);
    if (!group.length) continue;
    const h = document.createElement('h3');
    h.textContent = KIND_NAME[kind];
    pickerList.appendChild(h);
    for (const m of group) {
      const row = document.createElement('div');
      row.id = `market-${m.symbol.replace('/', '-')}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(m.symbol === symbol));
      row.dataset.symbol = m.symbol;
      const b = document.createElement('b');
      b.textContent = m.symbol;
      const name = document.createElement('span');
      name.textContent = m.name;
      row.append(b, name);
      pickerList.appendChild(row);
      options.push(row);
    }
  }
  if (!options.length) {
    const none = document.createElement('p');
    none.className = 'none';
    none.textContent = 'No market matches that.';
    pickerList.appendChild(none);
  }
  // Start on the current market while nothing is typed, otherwise on the best match.
  const current = options.findIndex((o) => o.dataset.symbol === symbol);
  mark(words.length || current < 0 ? 0 : current);
}

function mark(i: number): void {
  options[active]?.classList.remove('on');
  active = options.length ? (i + options.length) % options.length : -1;
  const on = options[active];
  if (on) {
    on.classList.add('on');
    on.scrollIntoView({ block: 'nearest' });
    pickerSearch.setAttribute('aria-activedescendant', on.id);
  } else pickerSearch.removeAttribute('aria-activedescendant');
}

function showPicker(open: boolean, refocus = true): void {
  clearTimeout(pickerClosing);
  symbolButton.setAttribute('aria-expanded', String(open));
  if (open) {
    picker.classList.remove('leaving');
    picker.hidden = false;
    pickerSearch.value = '';
    listMarkets();
    // On a touch screen do not raise the keyboard over the list; a tap on the box does that.
    if (!matchMedia('(pointer: coarse)').matches) pickerSearch.focus();
  } else if (!picker.hidden) {
    picker.classList.add('leaving');
    pickerClosing = window.setTimeout(() => { picker.hidden = true; picker.classList.remove('leaving'); }, calm.matches ? 0 : 140);
    if (refocus) symbolButton.focus();
  }
}

function choose(row: HTMLElement | undefined): void {
  const m = MARKETS.find((x) => x.symbol === row?.dataset.symbol);
  if (!m) return;
  showPicker(false);
  setSymbol(m);
}

$('symbol-name').textContent = symbol;
// On phones the keyboard can cover the bottom of the page without resizing it: lift the sheet above it.
const vv = window.visualViewport;
if (vv) {
  const lift = (): void => { picker.style.setProperty('--keyboard', `${Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))}px`); };
  vv.addEventListener('resize', lift);
  vv.addEventListener('scroll', lift);
}
symbolButton.addEventListener('click', () => showPicker(picker.hidden || picker.classList.contains('leaving')));
$('picker-shade').addEventListener('pointerdown', () => showPicker(false, false));
pickerSearch.addEventListener('input', listMarkets);
pickerList.addEventListener('click', (e) => choose((e.target as HTMLElement).closest<HTMLElement>('[role="option"]') ?? undefined));
pickerList.addEventListener('pointermove', (e) => {
  const i = options.indexOf((e.target as HTMLElement).closest<HTMLElement>('[role="option"]') as HTMLElement);
  if (i >= 0 && i !== active && e.pointerType === 'mouse') { options[active]?.classList.remove('on'); active = i; options[i].classList.add('on'); }
});
picker.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') mark(active + 1);
  else if (e.key === 'ArrowUp') mark(active - 1);
  else if (e.key === 'Home') mark(0);
  else if (e.key === 'End') mark(options.length - 1);
  else if (e.key === 'Enter') choose(options[active]);
  else if (e.key === 'Escape') showPicker(false);
  else if (e.key === 'Tab') showPicker(false, false);
  else return;
  if (e.key !== 'Tab') e.preventDefault();
  e.stopPropagation();
});

pills($('timeframes'), TIMEFRAMES.map((t) => ({ id: t, label: t })), () => timeframe, (t) => {
  timeframe = t;
  if (BASE[t] !== baseMs) {
    // Crossing between minute, hourly and daily data: the chart is rebuilt on the new candle length and reloaded.
    baseMs = BASE[t];
    ready = false;
    offView();
    offSince();
    chart.destroy();
    mountChart();
    void loadReal();
    return;
  }
  chart.setTimeframe(t);
  renderStatus();
  void ensureDepth();
});
pills($('types'), TYPES, () => chartType, (t) => {
  chartType = t;
  chart.setOptions({ type: t });
});

// The stress tests open as a sheet. On a phone the chart shrinks to the space above it.
let closing = 0;
function showPanel(open: boolean): void {
  clearTimeout(closing);
  panelToggle.setAttribute('aria-expanded', String(open));
  app.classList.toggle('sheet-open', open);
  if (open) {
    panel.classList.remove('leaving');
    panel.hidden = false;
  } else if (!panel.hidden) {
    panel.classList.add('leaving');
    closing = window.setTimeout(() => { panel.hidden = true; panel.classList.remove('leaving'); }, calm.matches ? 0 : 160);
  }
  chart.resize();
}
panelToggle.addEventListener('click', () => showPanel(panelToggle.getAttribute('aria-expanded') !== 'true'));
$('panel-close').addEventListener('click', () => showPanel(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden && panel.contains(document.activeElement)) showPanel(false); });

// News: one line of headlines above the dock. Open to start with on a wide screen, closed on a phone.
function showNews(open: boolean): void {
  newsOpen = open;
  news?.setOpen(open);
  app.classList.toggle('news-open', open);
  newsToggle.setAttribute('aria-pressed', String(open));
  if (open) news?.refresh();
}
newsToggle.addEventListener('click', () => showNews(!newsOpen));

// Since here: the button shows the hint; once a candle is picked, the same button clears the measure.
sinceToggle.addEventListener('click', () => {
  if (chart.getSince()) { chart.setAnchor(null); tip.hidden = true; }
  else tip.hidden = !tip.hidden;
  sinceToggle.setAttribute('aria-pressed', String(!tip.hidden));
});

// Light or dark: remembered on this device, otherwise the device's own setting.
function renderTheme(): void {
  document.documentElement.dataset.theme = theme;
  themeToggle.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#07080a' : '#fbfaf7');
}
themeToggle.addEventListener('click', () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('eleven-theme', theme); } catch { /* private mode: the choice lasts for this visit only */ }
  renderTheme();
  styleChart();
});
renderTheme();

// Keyboard shortcuts list: opens on hover or focus, and on a click for good measure.
keysToggle.addEventListener('click', () => keysToggle.setAttribute('aria-expanded', String(keysToggle.getAttribute('aria-expanded') !== 'true')));

// The "For AI agents" card: the MCP address to copy, and this chart as an agent reads it.
const aiToggle = $<HTMLButtonElement>('ai-toggle');
const MCP_URL = RELAY_URL + '/mcp';
$('ai-mcp').textContent = MCP_URL;
$('ai-json').textContent = JSON.stringify({ mcpServers: { 'eleven-eleven': { url: MCP_URL } } });
function openAi(open: boolean): void {
  aiToggle.setAttribute('aria-expanded', String(open));
  if (!open) return;
  const q = `${RELAY_URL}/agent?symbol=${encodeURIComponent(symbol)}&timeframe=${timeframe}`;
  $<HTMLAnchorElement>('ai-text').href = q + '&format=text';
  $<HTMLAnchorElement>('ai-data').href = q;
}
aiToggle.addEventListener('click', () => openAi(aiToggle.getAttribute('aria-expanded') !== 'true'));
document.addEventListener('pointerdown', (e) => { if (!$('ai').contains(e.target as Node)) openAi(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') openAi(false); });
for (const b of Array.from($('ai-pop').querySelectorAll<HTMLButtonElement>('[data-copy]'))) {
  b.addEventListener('click', () => {
    void navigator.clipboard.writeText($(b.dataset.copy!).textContent ?? '').then(() => {
      b.textContent = 'Copied';
      setTimeout(() => { b.textContent = 'Copy'; }, 1400);
    });
  });
}
keysToggle.addEventListener('blur', () => keysToggle.setAttribute('aria-expanded', 'false'));

const sized = new ResizeObserver(() => { if (chart) styleChart(); });
sized.observe(head);
sized.observe($('chart-wrap'));

$('reload').addEventListener('click', reloadReal);
$('notice-reload').addEventListener('click', reloadReal);

function reloadReal(): void {
  say('Reloaded real data. The chart shows only real prices again.');
  chart.setHistory([]);
  void loadReal();
}

// ---------- stress tests ----------

const running = new Set<string>();
const TESTS: Record<string, () => Promise<void> | void> = {
  duplicates() {
    const t = needTick(); if (!t) return;
    const tally = {};
    for (let i = 0; i < 50; i++) apply({ type: 'tick', time: t.time, price: t.price }, 'test', tally);
    say(`Sent the latest real price again 50 times. ${summary(tally)}`);
  },

  late() {
    const t = needTick(); if (!t) return;
    const tally = {};
    for (let k = 1; k <= 20; k++) {
      apply({ type: 'tick', time: t.time - k * MINUTE, price: wobble(t.price, 0.001) }, 'test', tally);
    }
    apply({ type: 'tick', time: t.time - 60 * 24 * 60 * MINUTE, price: t.price }, 'test', tally);
    say(`Sent 20 test prices stamped 1 to 20 minutes ago and one stamped 60 days ago. ${summary(tally)}`);
  },

  async drop() {
    dropUntil = Date.now() + 20_000;
    feed.simulateDrop(20_000);
    say('Connection closed on purpose. It reconnects in 20 seconds, then the missed minutes come from the server.');
    renderStatus();
    await sleep(20_500);
  },

  skip() {
    const t = needTick(); if (!t) return;
    const tally = {};
    const now = Math.floor(Date.now() / MINUTE) * MINUTE;
    const r = apply({ type: 'tick', time: Math.max(t.time, now) + 6 * MINUTE, price: t.price }, 'test', tally);
    say(`Sent one test price stamped 6 minutes ahead. ${r.gap ? `The chart marked ${r.gap.missing} missing minutes.` : summary(tally)}`);
  },

  async burst() {
    const t = needTick(); if (!t) return;
    const tally = {};
    const perSecond = Math.max(1, liveRate()) * 10;
    let price = t.price;
    let sent = 0;
    const start = performance.now();
    const id = loadId;
    await frames(10_000, (elapsed) => {
      if (id !== loadId) return; // real data was reloaded: stop sending test prices
      const due = Math.floor((elapsed / 1000) * perSecond);
      for (; sent < due; sent++) {
        price = wobble(price, 0.0001);
        apply({ type: 'tick', time: Math.floor(Date.now() / MINUTE) * MINUTE, price }, 'test', tally);
      }
      if (sent % 20 === 0) say(`Sending test prices at ${Math.round(perSecond)} per second: ${sent} so far.`);
    });
    if (id !== loadId) return;
    const secs = (performance.now() - start) / 1000;
    say(`Sent ${sent} test prices in ${secs.toFixed(0)} seconds (${Math.round(sent / secs)} per second, 10 times the live rate). ${summary(tally)}`);
  },

  async resize() {
    let n = 0;
    await frames(3000, (elapsed) => {
      const a = elapsed / 90;
      chartEl.style.width = `${60 + 40 * Math.abs(Math.sin(a))}%`;
      chartEl.style.height = `${60 + 40 * Math.abs(Math.cos(a * 1.3))}%`;
      chart.resize();
      n++;
    });
    chartEl.style.width = '';
    chartEl.style.height = '';
    chart.resize();
    say(`Resized the chart ${n} times in 3 seconds, then put it back.`);
  },

  async timeframes() {
    let n = 0;
    let last = -1;
    await frames(3000, (elapsed) => {
      const step = Math.floor(elapsed / 60);
      if (step === last) return;
      last = step;
      chart.setTimeframe(TIMEFRAMES[step % TIMEFRAMES.length]);
      n++;
    });
    chart.setTimeframe(timeframe);
    say(`Switched candle length ${n} times in 3 seconds, then back to ${timeframe}.`);
  },

  async recreate() {
    for (let i = 0; i < 10; i++) {
      offView();
      offSince();
      chart.destroy();
      mountChart();
      chart.setHistory(seed);
      await sleep(100);
    }
    const canvases = chartEl.querySelectorAll('canvas').length;
    say(`Removed and rebuilt the chart 10 times. ${canvases} canvas left on the page. Real data reloaded.`);
    await loadReal();
  },
};

$('tests').addEventListener('click', (ev) => {
  const btn = (ev.target as HTMLElement).closest('button');
  const name = btn?.dataset.test;
  if (!btn || !name || running.has(name)) return;
  // The tests send prices minutes apart, so they need one-minute candles underneath.
  if (baseMs !== MINUTE) { say('The stress tests work on one-minute data. Switch to 1m, 5m or 15m, then run them.'); return; }
  running.add(name);
  btn.disabled = true;
  Promise.resolve()
    .then(() => TESTS[name]())
    .catch(() => say('That test stopped early.'))
    .then(() => { running.delete(name); btn.disabled = false; });
});

function needTick(): TickEvent | undefined {
  if (isClosed()) say('This market is closed, so there is no live price to test with. Pick a crypto market, which trades all week.');
  else if (!lastTick || !ready) say('Waiting for the first live price. Try again in a moment.');
  return ready ? lastTick : undefined;
}
function wobble(price: number, by: number): number {
  return +(price * (1 + (Math.random() - 0.5) * 2 * by)).toFixed(market.decimals);
}
function liveRate(): number {
  const cutoff = Date.now() - 30_000;
  const recent = tickStamps.filter((t) => t >= cutoff);
  return recent.length / 30;
}
function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)); }
function frames(ms: number, step: (elapsed: number) => void): Promise<void> {
  return new Promise((resolve) => {
    const start = performance.now();
    const tick = (now: number): void => {
      const elapsed = now - start;
      step(Math.min(elapsed, ms));
      if (elapsed < ms) requestAnimationFrame(tick); else resolve();
    };
    requestAnimationFrame(tick);
  });
}
function summary(tally: Partial<Record<UpdateOutcome, number>>): string {
  const parts = OUTCOMES.filter((o) => tally[o.id]).map((o) => `${tally[o.id]} ${o.label.toLowerCase()}`);
  return parts.length ? `Result: ${parts.join(', ')}.` : '';
}
function say(text: string): void { testLog.textContent = text; }

// ---------- what is shown ----------

let dirty = true;
const nf = new Intl.NumberFormat('en-US');

/** True when this market is shut: it is one that shuts, its newest candle is old, and no live price has come. */
function isClosed(): boolean {
  return !market.always && ready && !lastTick && serverNewest > 0 && Date.now() - serverNewest > CLOSED_AFTER;
}

/** The newest real price we have: the live one, or until one comes, the close of the newest candle. */
function quote(): { time: number; price: number } | undefined {
  if (lastTick) return lastTick;
  const last = ready ? seed[seed.length - 1] : undefined;
  return last ? { time: last.time, price: last.close } : undefined;
}

function renderStatus(): void {
  const shut = isClosed() && feedStatus !== 'reconnecting' && feedStatus !== 'offline';
  statusEl.dataset.state = shut ? 'closed' : feedStatus;
  let text = STATUS_TEXT[feedStatus];
  if (historyError) text = historyError;
  else if (feedStatus === 'reconnecting' && dropUntil > Date.now()) text = `Reconnecting in ${Math.ceil((dropUntil - Date.now()) / 1000)} s (test)`;
  // The newest candle covers the minute that starts at its time, so the last price came by the end of it.
  else if (shut) text = `Market closed · last price ${dayTime.format(serverNewest + MINUTE).replace(',', '')}`;
  else if (feedStatus === 'delayed' && lastTickAt) text = `Delayed · no new price for ${Math.round((Date.now() - lastTickAt) / 1000)} s`;
  else if (!ready && feedStatus === 'live') text = 'Loading history';
  else if (feedStatus === 'live') text = `Live · ${CANDLE_NAME[timeframe]} candles`;
  if (statusText.textContent !== text) statusText.textContent = text;
  renderPrice();
}

// ---------- the big price ----------


/** Show the newest real price. Only the digits that changed roll: up when the price rose, down when it fell. */
function renderPrice(): void {
  const q = quote();
  const text = q ? money.format(q.price) : '';
  if (text === shownPrice) { renderChange(); return; }
  const value = q ? q.price : 0;
  const rose = value >= shownValue;
  const roll = !calm.matches && shownPrice !== '' && text !== '' && !document.hidden;
  priceText.textContent = text;
  if (text.length !== shownPrice.length || !priceDigits.firstElementChild) {
    // A different number of characters (or the first price): lay the slots out afresh.
    priceDigits.textContent = '';
    for (const ch of text) priceDigits.appendChild(slot(ch));
    if (!text) priceDigits.textContent = '\u00a0';
  } else {
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== shownPrice[i]) change(priceDigits.children[i] as HTMLElement, text[i], roll, rose);
    }
  }
  if (roll) {
    priceEl.classList.remove('up', 'down');
    priceEl.classList.add(rose ? 'up' : 'down');
    clearTimeout(tint);
    tint = window.setTimeout(() => priceEl.classList.remove('up', 'down'), 250);
  }
  shownPrice = text;
  shownValue = value;
  renderChange();
}
function slot(ch: string): HTMLElement {
  const el = document.createElement('span');
  el.className = 'digit';
  const now = document.createElement('span');
  now.textContent = ch;
  el.appendChild(now);
  return el;
}
function change(el: HTMLElement, ch: string, roll: boolean, rose: boolean): void {
  while (el.children.length > 1) el.lastElementChild!.remove(); // a roll still under way: drop it
  const now = el.firstElementChild as HTMLElement;
  if (!roll) { now.textContent = ch; return; }
  const out = document.createElement('span');
  out.className = 'out';
  out.textContent = now.textContent;
  now.textContent = ch;
  el.appendChild(out);
  const to = rose ? '-100%' : '100%', from = rose ? '100%' : '-100%';
  const timing = { duration: 250, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
  now.animate([{ transform: `translateY(${from})` }, { transform: 'translateY(0)' }], timing);
  out.animate([{ transform: 'translateY(0)' }, { transform: `translateY(${to})` }], timing).onfinish = () => out.remove();
}

/**
 * The change line. While prices are coming: the newest price against the price 24 hours earlier.
 * While the market is closed: its last price against the close of the trading day before.
 */
function renderChange(): void {
  const q = quote();
  let base: number | undefined;
  let what = 'in the past 24 hours';
  if (q && seed.length) {
    if (isClosed()) {
      let i = seed.length - 1;
      while (i > 0 && seed[i].time - seed[i - 1].time < SESSION_BREAK) i--;
      if (i > 0) { base = seed[i - 1].close; what = 'since the previous close'; }
      else what = 'in the 24 hours before it closed';
    }
    if (base === undefined) {
      const cutoff = q.time - DAY;
      let lo = 0, hi = seed.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (seed[mid].time <= cutoff) lo = mid; else hi = mid - 1; }
      // The price at that moment: the open of the candle that starts there, or the last close before it.
      if (seed[lo].time <= cutoff && cutoff - seed[lo].time < 30 * MINUTE) base = seed[lo].time === cutoff ? seed[lo].open : seed[lo].close;
    }
  }
  if (!q || base === undefined) { changeEl.className = 'change'; if (changeEl.textContent !== '\u00a0') changeEl.textContent = '\u00a0'; return; }
  const by = q.price - base;
  const pct = (by / base) * 100;
  const sign = by > 0 ? '+' : by < 0 ? '\u2212' : '';
  const cls = `change ${by >= 0 ? 'up' : 'down'}`;
  if (changeEl.className !== cls) changeEl.className = cls;
  const html = `<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 1.5 9.5 8.5h-9z"/></svg><b>${sign}${Math.abs(pct).toFixed(2)}%</b><span>${sign}${money.format(Math.abs(by))} ${what}</span>`;
  if (changeEl.innerHTML !== html) changeEl.innerHTML = html;
}

const countCells = OUTCOMES.map((o) => {
  const tr = document.createElement('tr');
  const name = document.createElement('td');
  name.textContent = o.label;
  const real = document.createElement('td');
  const test = document.createElement('td');
  tr.append(name, real, test);
  countsBody.appendChild(tr);
  return { id: o.id, real, test };
});

function renderCounts(): void {
  for (const c of countCells) {
    c.real.textContent = nf.format(counts.real[c.id] ?? 0);
    c.test.textContent = nf.format(counts.test[c.id] ?? 0);
  }
  notice.hidden = testEvents === 0;
  if (testEvents) noticeText.textContent = `The chart now includes ${nf.format(testEvents)} made-up test ${testEvents === 1 ? 'event' : 'events'}.`;
}

let lastFrames = 0, lastReadAt = performance.now();
function renderReadout(): void {
  const s = chart.getStats();
  const now = performance.now();
  // Frames drawn per second. Zero while nothing changes, because the chart then does no work.
  const fps = Math.max(0, Math.round(((s.frames - lastFrames) * 1000) / Math.max(1, now - lastReadAt)));
  lastFrames = s.frames; lastReadAt = now;
  const draw = `${s.drawMs.toFixed(1)} ms draw / ${fps} fps`;
  const html = `<span class="long">${draw} · ${nf.format(s.stored)} in memory · ${nf.format(s.drawn)} drawn</span>`
    + `<span class="short">${s.drawMs.toFixed(1)} ms / ${fps} fps · ${nf.format(s.stored)}</span>`;
  if (readoutEl.innerHTML !== html) readoutEl.innerHTML = html;
}

setInterval(() => {
  renderStatus();
  renderReadout();
  if (dirty) { dirty = false; renderCounts(); }
}, 250);

setInterval(() => void syncFinished(), 10_000);

// ---------- start ----------

mountChart();
renderCounts();
void loadReal();
