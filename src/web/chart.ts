import type {
  Candle, ChartEvents, ChartOptions, Timeframe, UpdateEvent, UpdateResult, ViewRange,
} from '../core/types.ts';

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export interface Chart {
  setHistory(candles: Candle[]): void;
  prependHistory(candles: Candle[]): void;
  update(event: UpdateEvent): UpdateResult;
  setTimeframe(tf: Timeframe): void;
  setOptions(partial: DeepPartial<ChartOptions>): void;
  resize(): void;
  getView(): ViewRange;
  setView(range: ViewRange): void;
  on<K extends keyof ChartEvents>(name: K, handler: (payload: ChartEvents[K]) => void): () => void;
  destroy(): void;
}

// Placeholder until the core lands; the shape above is the contract.
export function createChart(container: HTMLElement, _options?: DeepPartial<ChartOptions>): Chart {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'width:100%;height:100%;display:block';
  container.appendChild(canvas);
  let view: ViewRange = { from: 0, to: 0 };
  return {
    setHistory() {}, prependHistory() {},
    update: () => ({ outcome: 'ignored-invalid' }),
    setTimeframe() {}, setOptions() {}, resize() {},
    getView: () => view, setView(r) { view = r; },
    on: () => () => {},
    destroy() { canvas.remove(); },
  };
}
