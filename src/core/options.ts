import type { ChartColors, ChartOptions } from './types.ts';

export const THEMES: Record<'dark' | 'light', ChartColors> = {
  dark: {
    background: '#07080a',
    grid: '#12151a',
    text: '#7d8794',
    axis: '#1b2027',
    up: '#f5b83d',
    down: '#566070',
    line: '#f5b83d',
    areaFill: 'rgba(245,184,61,0.22)',
    areaFade: 'rgba(245,184,61,0)',
    crosshair: '#5b6573',
    lastPrice: '#f5b83d',
    gap: '#c79a3a',
    gapFill: 'rgba(245,184,61,0.07)',
    accent: '#f5b83d',
    onAccent: '#0b0d10',
    labelBg: '#2a313b',
    labelText: '#e8ebef',
    sinceFill: 'rgba(245,184,61,0.05)',
    panel: 'rgba(18,22,28,0.94)',
    panelText: '#e8ebef',
    positive: '#3ccf9a',
    negative: '#f0616d',
    marker: '#e8ebef',
  },
  light: {
    background: '#fbfaf7',
    grid: '#efede8',
    text: '#6b7280',
    axis: '#dedbd3',
    up: '#d98e04',
    down: '#9aa3af',
    line: '#c47f00',
    areaFill: 'rgba(217,142,4,0.20)',
    areaFade: 'rgba(217,142,4,0)',
    crosshair: '#9aa3af',
    lastPrice: '#c47f00',
    gap: '#9a6b00',
    gapFill: 'rgba(196,127,0,0.08)',
    accent: '#d98e04',
    onAccent: '#ffffff',
    labelBg: '#1f2530',
    labelText: '#ffffff',
    sinceFill: 'rgba(196,127,0,0.06)',
    panel: 'rgba(255,255,255,0.96)',
    panelText: '#1f2530',
    positive: '#0e9f6e',
    negative: '#d93a4a',
    marker: '#1f2530',
  },
};

export const DEFAULT_OPTIONS: ChartOptions = {
  type: 'candles',
  timeframe: '1m',
  baseIntervalMs: 60_000,
  maxCandles: 20_000,
  fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  fontSize: 12,
  theme: 'dark',
  colors: THEMES.dark,
  volume: true,
  highLow: true,
  topInset: 0,
  motion: true,
  indicators: [],
  historyGapNote: 'missing in history',
  quietGapMs: 0,
};

/** Copy `patch` over `base` without changing either. Choosing a theme swaps the whole colour set first. */
export function mergeOptions(base: ChartOptions, patch: unknown): ChartOptions {
  const p = (patch ?? {}) as Partial<ChartOptions>;
  const theme = p.theme === 'light' || p.theme === 'dark' ? p.theme : base.theme;
  const colors = p.theme && theme !== base.theme ? THEMES[theme] : base.colors;
  const indicators = Array.isArray(p.indicators) ? p.indicators.filter((i) => i && ['sma', 'ema', 'bollinger', 'rsi'].includes(i.kind)) : base.indicators;
  return { ...base, ...p, theme, indicators, colors: { ...colors, ...(p.colors ?? {}) } };
}
