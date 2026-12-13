# Eleven Eleven

A small real-time price chart, written from scratch. No framework, no chart library, zero runtime dependencies. 15.1 KB gzipped.

**Live demo:** https://eleven-eleven-tau.vercel.app (real BTC/USD and ETH/USD prices from Twelve Data)
**Drop-in examples:** https://eleven-eleven-tau.vercel.app/examples/

## What it does

- Candles, line and area. Six timeframes built from one-minute data.
- Drag to pan, wheel or pinch to zoom, flick to glide, crosshair that snaps to the nearest candle, "Back to live".
- Keyboard: arrows step the crosshair, Shift+arrows pan, `+` and `-` zoom, Enter measures from a candle, Esc clears, L goes live.
- Dark and light colour sets. High and low of the view are tagged. Volume bars when the data has volume.
- Short easing everywhere it helps: the price scale glides, a new candle slides in, switches fade in. Off when the device asks for less motion.
- Loads history, then takes about one live price per second per symbol with no flicker and no layout jump.
- Every incoming event gets an explicit answer: applied, merged, duplicate, too old, gap, reconciled or invalid.
- Memory is capped. Draws only when something changed; an idle chart does no work.
- `destroy()` removes every listener, observer, timer and pending frame (tested 200 times in a row).

### Two things other chart tools do not do

1. **Since here.** Tap one candle. The chart shows change, high, low, average and volume from that moment until now, and keeps it updated live. Other tools need two placed points and do not update.
2. **Honest gaps.** When data is missing the chart shows a marked empty band that says how long and why ("feed disconnected", "no prices received", "missing in history"). It never invents candles and never draws a line across the hole.

Also: the chart describes itself in one plain sentence (`chart.describe()`), kept on the canvas as its screen-reader label.

The research behind these picks is in [RESEARCH.md](RESEARCH.md).

## Install

```html
<div id="chart" style="height: 420px"></div>
<script src="dist/eleven-eleven.js"></script>
<script>
  const chart = ElevenEleven.createChart(document.getElementById('chart'), { timeframe: '1m' });
</script>
```

or as a module:

```ts
import { createChart } from './dist/eleven-eleven.esm.js';
```

Build it yourself: `npm install && npm run build` (output in `dist/`, with type definitions in `dist/types/`).

## Use

```ts
const chart = createChart(element, { type: 'candles', timeframe: '1m' });

// 1. History: one-minute candles, times in milliseconds.
chart.setHistory([{ time: 1797150000000, open: 48200, high: 48230, low: 48190, close: 48221, volume: 3.2 }]);

// 2. Live prices. The chart never opens a connection itself: your page owns the feed.
socket.onmessage = (m) => {
  const result = chart.update({ type: 'tick', time: m.time, price: m.price });
  // result.outcome: 'applied' | 'merged' | 'ignored-duplicate' | 'dropped-too-old'
  //               | 'gap-opened' | 'reconciled' | 'status' | 'ignored-invalid'
};

// 3. Tell it about the connection, so gaps can say why they exist.
chart.update({ type: 'status', status: 'reconnecting' });

// 4. After a reconnect, hand it fresh server history. Real candles replace locally built ones.
chart.update({ type: 'reconcile', candles: freshCandles });

chart.destroy();
```

## Public interface

| Call | What it does |
|---|---|
| `createChart(element, options?)` | Makes a chart that fills the element and follows its size. |
| `setHistory(candles)` | Replaces all data. |
| `prependHistory(candles)` | Adds older candles on the left without moving the view. |
| `update(event)` | One entry point for `tick`, `candle`, `reconcile` and `status` events. Always returns what happened. |
| `setTimeframe(tf)` | `'1m' '5m' '15m' '1h' '4h' '1d'`. Keeps the same moment in the middle of the view. |
| `setOptions(partial)` | Type (`candles`, `line`, `area`), `theme` (`dark`, `light`), colours, font, decimals, time zone, `topInset`, `volume`, `highLow`, `motion`. |
| `getView()` / `setView(range)` / `goLive()` | Read or set the visible time span; jump back to the newest candle. |
| `setAnchor(time \| null)` / `getSince()` | Start, clear or read a "Since here" measurement. |
| `setMarkers(markers)` | Dots on the time axis for moments worth pointing at (the demo uses them for headlines). Tapping one measures "Since here" from it. |
| `describe()` | The chart in one plain sentence. |
| `getStats()` | Candles in memory and drawn, last draw time, frames drawn, a count per update outcome. |
| `on(name, handler)` | `crosshair`, `view`, `gap`, `status`, `since`, `marker`. Returns a function that removes the handler. |
| `resize()` | Only needed if the element's size changes in a way the browser cannot observe. |
| `destroy()` | Removes everything the chart added. |

