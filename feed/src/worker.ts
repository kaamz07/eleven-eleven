// Price relay for the Eleven Eleven demo.
// Keeps the Twelve Data key on the server, holds ONE upstream connection,
// and passes raw prices to every browser that is watching.
//
//   GET /history?symbol=BTC/USD&before=<ms>&count=<n>   one-minute candles, oldest first
//   GET /live   (WebSocket)  send {"action":"subscribe","symbol":"BTC/USD"}
//   GET /health              what the relay is doing right now

interface Env {
  TWELVE_DATA_API_KEY: string;
  RELAY: { idFromName(name: string): unknown; get(id: unknown): { fetch(req: Request): Promise<Response> } };
}

const SYMBOLS = ['BTC/USD', 'ETH/USD'];
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', ...CORS, ...extra },
  });
}

/** "2026-12-13 09:02:00" (UTC) -> ms */
function parseUtc(s: string): number {
  return Date.parse(s.replace(' ', 'T') + 'Z');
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

  // Short shared cache: many browsers asking for the same thing cost one upstream call.
  const cache = (caches as unknown as { default: Cache }).default;
  const cacheKey = new Request(`https://cache.local/history?s=${symbol}&c=${count}&b=${beforeRaw ? before : ''}`);
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  const q = new URLSearchParams({
    symbol, interval: '1min', outputsize: String(count), timezone: 'UTC', apikey: env.TWELVE_DATA_API_KEY,
  });
  // end_date includes the candle starting at that minute, so ask up to the last minute that starts before `before`.
  if (beforeRaw) q.set('end_date', formatUtc(Math.floor((before - 1) / 60_000) * 60_000));
  let data: { status?: string; code?: number; message?: string; values?: Record<string, string>[] };
  try {
    const r = await fetch(`https://api.twelvedata.com/time_series?${q}`);
    data = await r.json();
  } catch {
    return json({ error: 'The price source did not answer' }, 502);
  }
  if (data.status !== 'ok' || !Array.isArray(data.values)) {
    // "No data" for a span is an empty answer, not a failure.
    if (data.code === 400 && /no data/i.test(data.message ?? '')) return json({ symbol, candles: [] });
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
  const res = json({ symbol, candles }, 200, { 'Cache-Control': `public, max-age=${beforeRaw ? 300 : 3}` });
  ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}

export default {
  async fetch(req: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (req.method !== 'GET') return json({ error: 'Only GET is supported' }, 405);
    if (url.pathname === '/history') return history(url, env, ctx);
    if (url.pathname === '/live' || url.pathname === '/health') {
      return env.RELAY.get(env.RELAY.idFromName('main')).fetch(req);
    }
    if (url.pathname === '/') {
      return json({ name: 'eleven-eleven-feed', symbols: SYMBOLS, routes: ['/history', '/live', '/health'] });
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

  constructor(_state: unknown, env: Env) { this.env = env; }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/health') {
      return json({
        upstream: this.state, browsers: this.clients.size, pricesRelayed: this.relayed,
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
      this.sendTo(ws, { type: 'subscribed', symbol: msg.symbol, upstream: this.state });
    } else if (msg.action === 'unsubscribe') {
      subs.delete(msg.symbol);
    }
  }

  private dropClient(ws: WebSocket): void {
    if (!this.clients.delete(ws)) return;
    try { ws.close(); } catch { /* already closed */ }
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
      ws.send(JSON.stringify({ action: 'subscribe', params: { symbols: SYMBOLS.join(',') } }));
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
      if (d.event === 'subscribe-status' && d.status === 'ok') { this.attempts = 0; this.setState('live'); return; }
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
    if (ws) { try { ws.close(); } catch { /* already closed */ } }
    this.setState(next);
  }

  private scheduleRetry(): void {
    if (this.retry || this.clients.size === 0) { if (this.clients.size === 0) this.setState('idle'); return; }
    const wait = Math.min(15_000, 1000 * 2 ** this.attempts++);
    this.retry = setTimeout(() => { this.retry = null; if (this.clients.size > 0) this.ensureUpstream(); else this.setState('idle'); }, wait);
  }
}
