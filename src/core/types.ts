// Shared shapes. Pure data: nothing here knows about a browser.

/** One candle. `time` is the candle's START, in milliseconds since 1970 (UTC). */
export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | '1w';

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
  '1w': 604_800_000,
};

export type ChartType = 'candles' | 'line' | 'area';

/** One raw price from a live stream. */
export interface TickEvent {
  type: 'tick';
  /** When the price happened, in ms. */
  time: number;
  price: number;
  volume?: number;
  /** Optional unique id from the feed. When present, a repeated id is always a duplicate. */
  id?: string | number;
}

/** One finished or in-progress base-interval candle from a live stream. */
export interface CandleEvent {
  type: 'candle';
  candle: Candle;
}

/** Fresh server history for a span, sent after a reconnect. The server's record wins. */
export interface ReconcileEvent {
  type: 'reconcile';
  candles: Candle[];
}

export type FeedStatus = 'connecting' | 'live' | 'delayed' | 'reconnecting' | 'offline';

/** The page tells the chart what the feed is doing, so the chart can show it. */
export interface StatusEvent {
  type: 'status';
  status: FeedStatus;
}

export type UpdateEvent = TickEvent | CandleEvent | ReconcileEvent | StatusEvent;

export type UpdateOutcome =
  | 'applied' // a new newest price or candle was taken in
  | 'merged' // a late price only widened an older candle's high or low
  | 'ignored-duplicate' // seen before, nothing changed
  | 'dropped-too-old' // older than the kept window
  | 'gap-opened' // applied, and it revealed missing candles before it
  | 'reconciled' // server history replaced locally built candles
  | 'status' // a feed status change, no data touched
  | 'ignored-invalid'; // not a usable number

export interface Gap {
  /** Start time of the first missing candle (ms). */
  from: number;
  /** Start time of the candle after the last missing one (ms). */
  to: number;
  /** How many base candles are missing. */
  missing: number;
  reason: 'feed-gap' | 'history-gap' | 'disconnect';
}

export interface UpdateResult {
  outcome: UpdateOutcome;
  /** Start time of the candle that was touched, if any. */
  candleTime?: number;
  gap?: Gap;
  /** For 'reconciled': how many candles were replaced or added. */
  replaced?: number;
}

export interface ChartColors {
  background: string;
  grid: string;
  text: string;
  axis: string;
  up: string;
  down: string;
  line: string;
  areaFill: string;
  crosshair: string;
  lastPrice: string;
  /** Outline and text of a missing-data band, and its faint fill. */
  gap: string;
  gapFill: string;
  accent: string;
  /** Text drawn on top of the accent, up and down colours. */
  onAccent: string;
  /** Crosshair label box and its text. */
  labelBg: string;
  labelText: string;
  /** "Since here": tint over the measured span, and the panel behind its numbers. */
  sinceFill: string;
  panel: string;
  /** Text on the panel. */
  panelText: string;
  /** Rising and falling numbers (change readouts). Candles use `up` and `down`. */
  positive: string;
  negative: string;
  /** Bottom colour of the fade under an area chart (normally the fill colour at zero strength). */
  areaFade: string;
  /** Dots that mark a moment on the time axis (for example a headline). */
  marker: string;
}

/**
 * A line worked out from the prices. `sma` and `ema` are moving averages, `bollinger` is a moving
 * average with a band `width` standard deviations either side, `rsi` is drawn in its own strip.
 */
export type Indicator =
  | { kind: 'sma' | 'ema' | 'rsi'; period: number; color?: string }
  | { kind: 'bollinger'; period: number; width?: number; color?: string };

/** A moment worth pointing at, shown as a dot on the time axis. The page supplies them. */
export interface Marker {
  id: string | number;
  /** When it happened, ms. */
  time: number;
  /** Shown when the dot is pointed at. */
  label: string;
}

