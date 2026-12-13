// The chart in one plain sentence: for screen readers, for people, and for software reading the page.
import type { FeedStatus, SinceInfo, ViewRange } from './types.ts';
import type { Columns } from './timeframe.ts';
import { visibleRange } from './timeframe.ts';
import { decimalsForPrice, formatDateTime, formatDuration, formatPrice } from './scale.ts';

const pct = (v: number) => (v >= 0 ? 'up ' : 'down ') + Math.abs(v).toFixed(2) + '%';

export function describe(cols: Columns, tfMs: number, view: ViewRange, tzOffsetMs: number, status: FeedStatus, si: SinceInfo | null, quietGapMs = 0): string {
  const [a, b] = visibleRange(cols, tfMs, view.from, view.to);
  if (b <= a) return cols.length ? 'Price chart. No data in this part of the chart.' : 'Price chart. Waiting for data.';
  let high = -Infinity, low = Infinity, gaps = 0, missing = 0;
  for (let i = a; i < b; i++) {
    if (cols.high[i]! > high) high = cols.high[i]!;
    if (cols.low[i]! < low) low = cols.low[i]!;
    if (i > a && cols.time[i]! - cols.time[i - 1]! - tfMs > quietGapMs) { gaps++; missing += cols.time[i]! - cols.time[i - 1]! - tfMs; }
  }
  const first = cols.open[a]!, last = cols.close[b - 1]!;
  const d = Math.abs(last) >= 100 ? 2 : Math.max(4, decimalsForPrice(last));
  const day = tfMs < 86_400_000;
  const parts = [
    `Price chart, ${formatDuration(tfMs)} candles, ${formatDateTime(cols.time[a]!, tzOffsetMs, day)} to ${formatDateTime(cols.time[b - 1]!, tzOffsetMs, day)}.`,
    `Price ${formatPrice(last, d)}, ${pct(first ? ((last - first) / first) * 100 : 0)} across this view, between ${formatPrice(low, d)} and ${formatPrice(high, d)}.`,
  ];
  if (gaps) parts.push(`${gaps} ${gaps === 1 ? 'gap' : 'gaps'} with no data (${formatDuration(missing)} missing).`);
  if (si) parts.push(`Since ${formatDateTime(si.time, tzOffsetMs, true)}: ${pct(si.changePct)}.`);
  parts.push(status === 'live' ? 'Feed is live.' : status === 'delayed' ? 'Feed is delayed.' : status === 'connecting' ? '' : 'Feed is not connected.');
  return parts.filter(Boolean).join(' ');
}
