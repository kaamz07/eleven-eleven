// The demo's price feed. Talks only to the relay in `feed/`; the chart library never sees the network.
import type { Candle, FeedStatus, TickEvent } from '../src/index.ts';

export interface Feed {
  /** One-minute candles, oldest first. `before` (ms) asks for candles strictly older than that time. */
  history(symbol: string, opts?: { before?: number; count?: number; interval?: '1min' | '1h' | '1day' }): Promise<Candle[]>;
  /** Live raw prices for one symbol. Returns a function that stops them. */
  subscribe(symbol: string, onTick: (e: TickEvent) => void): () => void;
  /** Called with the current status straight away, then on every change. */
  onStatus(handler: (s: FeedStatus) => void): () => void;
  /** For the torture panel: close the connection now and reconnect after `ms`. */
  simulateDrop(ms: number): void;
  close(): void;
}

/** No price for this long while connected means the feed is behind. Crypto normally ticks about once a second. */
const QUIET_MS = 15_000;
const MAX_RETRY_MS = 10_000;

export function createFeed({ relayUrl }: { relayUrl: string }): Feed {
  const base = relayUrl.replace(/\/+$/, '');
  const wsUrl = base.replace(/^http/, 'ws') + '/live';
  const listeners = new Map<string, Set<(e: TickEvent) => void>>();
  const statusHandlers = new Set<(s: FeedStatus) => void>();
  let ws: WebSocket | null = null;
  let status: FeedStatus = 'connecting';
  let closed = false;
  let everConnected = false;
  let attempts = 0;
  let upstreamLive = false;
  let lastTickAt = 0;
  let lastHeardAt = 0; // anything at all from the relay, prices or its answers to our pings
  let pingAt = 0;
  let holdUntil = 0; // simulateDrop: do not reconnect before this time
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let quietTimer: ReturnType<typeof setInterval> | undefined;

  function setStatus(s: FeedStatus): void {
    if (s === status) return;
    status = s;
    for (const h of [...statusHandlers]) h(s);
  }

  function send(body: unknown): void {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(body));
  }

  function connect(): void {
    if (closed || ws || listeners.size === 0) return;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    setStatus(everConnected ? 'reconnecting' : 'connecting');
    let sock: WebSocket;
    try { sock = new WebSocket(wsUrl); } catch { scheduleRetry(); return; }
    ws = sock;
    sock.onopen = () => {
      if (ws !== sock) return;
      for (const symbol of listeners.keys()) send({ action: 'subscribe', symbol });
      lastTickAt = lastHeardAt = pingAt = Date.now(); // start the silence clock, so a connection that never answers is also replaced
    };
    sock.onmessage = (m) => {
      if (ws !== sock) return;
      let d: { type?: string; symbol?: string; time?: number; price?: number; upstream?: string };
      try { d = JSON.parse(String(m.data)); } catch { return; }
      lastHeardAt = Date.now();
      if (d.type === 'tick' && d.symbol && typeof d.time === 'number' && typeof d.price === 'number') {
        everConnected = true;
        attempts = 0;
        upstreamLive = true;
        lastTickAt = Date.now();
        setStatus('live');
        const set = listeners.get(d.symbol);
        if (set) {
          const e: TickEvent = { type: 'tick', time: d.time, price: d.price };
          for (const fn of [...set]) fn(e);
        }
      } else if (d.type === 'status' || d.type === 'subscribed') {
        // The relay tells us about its own connection to the price source.
        upstreamLive = d.upstream === 'live';
        if (!upstreamLive && d.upstream === 'reconnecting' && everConnected) setStatus('reconnecting');
        // Connected all the way to the price source. A closed market sends no prices, so do not wait for one.
        if (upstreamLive && status !== 'delayed') { everConnected = true; attempts = 0; setStatus('live'); }
      }
    };
    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null;
      if (closed) return;
      setStatus(navigator.onLine === false ? 'offline' : everConnected ? 'reconnecting' : 'connecting');
      scheduleRetry();
    };
    sock.onerror = () => { /* onclose follows and handles it */ };
  }

  function scheduleRetry(): void {
    if (closed || retryTimer !== undefined || listeners.size === 0) return;
    const backoff = Math.min(MAX_RETRY_MS, 500 * 2 ** attempts++);
    const wait = Math.max(backoff, holdUntil - Date.now());
    retryTimer = setTimeout(() => { retryTimer = undefined; connect(); }, wait);
  }

  function dropSocket(): void {
    const sock = ws;
    ws = null;
    if (sock) {
      sock.onopen = sock.onmessage = sock.onclose = sock.onerror = null;
      try { sock.close(); } catch { /* already closed */ }
    }
  }

  function startQuietCheck(): void {
    if (quietTimer !== undefined) return;
    quietTimer = setInterval(() => {
      if (!ws || ws.readyState !== WebSocket.OPEN || !lastTickAt) return;
      const now = Date.now();
      if (status === 'live' && now - lastTickAt > QUIET_MS) setStatus('delayed');
      // A quiet market is not a dead line: ask the relay to answer, and only a minute with no answer at all is treated as dead.
      if (now - pingAt > 20_000) { pingAt = now; send({ action: 'ping' }); }
      if (now - lastHeardAt > 60_000) { dropSocket(); lastTickAt = 0; setStatus('reconnecting'); scheduleRetry(); }
    }, 1000);
  }

  const onOnline = (): void => {
    if (closed || ws) return;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    attempts = 0;
    if (Date.now() >= holdUntil) connect(); else scheduleRetry();
  };
  const onOffline = (): void => { if (!closed && status !== 'offline') setStatus('offline'); };
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);

  return {
    async history(symbol, opts = {}) {
      const q = new URLSearchParams({ symbol, count: String(opts.count ?? 1000) });
      if (opts.before !== undefined) q.set('before', String(Math.floor(opts.before)));
      if (opts.interval && opts.interval !== '1min') q.set('interval', opts.interval);
      const r = await fetch(`${base}/history?${q}`);
      if (!r.ok) throw new Error(`History request failed (${r.status})`);
      const body = (await r.json()) as { candles?: Candle[] };
      return Array.isArray(body.candles) ? body.candles : [];
    },

    subscribe(symbol, onTick) {
      let set = listeners.get(symbol);
      if (!set) {
        set = new Set();
        listeners.set(symbol, set);
        send({ action: 'subscribe', symbol });
      }
      set.add(onTick);
      startQuietCheck();
      if (!ws && retryTimer === undefined) connect();
      return () => {
        const s = listeners.get(symbol);
        if (!s || !s.delete(onTick) || s.size > 0) return;
        listeners.delete(symbol);
        send({ action: 'unsubscribe', symbol });
      };
    },

    onStatus(handler) {
      statusHandlers.add(handler);
      handler(status);
      return () => { statusHandlers.delete(handler); };
    },

    simulateDrop(ms) {
      if (closed) return;
      holdUntil = Date.now() + ms;
      clearTimeout(retryTimer);
      retryTimer = undefined;
      dropSocket();
      everConnected = true;
      attempts = 0;
      setStatus('reconnecting');
      scheduleRetry();
    },

    close() {
      closed = true;
      clearTimeout(retryTimer);
      clearInterval(quietTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      dropSocket();
      listeners.clear();
      statusHandlers.clear();
      status = 'offline';
    },
  };
}
