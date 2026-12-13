// The chart for software and AI agents: GET /agent returns what a person would read off the chart, as JSON.
//
//   GET /agent?symbol=BTC/USD&timeframe=1m&candles=120&since=<ms>&format=json|text
//
// It runs the chart's own core (src/core) on the server: the same candle store, the same timeframe
// roll-up, the same indicator maths and the same sentence the page gives screen readers. Nothing here
// is a second implementation, so the page and the agent can never disagree.
import { createStore, setAll } from '../../src/core/store.ts';
import { aggregate } from '../../src/core/timeframe.ts';
import { read } from '../../src/core/read.ts';
import { since } from '../../src/core/since.ts';
import { formatDuration } from '../../src/core/scale.ts';
import { TIMEFRAME_MS } from '../../src/core/types.ts';
import type { Candle, Timeframe } from '../../src/core/types.ts';

const MIN = 60_000;
/** Extra candles before the span, so the averages and RSI have settled by the time the span starts. */
const RUN_UP = 400;
const MAX_FETCH = 5000;

export interface AgentSources {
  /** Candles of the given length (default one minute), oldest first. `error` when the price source refused. */
  candles(symbol: string, count: number, interval?: '1min' | '1h' | '1day'): Promise<{ candles?: Candle[]; error?: string }>;
  /** True for a market that trades all week. Others have weekends, which daily candles skip without it being a gap. */
  always?(symbol: string): boolean;
  headlines(symbol: string): Promise<{ time: number; title: string; source: string; url: string }[]>;
}

export async function agent(url: URL, src: AgentSources): Promise<{ status: number; body: unknown; text?: string }> {
  const symbol = url.searchParams.get('symbol') ?? 'BTC/USD';
  const timeframe = (url.searchParams.get('timeframe') ?? '1m') as Timeframe;
  const tf = TIMEFRAME_MS[timeframe];
  if (!tf) return { status: 400, body: { error: `Unknown timeframe. Use one of: ${Object.keys(TIMEFRAME_MS).join(', ')}` } };
  // Long candles are built from the source's own hourly or daily candles, so they can reach back months or years.
  const base = tf >= 86_400_000 ? 86_400_000 : tf >= 3_600_000 ? 3_600_000 : MIN;
  const interval = base === MIN ? '1min' : base === 3_600_000 ? '1h' : '1day';
  const per = tf / base;
  const most = Math.max(2, Math.floor(MAX_FETCH / per));
  const want = Math.max(2, Math.min(most, Math.floor(Number(url.searchParams.get('candles')) || 120)));
  const sinceRaw = url.searchParams.get('since');
  const anchor = sinceRaw ? Math.floor(Number(sinceRaw)) : NaN;
  if (sinceRaw && !(anchor > 0)) return { status: 400, body: { error: '"since" must be a time in milliseconds' } };

  const [got, headlines] = await Promise.all([
    src.candles(symbol, Math.min(MAX_FETCH, (want + RUN_UP) * per), interval),
    src.headlines(symbol).catch(() => []),
  ]);
  if (got.error || !got.candles) return { status: got.error?.startsWith('Unknown symbol') ? 400 : 502, body: { error: got.error ?? 'The price source did not answer' } };
  if (!got.candles.length) return { status: 200, body: { symbol, timeframe, summary: 'No prices for this symbol yet.', reading: null, headlines } };

  const store = createStore(MAX_FETCH);
  setAll(store, got.candles, base);
  const cols = aggregate(store, tf);
  const first = Math.max(0, cols.length - want);
  const view = { from: cols.time[first]!, to: cols.time[cols.length - 1]! + tf };
  const si = sinceRaw ? since(store, base, anchor) : null;
  // 'connecting' keeps the page's "feed is live" wording out: a server reading history cannot claim that.
  const quiet = base === 86_400_000 && !(src.always?.(symbol) ?? true) ? 4 * 86_400_000 : 0;
  const reading = read(cols, tf, view, 0, 'connecting', si, quiet);
  if (!reading) return { status: 200, body: { symbol, timeframe, summary: 'No prices for this symbol yet.', reading: null, headlines } };

  const now = Date.now();
  const newest = store.time[store.length - 1]!;
  const ageMs = Math.max(0, now - newest);
  // A price is "fresh" when its candle started under one candle and two minutes ago. Otherwise say how old it is.
  const fresh = ageMs < base + 2 * MIN;
  const { feed: _feed, summary: sentence, ...facts } = reading;
  const inSpan = headlines.filter((h) => h.time >= view.from).slice(0, 10);
  const summary = [
    `${symbol}.`,
    sentence.replace(/^Price chart, /, '').replace(/^./, (c) => c.toUpperCase()),
    `Trend across this span: ${facts.trend}.`,
    facts.indicators.rsi14 !== null ? `RSI(14) is ${facts.indicators.rsi14.toFixed(1)}.` : '',
    fresh ? 'Prices are current.' : `Newest price is ${formatDuration(ageMs)} old: the market is closed or the feed is behind.`,
    inSpan.length ? `${inSpan.length} ${inSpan.length === 1 ? 'headline' : 'headlines'} since this span began; newest: "${inSpan[0]!.title}" (${inSpan[0]!.source}).` : '',
  ].filter(Boolean).join(' ');

  const body = {
    symbol, timeframe, asOf: now,
    newestPriceAt: newest, ageMs, fresh,
    summary,
    reading: facts,
    headlines: inSpan,
    notes: {
      times: 'All times are milliseconds since 1970-01-01 UTC. The summary sentence uses UTC.',
      gaps: 'Gaps are stretches with no data from the source. They are reported, never filled in.',
      indicators: 'Indicator values are at the newest candle; null means too few candles.',
      source: 'Prices: Twelve Data. Headlines: Context.dev News Search, publisher timestamps.',
    },
  };
  return { status: 200, body, text: summary };
}
