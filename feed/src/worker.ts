// Price relay for the Eleven Eleven demo.
// Keeps the Twelve Data key on the server, holds ONE upstream connection,
// and passes raw prices to every browser that is watching.
//
//   GET /history?symbol=BTC/USD&before=<ms>&count=<n>   one-minute candles, oldest first
//   GET /live   (WebSocket)  send {"action":"subscribe","symbol":"BTC/USD"}
//   POST /mcp                the same, as an MCP server for AI clients (see mcp.ts)
//   GET /symbols             the markets on offer
//   GET /health              what the relay is doing right now
//   GET /news?symbol=BTC/USD headlines from the last two days (Context.dev News Search); &days=14 or 60 for a longer look back
//   GET /agent?symbol=BTC/USD&timeframe=1m&candles=120   the chart as data, for software and AI agents (see agent.ts)

import { agent } from './agent.ts';
import { mcp } from './mcp.ts';

interface Env {
  TWELVE_DATA_API_KEY: string;
  CONTEXT_DEV_API_KEY: string;
  RELAY: { idFromName(name: string): unknown; get(id: unknown): { fetch(req: Request): Promise<Response> } };
}

type Kind = 'crypto' | 'forex' | 'metal' | 'stock' | 'etf';
/** Every market the relay serves. `always` means it trades around the clock, weekends included. */
const CATALOGUE: { symbol: string; name: string; kind: Kind; always: boolean }[] = [
  { symbol: 'BTC/USD', name: 'Bitcoin', kind: 'crypto', always: true },
  { symbol: 'ETH/USD', name: 'Ethereum', kind: 'crypto', always: true },
  { symbol: 'SOL/USD', name: 'Solana', kind: 'crypto', always: true },
  { symbol: 'XRP/USD', name: 'XRP', kind: 'crypto', always: true },
  { symbol: 'DOGE/USD', name: 'Dogecoin', kind: 'crypto', always: true },
  { symbol: 'BNB/USD', name: 'BNB', kind: 'crypto', always: true },
  { symbol: 'EUR/USD', name: 'Euro / US dollar', kind: 'forex', always: false },
  { symbol: 'GBP/USD', name: 'British pound / US dollar', kind: 'forex', always: false },
  { symbol: 'USD/JPY', name: 'US dollar / Japanese yen', kind: 'forex', always: false },
  { symbol: 'XAU/USD', name: 'Gold', kind: 'metal', always: false },
  { symbol: 'AAPL', name: 'Apple', kind: 'stock', always: false },
  { symbol: 'NVDA', name: 'Nvidia', kind: 'stock', always: false },
  { symbol: 'TSLA', name: 'Tesla', kind: 'stock', always: false },
  { symbol: 'MSFT', name: 'Microsoft', kind: 'stock', always: false },
  { symbol: 'SPY', name: 'S&P 500 ETF', kind: 'etf', always: false },
  { symbol: 'QQQ', name: 'Nasdaq 100 ETF', kind: 'etf', always: false },
];
const SYMBOLS = CATALOGUE.map((c) => c.symbol);
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Authorization' };

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', ...CORS, ...extra },
  });
}

/** "2026-12-13 09:02:00" (UTC) -> ms */
/** Candle lengths /history can serve, by Twelve Data's interval name. */
const INTERVALS: Record<string, number> = { '1min': 60_000, '1h': 3_600_000, '1day': 86_400_000 };

function parseUtc(s: string): number {
  // Daily candles carry a date only.
  return Date.parse(s.length <= 10 ? s + 'T00:00:00Z' : s.replace(' ', 'T') + 'Z');
}
function formatUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

