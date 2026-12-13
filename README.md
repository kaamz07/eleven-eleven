# Eleven Eleven

A small real-time price chart, written from scratch. No framework, no chart library, zero runtime dependencies. 17.1 KB gzipped.

**Live demo:** https://eleven-eleven-tau.vercel.app (real prices from Twelve Data: crypto, forex, gold, stocks and ETFs)
**For AI agents:** https://eleven-eleven-feed.mohamedkamil2000.workers.dev/agent?symbol=BTC/USD (the chart as data)
**How it works:** [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md) · [slides (PDF)](docs/HOW-IT-WORKS.pdf)
**Drop-in examples:** https://eleven-eleven-tau.vercel.app/examples/

## What it does

- Candles, line and area. Seven timeframes, `1m` to `1w`. Short ones are built from one-minute data; long ones from Twelve Data's own hourly and daily candles, so `1d` and `1w` reach back years.
- Drag to pan, wheel or pinch to zoom, flick to glide, crosshair that snaps to the nearest candle, "Back to live".
- Keyboard: arrows step the crosshair, Shift+arrows pan, `+` and `-` zoom, Enter measures from a candle, Esc clears, L goes live.
- Dark and light colour sets. High and low of the view are tagged. Volume bars when the data has volume.
- Short easing everywhere it helps: the price scale glides, a new candle slides in, switches fade in. Off when the device asks for less motion.
- Indicators worked out on the fly: moving average, exponential average, Bollinger bands, RSI.
- Readable by software and AI agents: `chart.read()` in the page, `GET /agent` on the relay, and an MCP server at `/mcp`.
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

// 1. History: one-minute candles, times in milliseconds. (Other lengths: set `baseIntervalMs` when creating.)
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
| `setOptions(partial)` | Type (`candles`, `line`, `area`), `theme` (`dark`, `light`), colours, font, decimals, time zone, `topInset`, `volume`, `highLow`, `motion`, `indicators`, `historyGapNote`, `quietGapMs`. |
| `getView()` / `setView(range)` / `goLive()` | Read or set the visible time span; jump back to the newest candle. |
| `setAnchor(time \| null)` / `getSince()` | Start, clear or read a "Since here" measurement. |
| `setMarkers(markers)` | Dots on the time axis for moments worth pointing at (the demo uses them for headlines). Tapping one measures "Since here" from it. |
| `describe()` | The chart in one plain sentence. |
| `read()` | What is on screen, as data: price, change, high, low, trend, indicator values, gaps. |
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
│   indicators, read  averages, bands, RSI; chart as data   │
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

The core never touches the page. Moving to Flutter means rewriting `src/render/canvas.ts` (about 90 lines) and `src/web/chart.ts` (about 480 lines); the rest translates line for line. See [docs/PORTING.md](docs/PORTING.md).

Raw data stays private inside the chart: nothing is put on `window`, in attributes or in page text.

## Indicators

```ts
chart.setOptions({ indicators: [
  { kind: 'sma', period: 20 },
  { kind: 'ema', period: 50 },
  { kind: 'bollinger', period: 20, width: 2 },
  { kind: 'rsi', period: 14 },   // drawn in its own strip
] });
```

Each is worked out for the candles in view plus a short run-up, every time the chart draws. Nothing is stored, so nothing can fall out of step with live prices. Lines break at gaps. Values under the crosshair are in the readout and in the `crosshair` event.

## For AI agents

```
GET https://eleven-eleven-feed.mohamedkamil2000.workers.dev/agent?symbol=BTC/USD&timeframe=5m&candles=48
```

Returns price, change, high, low, average, trend, indicator values, gaps, recent headlines and one plain sentence. Add `format=text` for the sentence alone, `since=<ms>` for "Since here" numbers. `feed/src/agent.ts` runs `src/core` on the server, so the page and the agent share one implementation. In the page, `chart.read()` returns the same shape for whatever is on screen.


### MCP server

