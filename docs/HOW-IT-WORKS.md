# How Eleven Eleven works

A guide for developers. It follows one price from Twelve Data to a pixel on the screen, then explains each part on the way.

- Live demo: https://eleven-eleven-tau.vercel.app
- The same content as slides: [HOW-IT-WORKS.pdf](HOW-IT-WORKS.pdf)
- Reference tables: [UPDATE_RULES.md](UPDATE_RULES.md) · [PORTING.md](PORTING.md) · [../README.md](../README.md)

## Contents

1. [The whole thing in one picture](#1-the-whole-thing-in-one-picture)
2. [The three layers](#2-the-three-layers)
3. [The life of one price](#3-the-life-of-one-price)
4. [Where candles are kept](#4-where-candles-are-kept)
5. [The update rules](#5-the-update-rules)
6. [Gaps, and why they stay empty](#6-gaps-and-why-they-stay-empty)
7. [Reconnects](#7-reconnects)
8. [Timeframes](#8-timeframes)
9. [From data to pixels](#9-from-data-to-pixels)
10. [Pan, zoom and the crosshair](#10-pan-zoom-and-the-crosshair)
11. [Since here](#11-since-here)
12. [Indicators](#12-indicators)
13. [The chart as data, for AI agents](#13-the-chart-as-data-for-ai-agents)
14. [The relay: prices, symbols and news](#14-the-relay-prices-symbols-and-news)
15. [Closed markets](#15-closed-markets)
16. [Cleaning up](#16-cleaning-up)
17. [Moving to Flutter](#17-moving-to-flutter)
18. [Using it in your own page](#18-using-it-in-your-own-page)
19. [Numbers and limits](#19-numbers-and-limits)

---

## 1. The whole thing in one picture

```mermaid
flowchart LR
  TD[Twelve Data<br/>history + live prices] --> R
  CD[Context.dev<br/>news search] --> R
  subgraph Server
    R[Relay<br/>Cloudflare Worker<br/>keeps the API keys]
  end
  R -- "/history, /live" --> P[Demo page<br/>feed adapter]
  R -- "/news" --> P
  R -- "/agent (JSON)" --> A[AI agent<br/>or any program]
  subgraph Browser
    P -- "setHistory()<br/>update(event)" --> C[Chart library<br/>16 KB, no dependencies]
    C --> CV[canvas]
  end
```

Three separate things:

| Part | Folder | Job |
|---|---|---|
| **Chart library** | `src/` | Takes candles and price events, draws a chart. Opens no connections. This is the submission. |
| **Demo page** | `demo/` | Owns the feed, the buttons and the page layout. Calls the library's public interface only. |
| **Relay** | `feed/` | A small server that holds the API keys, one connection to Twelve Data, and the `/agent` address. |

The library never fetches anything. The page hands it data. That is why a judge can plug in their own feed or test harness without touching our code.

## 2. The three layers

```mermaid
flowchart TB
  subgraph core["src/core — pure logic. No browser. Runs in plain Node."]
    store[store<br/>candle columns] --> rules[rules<br/>what each event does]
    rules --> timeframe[timeframe<br/>roll-up]
    timeframe --> scale[scale<br/>time↔x, price↔y]
    scale --> scene[scene<br/>list of drawing steps]
    state[state<br/>what is in view] --> scene
    since[since · indicators · read · describe] --> scene
  end
  scene -- "flat list: rect, line, path, text" --> render
  subgraph render["src/render — 9-method Painter"]
    canvas[canvas.ts<br/>the only file that touches Canvas 2D]
  end
  subgraph web["src/web — the only browser code"]
    chart[chart.ts<br/>pointer, wheel, touch, keys, resize, frame scheduling]
  end
  chart --> core
  chart --> render
```

| Layer | Knows about | Does not know about |
|---|---|---|
| `src/core` | Numbers, times, candles, view state | The DOM, canvas, events, timers, `window` |
| `src/render` | How to draw a rectangle, a line, a path, text | What a candle is |
| `src/web` | Pointer and keyboard events, element size, animation frames | Any chart maths |

The rule that keeps this honest: **`src/core` imports nothing from the browser**, and every test in `test/core.test.ts` runs in plain Node with no fake page. If core code reached for `document`, the tests would crash.

The core's output is a **scene**: a flat list of instructions such as "rectangle here, this colour" or "text here". The renderer plays the list back. The core decides *what* to draw; the renderer only knows *how*.

## 3. The life of one price

```mermaid
sequenceDiagram
  participant TD as Twelve Data
  participant R as Relay
  participant F as Page (feed adapter)
  participant C as Chart (web layer)
  participant K as Core
  participant P as Painter
  TD->>R: {"event":"price","symbol":"BTC/USD","price":47823.6,"timestamp":…}
  R->>F: {"type":"tick","time":…,"price":47823.6}
  F->>C: chart.update({type:'tick', time, price})
  C->>K: rules.applyTick()
  K-->>C: {outcome:'applied', candleTime}
  C->>C: mark "needs a draw", ask for one animation frame
  Note over C: many events in one frame still cause one draw
  C->>K: scene() — build the drawing list
  K-->>C: [rect, rect, line, text, …]
  C->>P: play(list)
  P->>P: canvas calls
```

Step by step:

1. **Twelve Data** sends a price over its WebSocket to the relay.
2. **The relay** forwards it to every browser watching that symbol.
3. **The page** calls `chart.update({ type: 'tick', time, price })`.
4. **The rules** decide what the event means (section 5) and return one outcome. An ignored event stops here: no redraw.
5. **The web layer** sets a "dirty" flag and asks the browser for one animation frame. Ten events before the next frame still mean one draw.
6. On that frame the **core builds a scene** for the candles in view only.
7. The **painter** plays the scene onto the canvas.

An idle chart does nothing: no timer, no loop. It draws when data or the view changes.

## 4. Where candles are kept

`src/core/store.ts` keeps candles in **fixed-size number columns**, one typed array per field:

```
time   [ t0, t1, t2, … ]   Float64Array
open   [ …            ]
high   [ …            ]
low    [ …            ]
close  [ …            ]
volume [ …            ]
```

- The size is set once (`maxCandles`, 20,000 by default) and never grows.
- When full, the oldest candle is dropped for each new one, and counted in `getStats().evicted`.
- No object per candle, so nothing for the garbage collector to chase during live updates.
- Times are sorted, so finding a candle is a binary search.

This is the answer to "no memory leaks": memory use is a fixed number decided up front.

## 5. The update rules

Every `chart.update(event)` returns exactly one outcome. Nothing is silently swallowed.

| The event… | What happens | Outcome |
|---|---|---|
| is not a real number, or the price is zero or negative | Nothing | `ignored-invalid` |
| is older than the oldest candle kept | Nothing; counted | `dropped-too-old` |
| was already seen (same `id`, or an exact immediate repeat) | Nothing | `ignored-duplicate` |
| is the newest price in the newest candle | High/low widen, **close moves** | `applied` |
| arrives late, for a candle already passed | High/low may widen, **close does not move** | `merged` |
| starts the next minute | New candle | `applied` |
| skips one or more minutes | New candle; the skipped minutes become a gap | `gap-opened` |
| is fresh server history after a reconnect | Replaces what was built locally | `reconciled` |

Two rules matter most, and both came from bugs found against the real feed:

- **Only the newest price may set a close.** A late price can prove the candle went higher or lower than we knew, but it cannot rewrite where the candle ended.
- **A finished candle from server history keeps its close.** The server's finished candle is the truth; a stray live price must not change it.

The full table, with the reasoning for duplicates on a feed that stamps prices to the minute, is in [UPDATE_RULES.md](UPDATE_RULES.md).

## 6. Gaps, and why they stay empty

When minutes are missing, the chart shows a **marked empty band** with its length and reason. It never invents candles and never draws a line across the hole.

| Reason | Label on the band | When |
|---|---|---|
| `disconnect` | "feed disconnected" | The missing minutes overlap a time the page reported the feed down |
| `feed-gap` | "no prices received" | The feed was up but sent nothing |
| `history-gap` | "missing in history" (or your own text, e.g. "market closed") | The hole was already in the loaded history |

How the chart knows *why*: the page tells it about the connection with `update({ type: 'status', status: 'reconnecting' })`. The core remembers when the feed was down, and labels any gap that overlaps.

Line, area and indicator lines all break at a gap. A straight line across missing time would be a claim about prices nobody saw.

## 7. Reconnects

```mermaid
sequenceDiagram
  participant F as Page
  participant C as Chart
  F->>C: update({type:'status', status:'reconnecting'})
  Note over C: remembers "feed down from 10:02:10"
  Note over F: socket retries with back-off
  F->>C: update({type:'status', status:'live'})
  F->>C: update({type:'tick', …})  (10:07)
  C-->>F: gap-opened (10:03–10:06, "feed disconnected")
  F->>F: fetch /history for the missed span
  F->>C: update({type:'reconcile', candles})
  C-->>F: reconciled — real candles replace local ones, the gap closes
```

- While the feed is down the chart keeps what it has and says so.
- When prices return, the missed minutes show as a gap straight away.
- The page then fetches real history for that span and hands it over as one `reconcile` event. Candles the server has replace candles built locally; gaps the server can fill close.
- One exception: the candle still forming keeps its live close, because the live price is newer than the server's snapshot.

## 8. Timeframes

The chart stores candles of one length (`baseIntervalMs`, one minute by default). Longer timeframes (`5m` up to `1w`) are built by **one function** (`aggregate` in `src/core/timeframe.ts`): first open, highest high, lowest low, last close, summed volume. The result is cached until the data changes. Weekly candles start on Monday (UTC).

The demo picks the stored length by timeframe, so long timeframes are not starved of history:

| Timeframe | Loaded from Twelve Data | Reach |
|---|---|---|
| `1m`, `5m`, `15m` | one-minute candles | about 14 days |
| `1h`, `4h` | hourly candles | months |
| `1d`, `1w` | daily candles | years, back to the source's first day |

Live prices land in the newest stored candle whatever its length, by the same update rules. When an hourly or daily candle finishes, it is replaced by the server's own record of it. On daily candles a weekend is not missing data, so a market that shuts leaves it blank instead of banding it (`quietGapMs`).

Switching timeframe keeps the same moment on screen: the live edge if you were following it, otherwise the middle of the view.

## 9. From data to pixels

Two small conversions carry everything (`src/core/scale.ts`):

```
x = plotX + (time  - view.from) / (view.to - view.from) * plotW
y = plotY + (range.max - price) / (range.max - range.min) * plotH
```

- **Time scale:** the view is just two times, `from` and `to`.
- **Price scale:** fitted to the highest and lowest price *in view*, with a little padding. Axis steps are "nice" numbers (1, 2, 2.5, 5 × a power of ten).
- **Only visible candles are drawn.** A binary search finds the first and last candle in view, so cost follows the screen, not the 20,000 candles in memory.
- **Sharpness:** the canvas is sized in device pixels and rectangles are snapped to whole pixels.

`scene()` then emits the drawing list: grid, volume bars, gap bands, candles (or line/area), indicators, the last-price line, high/low tags, markers, axes, crosshair, and the "Since here" panel.

Motion (the price scale gliding, a new candle sliding in) is a small set of numbers the web layer eases between frames and passes into `scene()`. The core stays a pure function of its inputs. Motion switches off when the device asks for reduced motion.

## 10. Pan, zoom and the crosshair

All input lives in `src/web/chart.ts` and turns into calls on pure state functions in `src/core/state.ts`:

| You do | The web layer calls | Result |
|---|---|---|
| Drag | `panBy(state, dx)` | `from` and `to` shift together |
| Wheel or pinch | `zoomAt(state, x, factor)` | The time under the pointer stays put |
| Flick | `momentumStep(velocity, dt)` | A glide that halves in speed every 160 ms |
| Move the pointer | `setCrosshair(state, x, y)` | Snaps to the nearest candle |
| Arrows, `+`, `-`, Enter, Esc, L | the same functions | Full keyboard control |

Zoom is limited so a candle is never thinner than 2 px or wider than 60 px. If the newest candle is in view, the chart **follows live**; pan away and it stops, and a "Back to live" button appears.

## 11. Since here

Tap one candle (or a news dot). The chart shows change, high, low, average, volume, candle count and any gaps **from that moment until now**, and keeps it updated with every live price.

It is one pass over the stored columns (`src/core/since.ts`), re-run only when data changes. Research behind it: eight Reddit threads asking for exactly this; other tools need two placed points and do not update. See [../RESEARCH.md](../RESEARCH.md).

## 12. Indicators

```ts
chart.setOptions({ indicators: [
  { kind: 'sma', period: 20 },                 // moving average
  { kind: 'ema', period: 50 },                 // exponential moving average
  { kind: 'bollinger', period: 20, width: 2 }, // average ± 2 standard deviations
  { kind: 'rsi', period: 14 },                 // drawn in its own strip, with 30 and 70 lines
] });
```

- **Worked out on the fly, for the view only.** `src/core/indicators.ts` computes each one for the visible candles plus a short run-up, every frame that needs it. Nothing is stored, so there is nothing to keep in sync when a live price arrives. A test checks that "view only" gives the same numbers as "everything".
- **Works at any timeframe**, because it reads the rolled-up candles.
- **Breaks at gaps**, like every other line.
- **Values under the crosshair** are in the readout and in the `crosshair` event.

## 13. The chart as data, for AI agents

A picture is no use to a program. The same facts are available as data in two places.

**In the page:** `chart.read()` returns what is on screen as one object; `chart.describe()` returns one sentence (also the canvas's screen-reader label).

**Over the network:** the relay answers

```
GET https://eleven-eleven-feed.mohamedkamil2000.workers.dev/agent?symbol=BTC/USD&timeframe=5m&candles=48
```

```jsonc
{
  "symbol": "BTC/USD", "timeframe": "5m", "fresh": true, "ageMs": 97662,
  "summary": "BTC/USD. 5 min candles, 13 Dec 06:35 to 13 Dec 10:30. Price 47,805.87, down 1.58% across this view, between 47,710.00 and 48,688.00. Trend across this span: down. RSI(14) is 23.1. Prices are current. 3 headlines since this span began; newest: …",
  "reading": {
    "price": 47805.87, "open": 48574.08, "change": -768.21, "changePct": -1.58,
    "high": { "price": 48688, "time": 1797147600000 },
    "low":  { "price": 47710, "time": 1797157800000 },
    "trend": "down", "typicalMovePct": 0.114,
    "indicators": { "sma20": 48140.3, "ema50": 48244.6, "rsi14": 23.07, "bollinger20": { "upper": 48457.6, "middle": 48140.3, "lower": 47822.99 } },
    "gaps": [], "missingMs": 0
  },
  "headlines": [ { "time": 1797150202000, "title": "…", "source": "Mint", "url": "…" } ]
}
```

| Parameter | Meaning | Default |
|---|---|---|
| `symbol` | Any symbol from `/symbols` | `BTC/USD` |
| `timeframe` | `1m 5m 15m 1h 4h 1d` | `1m` |
| `candles` | How many candles to read | `120` |
| `since` | A time in ms: adds "Since here" numbers from that moment | none |
| `format=text` | Just the sentence | JSON |

**The important part:** `feed/src/agent.ts` imports `src/core` and runs it on the server: the same store, the same roll-up, the same indicator maths, the same sentence. There is no second implementation, so the page and the agent cannot disagree. It is also live proof that the core runs without a browser.

Honesty carries over: gaps are listed, not filled, and `fresh: false` plus the age says when the newest price is old (a closed market, for example).


### MCP server

The same thing, as a [Model Context Protocol](https://modelcontextprotocol.io) server, so an AI app (Claude, Cursor, any MCP client) can read the charts by itself:

```json
{ "mcpServers": { "eleven-eleven": { "url": "https://eleven-eleven-feed.mohamedkamil2000.workers.dev/mcp" } } }
```

| Tool | Returns |
|---|---|
| `list_symbols` | The 16 markets, with kind and whether they trade all week |
| `read_chart` | The `/agent` answer: `symbol`, optional `timeframe`, `candles`, `since` |
| `get_headlines` | Recent headlines with publisher times, to pass back as `since` |

`feed/src/mcp.ts` is about 110 lines with no dependencies: Streamable HTTP, no session, read only. Each tool calls the same function as `/agent`, so there is still one implementation.

## 14. The relay: prices, symbols and news

`feed/src/worker.ts`, a Cloudflare Worker with one Durable Object.

| Address | Returns |
|---|---|
| `GET /symbols` | The symbols the demo offers, with name and kind (crypto, forex, metal, stock, ETF) |
| `GET /history?symbol=&before=&count=` | One-minute candles, oldest first (Twelve Data `time_series`) |
| `GET /live` (WebSocket) | Live prices for the symbols you subscribe to |
| `GET /news?symbol=` | Headlines from the last two days (Context.dev News Search). Add `&days=14` or `&days=60` to look further back; the demo does this on hourly and daily charts |
| `GET /agent?symbol=…` | The chart as data (section 13) |
| `GET /health` | What the relay is doing right now |

Why a relay at all:

- **The API keys stay on the server.** Nothing secret is in the page.
- **One upstream connection** to Twelve Data, shared by every browser. The relay subscribes upstream only to symbols somebody is watching.
- **Heartbeat and reconnect** are handled once, in one place: 30 quiet seconds means the line is dead, and it reconnects with back-off.
- **Short caches** so many browsers asking for the same history or news cost one upstream call.

**News.** Headlines carry the publisher's own time. The page passes them to the chart as markers (`chart.setMarkers`), which draws dots on the time axis. Tap a dot or a headline and "Since here" measures the move since that story. If Context.dev is down, the relay serves the last good answer and says it is stale.

## 15. Closed markets

Crypto trades all week. Stocks, ETFs, forex and gold do not. The demo does not pretend otherwise:

- If a symbol's newest candle is old, the status line reads **"Market closed · last price …"** instead of "Live".
- The chart opens at the last real candle, not at the current clock time with an empty screen.
- The overnight or weekend hole is a gap like any other, labelled "market closed" through the `historyGapNote` option.
- Stocks and ETFs come with real volume, so volume bars appear. Twelve Data sends no volume for crypto pairs, so none are drawn. We do not fake them.

## 16. Cleaning up

`chart.destroy()` removes everything the chart added: every event listener, the resize observer, pending timers, the pending animation frame, and the canvas itself.

`test/leak.test.ts` proves it: it creates and destroys a chart 200 times against a fake page that counts every listener, observer, timer and frame handed out. All counts return to zero.

**Data hygiene.** Raw candles stay inside the chart's closure. Nothing is put on `window`, in element attributes or in page text. The only things readable from outside are the public calls (`read()`, `describe()`, `getStats()`) and the one-sentence label.

## 17. Moving to Flutter

| File | Lines | On Flutter |
|---|---|---|
| `src/core/*` | ~2,000 | Translates line for line to Dart. No browser calls to replace. |
| `src/render/canvas.ts` | ~90 | Rewrite: the 9 Painter methods map to `Canvas.drawRect`, `drawPath`, `TextPainter`… |
| `src/web/chart.ts` | ~480 | Rewrite: `GestureDetector`, `Ticker`, `LayoutBuilder` |

The scene list is the seam. Anything that can draw a rectangle, a line, a path and text can show this chart. Details and the method-by-method mapping: [PORTING.md](PORTING.md).

## 18. Using it in your own page

```html
<div id="chart" style="height: 420px"></div>
<script src="dist/eleven-eleven.js"></script>
<script>
  const chart = ElevenEleven.createChart(document.getElementById('chart'), {
    timeframe: '1m', theme: 'dark',
    indicators: [{ kind: 'sma', period: 20 }],
  });

  chart.setHistory(candles);                                    // 1. history
  socket.onmessage = (m) =>                                     // 2. live prices
    chart.update({ type: 'tick', time: m.time, price: m.price });
  socket.onclose = () =>                                        // 3. say when the feed drops
    chart.update({ type: 'status', status: 'reconnecting' });
  // 4. after a reconnect, hand over fresh server candles
  // chart.update({ type: 'reconcile', candles: fresh });

  chart.read();      // what is on screen, as data
  chart.destroy();   // when done
</script>
```

The whole public interface is in the [README](../README.md#public-interface). Working drop-in pages (plain script, TypeScript module, inside an iframe): https://eleven-eleven-tau.vercel.app/examples/

## 19. Numbers and limits

| | |
|---|---|
| Library size | 17.1 KB gzipped (budget 30 KB) |
| Runtime dependencies | 0 |
| Tests | 61, in plain Node |
| Candles in memory | 20,000 by default, fixed |
| History reach in the demo | minutes: about 14 days · hourly: months · daily: years, back to the source's first day |
| Draw cost | Follows candles on screen, not candles stored |
| Work when idle | None |

**Honest limits**

- One price series per chart. Four indicators; no drawing tools.
- History depth follows the candle length loaded. The demo loads minutes for `1m` to `15m`, the source's own hourly candles for `1h` and `4h`, and daily candles for `1d` and `1w`. Crossing between those groups reloads the chart. There are no monthly candles.
- The time axis is continuous clock time: a closed market shows as a labelled gap, not a squeezed axis.
- Twelve Data stamps live prices to the minute, so order within a minute is arrival order.
- Canvas only. The Flutter port is documented, not built.
- `/agent` reads history from the server; it does not see a browser's own pan or zoom. For that, call `chart.read()` in the page.

**Left out on purpose:** replay (TradingView already has it), drawing tools (large, and nothing new), order-book or depth views (not chart-library work). The reasons are in [../DECISIONS.md](../DECISIONS.md).
