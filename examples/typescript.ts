// TypeScript integration example. Uses only the public interface.
import { createChart } from '../src/index.ts';
import type { Candle, Chart, ChartType, Timeframe, UpdateEvent, UpdateResult } from '../src/index.ts';

const MINUTE = 60_000;

/** A small repeatable random number maker, so the sample series is the same on every load. */
function seededRandom(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = seededRandom(1111);

/** Made-up one-minute candles ending just before the current minute. */
function sampleCandles(count: number): Candle[] {
  const thisMinute = Math.floor(Date.now() / MINUTE) * MINUTE;
  const candles: Candle[] = [];
  let price = 97_000;
  for (let i = count; i >= 1; i--) {
    const open = price;
    const close = open + (random() - 0.5) * 120;
    candles.push({
      time: thisMinute - i * MINUTE,
      open,
      high: Math.max(open, close) + random() * 40,
      low: Math.min(open, close) - random() * 40,
      close,
      volume: 1 + random() * 5,
    });
    price = close;
  }
  return candles;
}

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing element #${id}`);
  return found as T;
}

const chart: Chart = createChart(el('chart'), { type: 'candles', timeframe: '1m' });

let gaps = 0;
const unsubscribe = [
  chart.on('status', ({ status }) => { el('status').textContent = status; }),
  chart.on('gap', () => { el('gaps').textContent = String(++gaps); }),
];

let sent = 0;
function push(event: UpdateEvent): void {
  const result: UpdateResult = chart.update(event);
  el('sent').textContent = String(++sent);
  el('outcome').textContent = result.outcome;
}

// --- Real prices: the project's relay hands out history and a live stream, no key needed. ---
const RELAY = 'https://eleven-eleven-feed.mohamedkamil2000.workers.dev';
const SYMBOL = 'BTC/USD';
let socket: WebSocket | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let stopped = false;

async function fetchHistory(count: number): Promise<Candle[]> {
  const reply = await fetch(`${RELAY}/history?symbol=${encodeURIComponent(SYMBOL)}&count=${count}`, {
    signal: AbortSignal.timeout(5000),
  });
  if (!reply.ok) throw new Error(`relay said ${reply.status}`);
  const body = (await reply.json()) as { candles?: Candle[] };
  if (!body.candles?.length) throw new Error('relay sent no candles');
  return body.candles;
}

// The price source publishes each minute a little after it ends, so history is a minute or two
// behind the live prices. On the first live price, and after any drop (ours or the relay's),
// fetch the latest minutes and let the chart repair itself; once more 70 seconds later to
// pick up the minute that was not published yet.
let behind = true;
let again: ReturnType<typeof setTimeout> | undefined;
function fill(): void {
  fetchHistory(120)
    .then((recent) => { if (!stopped) chart.update({ type: 'reconcile', candles: recent }); })
    .catch(() => {});
}
function repair(): void {
  behind = false;
  fill();
  clearTimeout(again);
  again = setTimeout(fill, 70_000);
}

function connectLive(reconnecting: boolean): void {
  if (stopped) return;
  const ws = new WebSocket(RELAY.replace(/^http/, 'ws') + '/live');
  socket = ws;
  ws.onopen = () => {
    ws.send(JSON.stringify({ action: 'subscribe', symbol: SYMBOL }));
    if (reconnecting) behind = true;
  };
  ws.onmessage = (message) => {
    let data: { type?: string; symbol?: string; time?: number; price?: number; upstream?: string };
    try { data = JSON.parse(String(message.data)); } catch { return; }
    if (data.type === 'status' && data.upstream === 'reconnecting') {
      // The relay lost its own price source: the page connection is fine, but prices have stopped.
      behind = true;
      chart.update({ type: 'status', status: 'reconnecting' });
      return;
    }
    if (data.type !== 'tick' || data.symbol !== SYMBOL) return;
    if (typeof data.time !== 'number' || typeof data.price !== 'number') return;
    if (behind) repair();
    chart.update({ type: 'status', status: 'live' });
    push({ type: 'tick', time: data.time, price: data.price });
  };
  ws.onclose = () => {
    if (stopped) return;
    chart.update({ type: 'status', status: 'reconnecting' });
    retry = setTimeout(() => connectLive(true), 3000);
  };
}

chart.update({ type: 'status', status: 'connecting' });
fetchHistory(600).then((candles) => {
  if (stopped) return;
  el('source').textContent = `Real prices: ${SYMBOL} through the relay`;
  chart.setHistory(candles);
  connectLive(false);
}).catch(() => {
  if (stopped) return;
  // Relay not reachable: fall back to the made-up series and one made-up price a second.
  el('source').textContent = 'Sample data: a made-up random walk, not real prices (the relay could not be reached)';
  const candles = sampleCandles(600);
  let price = candles[candles.length - 1]!.close;
  chart.setHistory(candles);
  chart.update({ type: 'status', status: 'live' });
  timer = setInterval(() => {
    price += (random() - 0.5) * 30;
    push({ type: 'tick', time: Date.now(), price });
  }, 1000);
});

el<HTMLSelectElement>('timeframe').addEventListener('change', (e) => {
  chart.setTimeframe((e.target as HTMLSelectElement).value as Timeframe);
});

let type: ChartType = 'candles';
el<HTMLButtonElement>('type').addEventListener('click', (e) => {
  type = type === 'candles' ? 'line' : 'candles';
  chart.setOptions({ type });
  (e.target as HTMLButtonElement).textContent = type === 'candles' ? 'Switch to line' : 'Switch to candles';
});

window.addEventListener('pagehide', (e) => {
  if (e.persisted) return; // kept for the Back button: leave the chart running
  stopped = true;
  clearTimeout(retry);
  clearTimeout(again);
  clearInterval(timer);
  socket?.close();
  for (const off of unsubscribe) off();
  chart.destroy();
});