async function history(url: URL, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
  const symbol = url.searchParams.get('symbol') ?? 'BTC/USD';
  if (!SYMBOLS.includes(symbol)) return json({ error: `Unknown symbol. Use one of: ${SYMBOLS.join(', ')}` }, 400);
  const count = Math.max(1, Math.min(5000, Math.floor(Number(url.searchParams.get('count')) || 1000)));
  const beforeRaw = url.searchParams.get('before');
  const before = beforeRaw ? Math.floor(Number(beforeRaw)) : NaN;
  if (beforeRaw && !(before > 0)) return json({ error: '"before" must be a time in milliseconds' }, 400);
  // Candle length, in Twelve Data's own names. Hours and days come ready-made from the source, not built from minutes here.
  const interval = url.searchParams.get('interval') ?? '1min';
  const step = INTERVALS[interval];
  if (!step) return json({ error: `Unknown interval. Use one of: ${Object.keys(INTERVALS).join(', ')}` }, 400);

  // Short shared cache: many browsers asking for the same thing cost one upstream call.
  const cache = (caches as unknown as { default: Cache }).default;
  const cacheKey = new Request(`https://cache.local/history?s=${symbol}&i=${interval}&c=${count}&b=${beforeRaw ? before : ''}`);
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  const q = new URLSearchParams({
    symbol, interval, outputsize: String(count), timezone: 'UTC', apikey: env.TWELVE_DATA_API_KEY,
  });
  // end_date includes the candle starting at that moment, so ask up to the last candle that starts before `before`.
  // A stock's hourly candles start on the half hour, so only step back a whole minute, never a whole candle.
  if (beforeRaw) q.set('end_date', formatUtc(Math.floor((before - 1) / 60_000) * 60_000));
  let data: { status?: string; code?: number; message?: string; values?: Record<string, string>[] };
  try {
    const r = await fetch(`https://api.twelvedata.com/time_series?${q}`);
    data = await r.json();
  } catch {
    return json({ error: 'The price source did not answer' }, 502);
  }
  if (data.status !== 'ok' || !Array.isArray(data.values)) {
    // "No data" for a span, or asking for older than the source has, is an empty answer, not a failure.
    if ((data.code === 400 && /no data/i.test(data.message ?? '')) || (data.code === 404 && beforeRaw && /not found/i.test(data.message ?? ''))) return json({ symbol, interval, candles: [] });
    return json({ error: 'The price source refused the request', code: data.code ?? null }, 502);
  }
  const candles = [];
  for (let i = data.values.length - 1; i >= 0; i--) {
    const v = data.values[i];
    const time = parseUtc(v.datetime);
    if (!Number.isFinite(time) || (beforeRaw && time >= before)) continue;
    const c: Record<string, number> = { time, open: +v.open, high: +v.high, low: +v.low, close: +v.close };
    if (v.volume !== undefined && v.volume !== '') c.volume = +v.volume;
    candles.push(c);
  }
  // Old spans never change, so keep them longer. The newest span includes the candle still forming.
  const res = json({ symbol, interval, candles }, 200, { 'Cache-Control': `public, max-age=${beforeRaw ? 300 : 3}` });
  ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}

// ---------- news ----------
// Headlines come from Context.dev News Search (POST https://api.context.dev/v1/news/search).
// Only articles with a publish time stated by the publisher are kept; nothing is guessed.

