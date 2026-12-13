# Decisions

A running log, in the order things happened. Each entry: the decision, the options, what we chose and why, what we gave up.

## 1. No framework, no chart library, zero runtime dependencies
- Options: build on React or a chart library; or write everything ourselves.
- Chose: write it ourselves in TypeScript with only build tools (TypeScript, esbuild, Node's test runner).
- Why: the task forbids chart libraries and asks for something that drops into any page and can move to Flutter. Every dependency is something a port would have to replace.
- Gave up: ready-made pieces. We have to write scales, hit testing and drawing ourselves.

## 2. Three layers: core, render, web
- Options: one chart class that does everything; or separate pure logic from drawing from browser handling.
- Chose: `src/core` (pure maths and rules, runs in plain Node), `src/render` (a small painter), `src/web` (the only browser code).
- Why: the core can be tested without a browser and rewritten line for line in Dart. A new platform only writes a new painter and input handling.
- Gave up: some speed of writing. Passing plain data between layers takes more lines than reaching into shared objects.

## 3. The library never opens a network connection
- Options: build the Twelve Data connection into the chart; or keep the chart feed-agnostic.
- Chose: the page owns the feed and calls `chart.update(event)`.
- Why: judges can plug it into their own test harness, and the chart is not tied to one data vendor.
- Gave up: a one-line "just give me a symbol" setup.

## 4. One `update(event)` call for prices, candles, reconnect history and feed status
- Options: a separate method for each; or one entry point with a `type` field.
- Chose: one entry point that always returns what the rules did.
- Why: keeps the interface small, and every event passes through the same tested rules.
- Gave up: slightly more typing for the caller (`{ type: 'tick', ... }`).

## 5. Data in fixed-size number columns, not a list of objects
- Options: an array of candle objects; or one fixed-size numeric column per field.
- Chose: columns (`Float64Array`) with a hard cap, oldest dropped first.
- Why: memory cannot grow however long the page stays open, lookups by time are a binary search, and the same structure exists in Dart.
- Gave up: convenience. Code reads `high[i]` instead of `candle.high`.

## 6. Gaps are worked out from the data, never stored as fake candles
- Options: insert empty or flat candles for missing minutes; or leave them out and derive gaps from the jump in time.
- Chose: leave them out. A gap is "the next candle starts later than it should".
- Why: a late price or server history can fill a hole with no clean-up, and nothing downstream (averages, larger candles, "since here") can mistake a filler for a real price.
- Gave up: evenly spaced data. Every place that walks candles must cope with jumps in time.

## 7. The core produces a flat list of drawing instructions
- Options: let the core call the canvas directly; or have it return "rectangle here, line there, text here".
- Chose: the list (`scene.ts`), played back by a 9-method painter.
- Why: the list can be tested in Node (we assert no line crosses a gap), and a new platform only needs those nine methods.
- Gave up: a little speed: one short-lived list per frame. Measured draw time is under 1 ms for about 150 candles.

## 8. Draw only when something changed
- Options: a loop that redraws every frame; or ask for one frame only after a change.
- Chose: one frame per change. Events that change nothing (duplicates) do not ask for a frame.
- Why: an idle chart uses no processor and no battery. The demo's "Frames / s" reads 0 when nothing happens.
- Gave up: nothing we wanted.

## 9. The two features: "Since here" and "Honest gaps"
- Options: replay, feed-health meter, self-description, since here, honest gaps (scored in RESEARCH.md).
- Chose: since here and honest gaps; a one-sentence self-description as the small reserve.
- Why: both have real user complaints behind them and both sit naturally on the pure core.
- Gave up: replay. The research showed the unmet need is replaying several charts together, which a single-chart library cannot answer; plain replay already exists in TradingView.

## 10. A relay for the demo's data
- Options: connect the browser straight to Twelve Data (key visible to anyone); or a small relay.
- Chose: a Cloudflare Worker that keeps the key and one upstream connection.
- Why: the key stays private and many viewers share one connection.
- Gave up: one more moving part. It lives in `feed/`, outside the library.

# Things that went wrong, and what we changed

## A. The first duplicate rule threw away real prices
- First attempt: "the same time and price seen before is a duplicate".
- What happened: Twelve Data stamps every live price to the start of its minute. Prices often return to an earlier value within a minute (48,235.50, then 48,232.92, then 48,235.50 again). The rule called the third one a duplicate, so the close could be left at a stale price.
- Change: at the same time stamp, a price is a duplicate only if it equals the current close (so nothing would change anyway). Feeds that send an `id` get exact detection. Covered by the test "feeds that stamp every price to the minute".

## B. Live prices could move the close of a finished candle
- First attempt: any price newer than a candle's last seen price set its close. Candles loaded from history had no "last seen price", so any late price counted as newer.
- Change: a candle that came from server history and is not the newest keeps its close whatever arrives.

## C. A gap right at the first live price was labelled "missing in history"
- A comparison used "after" where it needed "at or after". Found by the first gap test; one character fixed.

## D. The first research pass leaned on sources we had not read in full
- The first pass listed 18 links; a spot check of 10 held up, but the "Since here" pick had no user complaint behind it.
- Change: a second pass read 96 pages. It found eight threads asking for exactly that feature, flipped the ranking of the two picks, and dropped the citations nobody had reread.

## E. Two halves built at once disagreed on names
- The demo page was built against a placeholder chart and expected `fps` and `candlesStored`; the real chart reported `frames`, `stored` and `drawn`. The type check caught it when the halves were joined; the demo now works out frames per second from the frame counter.

## F. History arrives a minute or two behind live
- Twelve Data's history ends a minute or two before the live stream begins, so a short "no data" band appears right after loading. It is honest, but it is noise. The demo fetches the latest candles again shortly after the first live price and hands them to `reconcile`, which fills the hole with real data.

## G. The first finished version looked basic
- First attempt: a plain toolbar, a chart and a footer. It worked, and the owner's verdict was "very basic".
- Change: a second pass on look and feel. Inside the library: light and dark colour sets, an eased price scale, a new candle that slides in, a fade on switches, a pulse on each live price, high and low tags, keyboard control, and marker dots for headlines. All motion is a handful of plain numbers eased in the browser part and handed to the scene builder, so the core stays pure and the painter grew by only two methods (`circle`, `alpha`).
- Rejected: copying components from 21st.dev. They are React and Tailwind; the brief forbids both. We rebuilt the ideas (gliding pill, rolling digits) by hand in the demo.
- Gave up: about 2.5 KB of the size budget (12.6 to 15.1 KB gzipped, limit 30).

## H. Volume bars with nothing to show
- Volume bars are built and tested, but Twelve Data sends no volume for BTC/USD or ETH/USD. The chart draws them only when the data has volume, so the demo shows none. We did not invent volume to fill the space.

## I. We had read the brief but not the event page
- First attempt: built to the GitHub brief only. It fit, but the event page also asks for a chart "for people and AI agents", indicators drawn on the fly, and Twelve Data's range of markets. We had two crypto pairs, no indicators, and a self-description that only lived inside the page.
- Change, in three parts:
  - **Agents:** `chart.read()` returns what is on screen as data, and the relay's `GET /agent` returns the same shape for any symbol. The relay imports `src/core` and runs it on the server, so there is one implementation, and it doubles as proof that the core needs no browser.
  - **Indicators:** moving average, exponential average, Bollinger bands and RSI. Worked out for the view only, every draw, and never stored, so they cannot fall out of step with live prices. A test checks "view only" equals "everything". Lines break at gaps.
  - **Symbols:** a searchable picker across crypto, forex, gold, stocks and ETFs. Markets that are shut say "Market closed" and show their last real candle; nothing is replayed or faked.
  - **MCP:** the relay also answers at `/mcp` as an MCP server (three read-only tools). Written by hand, about 110 lines, because the official kit would have been the project's first dependency for a handful of JSON messages.
- Rejected: keeping indicator values in the store (a second thing to keep in sync on every late price); a separate agent implementation on the server (two answers that can drift); squeezing closed hours out of the time axis (a bigger change than the day allowed, and the gap is honest).
- Gave up: about 1.8 KB more of the size budget (15.1 to 17.0 KB gzipped, limit 30).

## J. Long timeframes had almost no history
- First attempt: only one-minute candles were loaded (20,000 at most, about 14 days), and every longer timeframe was built from them. `1d` showed about 14 candles.
- Change: the relay's `/history` takes `interval` (`1min`, `1h`, `1day`) and passes Twelve Data's own candles through. The demo loads minutes for `1m` to `15m`, hourly for `1h` and `4h`, daily for `1d` and a new `1w`. The chart core already took its stored candle length as an option, so only weekly buckets (Monday start) and one option (`quietGapMs`, so a stock's weekend on daily candles is not banded as missing) were added to the library. `/agent` and MCP use the same intervals.
- Rejected: building days from more minutes (hundreds of requests for one year); a time axis that skips closed hours (a large change to the scale late in the day).
- Gave up: crossing between minute, hourly and daily data reloads the chart, so a "Since here" pick does not carry across; the stress buttons run on minute data only; a stock's hourly candles (which start on the half hour) are drawn on the hour.