export interface ChartOptions {
  type: ChartType;
  timeframe: Timeframe;
  /** Length of one stored candle in ms. Default 60000 (one minute). */
  baseIntervalMs: number;
  /** Hard cap on stored base candles. Oldest are dropped first. Default 20000. */
  maxCandles: number;
  /** Built-in colour set. Setting it replaces all colours; `colors` then overrides single ones. */
  theme: 'dark' | 'light';
  colors: ChartColors;
  /** Faint volume bars along the bottom. Drawn only when the data has volume. Default true. */
  volume: boolean;
  /** Mark the highest and lowest price in view. Default true. */
  highLow: boolean;
  /** Pixels to keep clear at the top left, for a page's own heading over the chart. Default 0. */
  topInset: number;
  /** Short easing on live prices, scale changes and switches. Off also when the device asks for less motion. Default true. */
  motion: boolean;
  /** Indicators to draw. Default none. */
  indicators: Indicator[];
  /** Why a hole in the history is there, shown on its band. A market that shuts overnight can say "market closed". Default "missing in history". */
  historyGapNote: string;
  /**
   * Holes up to this long are expected and left blank instead of being marked as missing: a stock's
   * weekend on daily candles, for example. Default 0, which marks every hole.
   */
  quietGapMs: number;
  fontFamily: string;
  fontSize: number;
  /** Decimal places for prices. Default: worked out from the data. */
  priceDecimals?: number;
  /** The viewer's clock offset from UTC in minutes. Default: the device's own. */
  tzOffsetMinutes?: number;
}

/** What is on screen: a span of time. Prices auto-fit to the candles in that span. */
export interface ViewRange {
  /** Left edge, ms. */
  from: number;
  /** Right edge, ms. */
  to: number;
}

export interface CrosshairInfo {
  /** Null when the pointer is not over the chart. */
  candle: Candle | null;
  time: number | null;
  price: number | null;
  x: number;
  y: number;
  /** Each indicator's value at this candle. */
  indicators?: { label: string; value: number }[];
}

export interface ChartEvents {
  crosshair: CrosshairInfo;
  view: ViewRange & { timeframe: Timeframe; atLiveEdge: boolean };
  gap: Gap;
  status: { status: FeedStatus };
  /** "Since here" numbers changed, or null when the anchor was cleared. */
  since: SinceInfo | null;
  /** A marker dot was tapped. */
  marker: Marker;
}

/** Live numbers for a stats readout. Reading them costs nothing and causes no drawing. */
export interface ChartStats {
  /** Base candles held in memory, and the hard cap. */
  stored: number;
  cap: number;
  /** Candles drawn in the last frame. */
  drawn: number;
  /** Time the last frame took to build and draw, ms. */
  drawMs: number;
  /** Frames drawn since the chart was created. Does not move while nothing changes. */
  frames: number;
  /** How many events ended in each outcome. */
  outcomes: Record<string, number>;
  /** Candles dropped from the old end to respect the cap. */
  evicted: number;
}

/** "Since here": what happened from the open of a chosen candle until now. */
export interface SinceInfo {
  /** Start time of the first candle counted. */
  time: number;
  /** Price at the start (that candle's open) and now. */
  from: number;
  to: number;
  change: number;
  changePct: number;
  high: number;
  low: number;
  highTime: number;
  lowTime: number;
  /** Average of the closing prices. */
  average: number;
  /** Total volume. Zero when the feed has none. */
  volume: number;
  candles: number;
  durationMs: number;
  /** Stretches of missing data inside the span, and how long they add up to. */
  gaps: number;
  missingMs: number;
}

/**
 * The chart as data, for software and AI agents: what a person would read off the picture.
 * Times are ms since 1970 (UTC). Prices are in the symbol's own unit.
 */
export interface ChartReading {
  /** Length of one candle, and the span covered (start of the first candle to end of the last). */
  candleMs: number;
  from: number;
  to: number;
  candles: number;
  /** Newest price, the first candle's open, and the move between them. */
  price: number;
  open: number;
  change: number;
  changePct: number;
  high: { price: number; time: number };
  low: { price: number; time: number };
  /** Average of the closing prices. */
  average: number;
  /** Total volume. Zero when the feed has none. */
  volume: number;
  /** "sideways" when the first-to-last move is under a quarter of the high-to-low range. */
  trend: 'up' | 'down' | 'sideways';
  /** Typical size of one candle's move, in percent (root mean square of candle-to-candle changes). */
  typicalMovePct: number;
  /** Values at the newest candle. Null when there are not enough candles yet. */
  indicators: {
    sma20: number | null;
    ema50: number | null;
    rsi14: number | null;
    bollinger20: { upper: number; middle: number; lower: number } | null;
  };
  /** Stretches with no data. They are reported, never filled in. */
  gaps: { from: number; to: number; missingMs: number }[];
  missingMs: number;
  feed: FeedStatus;
  /** "Since here" numbers, when a starting candle is chosen. */
  since: SinceInfo | null;
  /** The same facts in one plain sentence. */
  summary: string;
}