interface NewsItem { id: string; time: number; title: string; source: string; url: string }
interface NewsArticle {
  id?: string; story_id?: string; url?: string; title?: string; published_at?: string | null; type?: string;
  source?: { name?: string; domain?: string };
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** How far back /news can look, in days. Two days is the default; the longer ones are for hourly and daily charts. */
const NEWS_DAYS = [2, 14, 60];
/** On a long look back, keep at most this many stories per day so one busy day cannot fill the list. */
const NEWS_PER_DAY = 2;
/** A long look back is asked for in slices this long, so old days get as fair a search as recent ones. */
const NEWS_SLICE_DAYS: Record<number, number> = { 2: 2, 14: 7, 60: 10 };
const NEWS_FRESH_S = 180;
const NEWS_MAX = 20;
/** What to search for, and the words a headline must contain to count as being about that coin. */
const NEWS_TOPICS: Record<string, { query: string; words: RegExp }> = {
  'BTC/USD': { query: '"Bitcoin"', words: /\b(bitcoin|btc)\b/i },
  'ETH/USD': { query: '"Ethereum"', words: /\b(ethereum|ether|eth)\b/i },
  'SOL/USD': { query: '"Solana"', words: /\b(solana|sol)\b/i },
  'XRP/USD': { query: '"XRP"', words: /\b(xrp|ripple)\b/i },
  'DOGE/USD': { query: '"Dogecoin"', words: /\b(dogecoin|doge)\b/i },
  'BNB/USD': { query: '"BNB"', words: /\b(bnb|binance)\b/i },
  'EUR/USD': { query: '"euro" currency', words: /\b(euro|eur|ecb|eurozone)\b/i },
  'GBP/USD': { query: '"pound sterling"', words: /\b(pound|sterling|gbp|bank of england)\b/i },
  'USD/JPY': { query: '"yen"', words: /\b(yen|jpy|bank of japan|boj)\b/i },
  'XAU/USD': { query: '"gold price"', words: /\b(gold|bullion|xau)\b/i },
  AAPL: { query: '"Apple"', words: /\b(apple|aapl|iphone)\b/i },
  NVDA: { query: '"Nvidia"', words: /\b(nvidia|nvda)\b/i },
  TSLA: { query: '"Tesla"', words: /\b(tesla|tsla)\b/i },
  MSFT: { query: '"Microsoft"', words: /\b(microsoft|msft)\b/i },
  SPY: { query: '"S&P 500"', words: /(s&p 500|s&p|\bspy\b|wall street)/i },
  QQQ: { query: '"Nasdaq"', words: /\b(nasdaq|qqq)\b/i },
};

/** "Headline - Decrypt", "Headline | The Motley Fool", "Headline By Investing.com" -> "Headline" */
function cleanTitle(title: string, source: string): string {
  let t = title.replace(/\s+/g, ' ').trim().replace(/\s+By Investing\.com$/i, '');
  const cut = Math.max(t.lastIndexOf(' - '), t.lastIndexOf(' | '));
  if (cut > 20) {
    const tail = t.slice(cut + 3).toLowerCase();
    const name = source.toLowerCase().replace(/^the /, '');
    const isSite = t[cut + 1] === '|' || tail.replace(/^the /, '').startsWith(name.slice(0, 8)) || /\([a-z]+:\s?[a-z.]+\)?$/.test(tail);
    if (isSite && tail.length <= 60) t = t.slice(0, cut).trim();
  }
  return t;
}

function sourceName(a: NewsArticle): string {
  const name = (a.source?.name ?? '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  return name || (a.source?.domain ?? '').replace(/^www\./, '');
}

function pickNews(articles: NewsArticle[], words: RegExp, now: number, days: number): NewsItem[] {
  const seen = new Set<string>();
  const items: NewsItem[] = [];
  const long = days > 2;
  const perDay = new Map<number, number>();
  // Two days: newest first. Longer: keep the source's own order (best match first) while choosing, so each day keeps its main stories.
  const sorted = articles
    .map((a) => ({ a, time: a.published_at ? Date.parse(a.published_at) : NaN }))
    .filter((x) => Number.isFinite(x.time) && x.time <= now + 60_000 && x.time >= now - days * DAY_MS);
  if (!long) sorted.sort((x, y) => y.time - x.time);
  for (const { a, time } of sorted) {
    if (!a.id || !a.url || !a.title || !/^https?:\/\//.test(a.url)) continue;
    if (a.type && a.type !== 'editorial') continue; // no press releases
    const source = sourceName(a);
    const title = cleanTitle(a.title, source);
    if (!source || !title || !words.test(title)) continue;
    const keys = [`u:${a.url.replace(/[?#].*$/, '').replace(/\/$/, '')}`, `t:${title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`];
    if (a.story_id) keys.push(`s:${a.story_id}`);
    if (keys.some((k) => seen.has(k))) continue;
    for (const k of keys) seen.add(k);
    if (long) {
      const day = Math.floor(time / DAY_MS);
      const n = perDay.get(day) ?? 0;
      if (n >= NEWS_PER_DAY) continue;
      perDay.set(day, n + 1);
    }
    items.push({ id: a.id.slice(0, 16), time, title, source, url: a.url });
  }
  return long ? items.sort((x, y) => y.time - x.time).slice(0, days * NEWS_PER_DAY) : items.slice(0, NEWS_MAX);
}

async function news(url: URL, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
  const symbol = url.searchParams.get('symbol') ?? 'BTC/USD';
  const topic = NEWS_TOPICS[symbol];
  if (!topic) return json({ error: `Unknown symbol. Use one of: ${SYMBOLS.join(', ')}` }, 400);
  const days = Number(url.searchParams.get('days') ?? 2);
  if (!NEWS_DAYS.includes(days)) return json({ error: `"days" must be one of: ${NEWS_DAYS.join(', ')}` }, 400);
  const window = days * DAY_MS;

  // Two copies in the shared cache: a fresh one (3 minutes) that answers most requests,
  // and a "last good" one (a day) to fall back on when the news source does not answer.
  const cache = (caches as unknown as { default: Cache }).default;
  const freshKey = new Request(`https://cache.local/news?v=3&s=${symbol}&d=${days}`);
  const lastGoodKey = new Request(`https://cache.local/news-last-good?v=3&s=${symbol}&d=${days}`);
  const hit = await cache.match(freshKey);
  if (hit) return hit;

  const now = Date.now();
  try {
    const slice = NEWS_SLICE_DAYS[days]! * DAY_MS;
    const ask = async (from: number, to: number | null): Promise<NewsArticle[]> => {
      const r = await fetch('https://api.context.dev/v1/news/search', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.CONTEXT_DEV_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          searchBy: { type: 'natural_language', query: topic.query },
          filterBy: { articleLanguage: ['en'], date: to === null ? { from } : { from, to } },
          limit: 100,
        }),
      });
      if (!r.ok) throw new Error(String(r.status));
      const got = (await r.json()) as { data?: NewsArticle[] };
      if (!Array.isArray(got.data)) throw new Error('shape');
      return got.data;
    };
    const asks: Promise<NewsArticle[]>[] = [];
    for (let to = now; to > now - window; to -= slice) asks.push(ask(Math.max(now - window, to - slice), to === now ? null : to));
    const data = { data: (await Promise.all(asks)).flat() };
    const body = { symbol, items: pickNews(data.data, topic.words, now, days), fetchedAt: now };
    const res = json(body, 200, { 'Cache-Control': `public, max-age=${days > 2 ? NEWS_FRESH_S * 5 : NEWS_FRESH_S}` });
    ctx.waitUntil(cache.put(freshKey, res.clone()));
    ctx.waitUntil(cache.put(lastGoodKey, json(body, 200, { 'Cache-Control': 'public, max-age=86400' })));
    return res;
  } catch {
    const old = await cache.match(lastGoodKey);
    if (old) {
      const b = (await old.json()) as { items: NewsItem[]; fetchedAt: number };
      const res = json({ symbol, items: b.items.filter((i) => i.time >= now - window), fetchedAt: b.fetchedAt, stale: true },
        200, { 'Cache-Control': 'public, max-age=30' });
      ctx.waitUntil(cache.put(freshKey, res.clone())); // do not hammer a source that is down
      return res;
    }
    return json({ symbol, items: [], error: 'The news source did not answer' });
  }
}