Full types: [src/core/types.ts](src/core/types.ts). The fixed agreement the demo and examples were built against: [CONTRACT.md](CONTRACT.md).

## How it is built

```
        your page / feed adapter
                 │  setHistory, update(event)
                 ▼
┌──────────────────────────────────────────────────────────┐
│ src/core    pure logic, no browser, runs in plain Node    │
│   store      fixed-size number columns, oldest dropped    │
│   rules      what each incoming event does (the table)    │
│   timeframe  one function builds larger candles           │
│   scale      time↔x, price↔y, axis steps, zoom, glide     │
│   state      what is in view, following live or not       │
│   since, describe   the two features, as plain functions  │
│   scene      turns all of the above into a flat list of   │
│              "draw this rectangle / line / text"          │
└──────────────────────────────────────────────────────────┘
                 │  list of drawing instructions
                 ▼
┌──────────────────────────────────────────────────────────┐
│ src/render  a 9-method Painter + a canvas version of it   │
└──────────────────────────────────────────────────────────┘
                 ▲
┌──────────────────────────────────────────────────────────┐
│ src/web     the only browser code: pointer, wheel, touch, │
│             resize, and "draw on the next frame if        │
│             something changed"                            │
└──────────────────────────────────────────────────────────┘
```

The core never touches the page. Moving to Flutter means rewriting `src/render/canvas.ts` (72 lines) and `src/web/chart.ts` (about 370 lines); the rest translates line for line. See [docs/PORTING.md](docs/PORTING.md).

Raw data stays private inside the chart: nothing is put on `window`, in attributes or in page text.

## The update rules

The short version (full table with examples in [docs/UPDATE_RULES.md](docs/UPDATE_RULES.md)):

- A price belongs to the candle whose minute contains it.
- The same event twice changes nothing.
- A late price may widen a candle's high or low. Only the newest price may set the close.
- Prices older than everything kept are dropped and counted.
- Missing minutes stay missing: shown as a gap, not filled in.
- After a reconnect, server history replaces what was built locally.

## Tests

```
npm test          # 50 tests in plain Node, no browser
npm run typecheck
npm run build     # prints the bundle size and fails over 30 KB gzipped
```

- `test/core.test.ts`: update rules, memory cap, timeframes, scales, view, gaps, since here, the drawing list.
- `test/leak.test.ts`: creates and destroys the chart 200 times against a fake page that counts every listener, observer, timer and frame. All counts return to zero.
- The demo's **Stress tests** panel does the same live: duplicates, late prices, a 20-second disconnect, a 5-minute hole, 10× speed, rapid resize, rapid timeframe switching, destroy and recreate. Made-up test events are labelled on screen, and one button reloads real data.

## Size

| File | Raw | Gzipped |
|---|---|---|
| `dist/eleven-eleven.esm.js` | 38.7 KB | 14.8 KB |
| `dist/eleven-eleven.js` (plain script) | 39.2 KB | 15.1 KB |

Budget: 30 KB gzipped.

## The demo's data

`feed/` is a small Cloudflare Worker that keeps the Twelve Data key on the server, holds one upstream connection, and passes prices on. `demo/feed.ts` connects to it and calls `chart.update`. The library knows nothing about either.

## Honest limits

- One price series per chart. No indicators, no drawing tools.
- Volume bars are drawn only when the data has volume. Twelve Data sends none for BTC/USD and ETH/USD, so the demo shows none.
- Time axis is continuous clock time. Markets that close overnight would show the closed hours as a gap.
- Larger timeframes are built from the one-minute candles in memory (20,000 by default, about 14 days), so `1d` shows at most that much.
- Twelve Data stamps live prices to the minute, so order within a minute is arrival order.
- Canvas only. The Flutter port is documented, not built.
- "Since here" keeps one anchor at a time.
- The self-description is one fixed English sentence pattern.

## More

[DECISIONS.md](DECISIONS.md) · [RESEARCH.md](RESEARCH.md) · [docs/UPDATE_RULES.md](docs/UPDATE_RULES.md) · [docs/PORTING.md](docs/PORTING.md)

MIT licence.