The same thing, as a [Model Context Protocol](https://modelcontextprotocol.io) server, so an AI app (Claude, Cursor, any MCP client) can read the charts by itself:

```json
{ "mcpServers": { "eleven-eleven": { "url": "https://eleven-eleven-feed.mohamedkamil2000.workers.dev/mcp" } } }

The demo has the same instructions behind the sparkle button in the dock ("For AI agents"), with copy buttons.
```

| Tool | Returns |
|---|---|
| `list_symbols` | The 16 markets, with kind and whether they trade all week |
| `read_chart` | The `/agent` answer: `symbol`, optional `timeframe`, `candles`, `since` |
| `get_headlines` | Recent headlines with publisher times, to pass back as `since` |

`feed/src/mcp.ts` is about 110 lines with no dependencies: Streamable HTTP, no session, read only. Each tool calls the same function as `/agent`, so there is still one implementation.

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
npm test          # 61 tests in plain Node, no browser
npm run typecheck
npm run build     # prints the bundle size and fails over 30 KB gzipped
```

- `test/core.test.ts`: update rules, memory cap, timeframes, scales, view, gaps, since here, indicators, the chart as data, the agent endpoint, the drawing list.
- `test/leak.test.ts`: creates and destroys the chart 200 times against a fake page that counts every listener, observer, timer and frame. All counts return to zero.
- The demo's **Stress tests** panel does the same live: duplicates, late prices, a 20-second disconnect, a 5-minute hole, 10× speed, rapid resize, rapid timeframe switching, destroy and recreate. Made-up test events are labelled on screen, and one button reloads real data.

## Size

| File | Raw | Gzipped |
|---|---|---|
| `dist/eleven-eleven.esm.js` | 43.9 KB | 16.8 KB |
| `dist/eleven-eleven.js` (plain script) | 44.4 KB | 17.1 KB |

Budget: 30 KB gzipped.

## The demo's data

`feed/` is a small Cloudflare Worker that keeps the Twelve Data and Context.dev keys on the server, holds one upstream connection, and passes prices on. It also serves headlines (`/news`), the symbol list (`/symbols`) and the chart as data for AI agents (`/agent`, and `/mcp` as an MCP server). `demo/feed.ts` connects to it and calls `chart.update`. The library knows nothing about either.

## Data hygiene

- Raw candles live inside the chart's closure. Nothing is put on `window`, in element attributes or in page text.
- Each frame draws only the candles in view; indicators are worked out for that range and not stored.
- API keys never reach the browser. They stay in the relay.
- What cannot be protected: any price sent to a browser can be read by its user, in the network tab or through `chart.read()`. The library does not pretend otherwise. Limiting what a client may receive is the server's job (the relay caps history per request), not something to fake with obfuscation.

## Honest limits

- One price series per chart. Four indicators; no drawing tools.
- Volume bars are drawn only when the data has volume. Twelve Data sends it for stocks and ETFs, and none for crypto and forex pairs.
- The time axis is continuous, so a market that shuts overnight shows the closed hours as a marked "market closed" band.
- History depth follows the candle length you load. The demo loads minutes for `1m` to `15m`, Twelve Data's own hourly candles for `1h` and `4h` (about 7 months, more on scroll) and daily candles for `1d` and `1w` (years, back to the first day the source has). There are no monthly candles.
- Switching between those three groups in the demo reloads the chart, so a "Since here" pick does not carry across. The stress buttons need minute data, so they run on `1m` to `15m`.
- A stock's hourly candles start on the half hour (the US open is 14:30 UTC); they are drawn on the hour they fall in.
- Twelve Data stamps live prices to the minute, so order within a minute is arrival order.
- Canvas only. The Flutter port is documented, not built.
- "Since here" keeps one anchor at a time.
- The self-description is one fixed English sentence pattern.

## More

[docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md) · [DECISIONS.md](DECISIONS.md) · [RESEARCH.md](RESEARCH.md) · [docs/UPDATE_RULES.md](docs/UPDATE_RULES.md) · [docs/PORTING.md](docs/PORTING.md)

MIT licence.