export default {
  async fetch(req: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const ask = async (path: string) => (await (path.startsWith('/news') ? news : history)(new URL(path, url), env, ctx)).json();
    const chart = (q: URL) => agent(q, {
      always: (symbol) => CATALOGUE.find((m) => m.symbol === symbol)?.always ?? true,
      candles: (symbol, count, interval = '1min') => ask(`/history?symbol=${encodeURIComponent(symbol)}&count=${count}&interval=${interval}`) as Promise<{ candles?: never[]; error?: string }>,
      headlines: async (symbol) => ((await ask(`/news?symbol=${encodeURIComponent(symbol)}`)) as { items?: never[] }).items ?? [],
    });
    if (url.pathname === '/mcp') {
      if (req.method !== 'POST') return json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'This is an MCP server. POST JSON-RPC messages here.' } }, 405, { Allow: 'POST, OPTIONS' });
      let body: unknown;
      try { body = await req.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
      const r = await mcp(body, {
        chart: (params) => { const q = new URL('/agent', url); for (const k in params) q.searchParams.set(k, params[k]!); return chart(q); },
        symbols: () => CATALOGUE,
        headlines: (symbol) => ask(`/news?symbol=${encodeURIComponent(symbol)}`),
      });
      return r.body === undefined ? new Response(null, { status: 202, headers: CORS }) : json(r.body, r.status);
    }
    if (req.method !== 'GET') return json({ error: 'Only GET is supported' }, 405);
    if (url.pathname === '/history') return history(url, env, ctx);
    if (url.pathname === '/news') return news(url, env, ctx);
    if (url.pathname === '/agent') {
      const r = await chart(url);
      if (url.searchParams.get('format') === 'text' && r.text) return new Response(r.text + '\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CORS } });
      return json(r.body, r.status, { 'Cache-Control': 'public, max-age=3' });
    }
    if (url.pathname === '/live' || url.pathname === '/health') {
      return env.RELAY.get(env.RELAY.idFromName('main')).fetch(req);
    }
    if (url.pathname === '/symbols') return json({ symbols: CATALOGUE }, 200, { 'Cache-Control': 'public, max-age=300' });
    if (url.pathname === '/') {
      return json({ name: 'eleven-eleven-feed', symbols: CATALOGUE, routes: ['/symbols', '/history', '/live', '/health', '/news', '/agent', '/mcp'] });
    }
    return json({ error: 'Not found' }, 404);
  },
};

