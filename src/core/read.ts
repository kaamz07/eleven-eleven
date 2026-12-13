// The chart as data: the same facts a person reads off the picture, as one plain object.
// For software and AI agents. Pure, so it gives the same answer in a browser, on a server or in a test.
import type { ChartReading, FeedStatus, SinceInfo, ViewRange } from './types.ts';
import type { Columns } from './timeframe.ts';
import { visibleRange } from './timeframe.ts';
import { compute } from './indicators.ts';
import { describe } from './describe.ts';

const last = (v: Float64Array): number | null => {
  const x = v[v.length - 1];
  return x === undefined || x !== x ? null : x;
};

export function read(cols: Columns, tfMs: number, view: ViewRange, tzOffsetMs: number, status: FeedStatus, si: SinceInfo | null, quietGapMs = 0): ChartReading | null {
  const [a, b] = visibleRange(cols, tfMs, view.from, view.to);
  if (b <= a) return null;
  let hi = a, lo = a, sum = 0, volume = 0, missingMs = 0;
  const gaps: ChartReading['gaps'] = [];
  // How bumpy the ride was: the typical size of one candle's move, in percent.
  let sq = 0, moves = 0;
  for (let i = a; i < b; i++) {
    if (cols.high[i]! > cols.high[hi]!) hi = i;
    if (cols.low[i]! < cols.low[lo]!) lo = i;
    sum += cols.close[i]!;
    volume += cols.volume[i]!;
    if (i > a) {
      const hole = cols.time[i]! - cols.time[i - 1]! - tfMs;
      if (hole > quietGapMs) { gaps.push({ from: cols.time[i - 1]! + tfMs, to: cols.time[i]!, missingMs: hole }); missingMs += hole; }
      else if (hole > 0) { /* an expected break, such as a weekend: neither a gap nor a move */ }
      else if (cols.close[i - 1]!) { const r = (cols.close[i]! - cols.close[i - 1]!) / cols.close[i - 1]!; sq += r * r; moves++; }
    }
  }
  const open = cols.open[a]!, price = cols.close[b - 1]!;
  const change = price - open, range = cols.high[hi]! - cols.low[lo]!;
  const close = (i: number) => cols.close[i]!;
  const bb = compute({ kind: 'bollinger', period: 20 }, close, b - 1, b);
  return {
    candleMs: tfMs, from: cols.time[a]!, to: cols.time[b - 1]! + tfMs, candles: b - a,
    price, open, change, changePct: open ? (change / open) * 100 : 0,
    high: { price: cols.high[hi]!, time: cols.time[hi]! }, low: { price: cols.low[lo]!, time: cols.time[lo]! },
    average: sum / (b - a), volume,
    // "Sideways" when the move from first to last is small next to the ground covered in between.
    trend: range === 0 || Math.abs(change) < range * 0.25 ? 'sideways' : change > 0 ? 'up' : 'down',
    typicalMovePct: moves ? Math.sqrt(sq / moves) * 100 : 0,
    indicators: {
      sma20: last(compute({ kind: 'sma', period: 20 }, close, b - 1, b).values),
      ema50: last(compute({ kind: 'ema', period: 50 }, close, b - 1, b).values),
      rsi14: last(compute({ kind: 'rsi', period: 14 }, close, b - 1, b).values),
      bollinger20: last(bb.values) === null ? null : { upper: last(bb.upper!)!, middle: last(bb.values)!, lower: last(bb.lower!)! },
    },
    gaps, missingMs, feed: status, since: si,
    summary: describe(cols, tfMs, view, tzOffsetMs, status, si, quietGapMs),
  };
}
