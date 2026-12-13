import type { ChartOptions } from './types.ts';

export const DEFAULT_OPTIONS: ChartOptions = {
  type: 'candles',
  timeframe: '1m',
  baseIntervalMs: 60_000,
  maxCandles: 20_000,
  fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  fontSize: 12,
  colors: {
    background: '#0b0d10',
    grid: '#171b21',
    text: '#8b95a3',
    axis: '#232932',
    up: '#2fbf8f',
    down: '#f0616d',
    line: '#f5b83d',
    areaFill: 'rgba(245,184,61,0.12)',
    crosshair: '#5b6573',
    lastPrice: '#f5b83d',
    gap: '#c79a3a',
    gapFill: 'rgba(245,184,61,0.07)',
    accent: '#f5b83d',
    onAccent: '#0b0d10',
    labelBg: '#2a313b',
    labelText: '#e8ebef',
    sinceFill: 'rgba(245,184,61,0.05)',
    panel: 'rgba(18,22,28,0.92)',
  },
};

/** Copy `patch` over `base` without changing either. One level deep is all the options need. */
export function mergeOptions(base: ChartOptions, patch: unknown): ChartOptions {
  const p = (patch ?? {}) as Partial<ChartOptions>;
  return { ...base, ...p, colors: { ...base.colors, ...(p.colors ?? {}) } };
}