type Upstream = 'idle' | 'connecting' | 'live' | 'reconnecting';

/** One instance for everyone: it holds the single connection to Twelve Data. */
export class Relay {
  private env: Env;
  private clients = new Map<WebSocket, Set<string>>();
  private up: WebSocket | null = null;
  private state: Upstream = 'idle';
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  private lastUpstreamAt = 0;
  private last = new Map<string, { time: number; price: number }>();
  private relayed = 0;
  /** What the current upstream connection has been asked to send: only symbols some browser is watching. */
  private upSubs = new Set<string>();
  private upOpen = false;

  constructor(_state: unknown, env: Env) { this.env = env; }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/health') {
      return json({
        upstream: this.state, browsers: this.clients.size, pricesRelayed: this.relayed, watching: [...this.upSubs],
        msSinceLastUpstreamMessage: this.lastUpstreamAt ? Date.now() - this.lastUpstreamAt : null,
        last: Object.fromEntries(this.last),
      });
    }
    if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'Connect with a WebSocket' }, 426);
    const pair = new (globalThis as unknown as { WebSocketPair: new () => Record<number, WebSocket> }).WebSocketPair();
    const client = pair[0], server = pair[1];
    (server as unknown as { accept(): void }).accept();
    this.clients.set(server, new Set());
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    server.addEventListener('message', (m) => this.onClientMessage(server, m.data));
    const gone = () => this.dropClient(server);
    server.addEventListener('close', gone);
    server.addEventListener('error', gone);
    this.sendTo(server, { type: 'status', upstream: this.state });
    this.ensureUpstream();
    return new Response(null, { status: 101, webSocket: client } as ResponseInit);
  }

  private onClientMessage(ws: WebSocket, raw: unknown): void {
    let msg: { action?: string; symbol?: string };
    try { msg = JSON.parse(String(raw)); } catch { return; }
    const subs = this.clients.get(ws);
    if (!subs) return;
    if (msg.action === 'ping') { this.sendTo(ws, { type: 'pong' }); return; }
    if (!msg.symbol || !SYMBOLS.includes(msg.symbol)) {
      if (msg.action === 'subscribe') this.sendTo(ws, { type: 'error', message: `Unknown symbol. Use one of: ${SYMBOLS.join(', ')}` });
      return;
    }
    if (msg.action === 'subscribe') {
      subs.add(msg.symbol);
      this.syncUpstream();
      this.sendTo(ws, { type: 'subscribed', symbol: msg.symbol, upstream: this.state });
    } else if (msg.action === 'unsubscribe') {
      subs.delete(msg.symbol);
      this.syncUpstream();
    }
  }

  /** Ask Twelve Data for exactly the symbols somebody is watching: no more, no fewer. */
  private syncUpstream(): void {
    const ws = this.up;
    if (!ws || !this.upOpen) return;
    const wanted = new Set<string>();
    for (const subs of this.clients.values()) for (const s of subs) wanted.add(s);
    const add = [...wanted].filter((s) => !this.upSubs.has(s));
    const remove = [...this.upSubs].filter((s) => !wanted.has(s));
    try {
      if (add.length) ws.send(JSON.stringify({ action: 'subscribe', params: { symbols: add.join(',') } }));
      if (remove.length) ws.send(JSON.stringify({ action: 'unsubscribe', params: { symbols: remove.join(',') } }));
    } catch { return; /* close handler takes over; the next connection starts from nothing */ }
    this.upSubs = wanted;
  }

  private dropClient(ws: WebSocket): void {
    if (!this.clients.delete(ws)) return;
    try { ws.close(); } catch { /* already closed */ }
    this.syncUpstream();
    // Nobody watching: let go of the upstream connection after a minute.
    if (this.clients.size === 0 && !this.idle) {
      this.idle = setTimeout(() => { this.idle = null; if (this.clients.size === 0) this.closeUpstream('idle'); }, 60_000);
    }
  }

  private sendTo(ws: WebSocket, body: unknown): void {
    try { ws.send(JSON.stringify(body)); } catch { this.dropClient(ws); }
  }

  private setState(s: Upstream): void {
    if (s === this.state) return;
    this.state = s;
    for (const ws of this.clients.keys()) this.sendTo(ws, { type: 'status', upstream: s });
  }

  private ensureUpstream(): void {
    if (this.up || this.retry) return;
    this.setState(this.attempts === 0 && this.state === 'idle' ? 'connecting' : 'reconnecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(`wss://ws.twelvedata.com/v1/quotes/price?apikey=${this.env.TWELVE_DATA_API_KEY}`);
    } catch {
      this.scheduleRetry();
      return;
    }
    this.up = ws;
    ws.addEventListener('open', () => {
      this.upOpen = true;
      this.upSubs = new Set();
      this.syncUpstream();
      this.lastUpstreamAt = Date.now();
      this.heartbeat = setInterval(() => {
        // Twelve Data answers every heartbeat, so 30 quiet seconds means the line is dead.
        if (Date.now() - this.lastUpstreamAt > 30_000) { this.closeUpstream('reconnecting'); this.scheduleRetry(); return; }
        try { ws.send(JSON.stringify({ action: 'heartbeat' })); } catch { /* close handler takes over */ }
      }, 10_000);
    });
    ws.addEventListener('message', (m) => {
      if (this.up !== ws) return;
      this.lastUpstreamAt = Date.now();
      let d: { event?: string; symbol?: string; timestamp?: number; price?: number; status?: string };
      try { d = JSON.parse(String(m.data)); } catch { return; }
      // A closed market sends no prices, so any healthy answer (subscribed, heartbeat) counts as connected.
      if ((d.event === 'subscribe-status' || d.event === 'heartbeat') && d.status !== 'error') { this.attempts = 0; this.setState('live'); return; }
      if (d.event !== 'price' || !d.symbol || typeof d.price !== 'number' || typeof d.timestamp !== 'number') return;
      this.attempts = 0;
      this.setState('live');
      const tick = { type: 'tick', symbol: d.symbol, time: d.timestamp * 1000, price: d.price };
      this.last.set(d.symbol, { time: tick.time, price: tick.price });
      this.relayed++;
      const out = JSON.stringify(tick);
      for (const [c, subs] of this.clients) {
        if (!subs.has(d.symbol)) continue;
        try { c.send(out); } catch { this.dropClient(c); }
      }
    });
    const lost = () => {
      if (this.up !== ws) return;
      this.closeUpstream('reconnecting');
      this.scheduleRetry();
    };
    ws.addEventListener('close', lost);
    ws.addEventListener('error', lost);
  }

  private closeUpstream(next: Upstream): void {
    if (this.heartbeat) { clearInterval(this.heartbeat); this.heartbeat = null; }
    const ws = this.up;
    this.up = null;
    this.upOpen = false;
    this.upSubs = new Set();
    if (ws) { try { ws.close(); } catch { /* already closed */ } }
    this.setState(next);
  }

  private scheduleRetry(): void {
    if (this.retry || this.clients.size === 0) { if (this.clients.size === 0) this.setState('idle'); return; }
    const wait = Math.min(15_000, 1000 * 2 ** this.attempts++);
    this.retry = setTimeout(() => { this.retry = null; if (this.clients.size > 0) this.ensureUpstream(); else this.setState('idle'); }, wait);
  }
}
