# CONTRACT

The fixed agreement between the three lanes. If you need to change anything here, tell the lead first.
The source of truth for the exact shapes is `src/core/types.ts`, `src/render/painter.ts` and the `Chart` interface in `src/web/chart.ts`.

## Layers (imports only point downward)

| Folder | May use | Must not use |
|---|---|---|
| `src/core/` | plain numbers, arrays, objects | `window`, `document`, canvas, timers, anything in `render/` or `web/` |
| `src/render/` | `core/` types, the canvas | DOM events, timers |
| `src/web/` | `core/`, `render/`, the browser | network connections |
| `demo/`, `examples/` | only the public interface from `src/index.ts` or the built files in `dist/` | anything inside `src/core`, `src/render`, `src/web` directly |

Zero runtime dependencies. Dev tools only: TypeScript, esbuild, Node's test runner.

## Public interface

```ts
import { createChart } from 'eleven-eleven';           // ESM: dist/eleven-eleven.esm.js
// or <script src="eleven-eleven.js"></script> then ElevenEleven.createChart(...)

const chart = createChart(container, options?);        // container: any sized HTMLElement

chart.setHistory(candles);          // replace all data. Candles sorted oldest first.
chart.prependHistory(candles);      // older candles, when the user scrolls back
chart.update(event);                // one live event; returns UpdateResult (what the rules did)
chart.setTimeframe('5m');           // '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | '1w'
chart.setOptions({ type: 'line' }); // partial options: colours, sizes, type
chart.resize();                     // also automatic
chart.getView();                    // { from, to } in ms
chart.setView({ from, to });
const off = chart.on('crosshair' | 'view' | 'gap' | 'status', handler); // off() unsubscribes
chart.destroy();                    // removes everything; later calls are harmless
```

The library never opens a network connection. The page owns the feed and calls `update`.

## Data shapes

Times are always milliseconds since 1970, UTC. A candle's `time` is its START.

```ts
Candle        { time, open, high, low, close, volume? }
UpdateEvent = { type: 'tick', time, price, volume? }      // one raw live price
            | { type: 'candle', candle }                  // one base-interval candle
            | { type: 'reconcile', candles }              // fresh server history after a reconnect; server wins
            | { type: 'status', status }                  // 'connecting' | 'live' | 'delayed' | 'reconnecting' | 'offline'
UpdateResult  { outcome, candleTime?, gap?, replaced? }
outcome       'applied' | 'merged' | 'ignored-duplicate' | 'dropped-too-old'
            | 'gap-opened' | 'reconciled' | 'status' | 'ignored-invalid'
Gap           { from, to, missing, reason }
```

The chart stores candles at one base interval (default one minute) and builds larger timeframes itself.
History passed to `setHistory` must be at the base interval.

## Painter (`src/render/painter.ts`)

`begin, rect, line, path, circle, alpha, text, measureText, clip, unclip, end`. Logical pixels in, the painter handles screen sharpness.
The core produces a flat list of drawing instructions; the painter draws them. A Flutter port writes one new painter.

## Demo feed (`demo/feed.ts`, owned by Helper 2)

```ts
createFeed({ relayUrl }): {
  history(symbol, opts?: { before?: number; count?: number }): Promise<Candle[]>;  // 1-minute candles, oldest first
  subscribe(symbol, onTick: (e: TickEvent) => void): () => void;                   // returns unsubscribe
  onStatus(handler: (s: FeedStatus) => void): () => void;
  simulateDrop(ms: number): void;   // for the torture panel: close the socket, reconnect after ms
  close(): void;
}
```
Symbols: `BTC/USD` (default), `ETH/USD`.

## Repository rules

- `main` always builds (`npm run build`), passes tests (`npm test`) and type checks (`npx tsc --noEmit`).
- Helpers work on their own branch and open a pull request; the lead merges every 30 to 40 minutes.
- Lanes: lead owns `src/`, `test/` (core), `docs/`, `README.md`, `DECISIONS.md`. Helper 1 owns `RESEARCH.md`, `examples/`, `test/leak*`. Helper 2 owns `feed/`, `demo/`.
- Never commit a key. Never put a key in browser code.
