# Eleven Eleven: research

Written for a product designer. Short sentences, everyday words.
Time-boxed research. Every link here is a real page; for long issue threads only the top of the thread was read. Where something is my own reasoning and not something I read, it says "my read".

Two words used often:

- **Candle**: one bar on the chart. It shows the first, highest, lowest and last price in one slice of time (here, one minute).
- **Feed**: the live stream of prices coming into the chart.

## 1. The seven tools

| Tool | What it does well | Where users hit friction | What we take | What we leave out |
| --- | --- | --- | --- | --- |
| **TradingView** (the full product and its paid "Advanced Charts" library) | The standard everyone compares to. Smooth pan and zoom, crosshair, many drawing tools, replay, a "data is delayed" badge. | Replay of minute charts is limited by plan: the help page lists minute-chart history only from the paid Essential plan up ([TradingView help: replay data](https://www.tradingview.com/support/solutions/43000692816-how-much-data-is-available-for-bar-replay/)). Measuring a move needs two placed points ([TradingView help: date and price range](https://www.tradingview.com/support/solutions/43000516996-date-and-price-range-drawing-tools/)). For missing data, the library can invent empty bars to fill a hole, with no reason shown ([`has_empty_bars`](https://www.tradingview.com/charting-library-docs/latest/api/interfaces/Charting_Library.LibrarySymbolInfo/)). | The feel: pan, zoom, crosshair that snaps to a candle, last-price line, back-to-live button. | Drawing tools, indicators, scripting, accounts, alerts. Too broad for one day. |
| **Lightweight Charts** (TradingView's free small library) | Small, fast, good looking, simple to start. Closest to what we are building. | A line is drawn straight across missing data; the request to stop that has been open since 2021 ([#699](https://github.com/tradingview/lightweight-charts/issues/699)). Time is not kept to scale across a hole: data after a disconnect is drawn right next to data before it, and this is marked "working as intended" ([#1426](https://github.com/tradingview/lightweight-charts/issues/1426), [#585](https://github.com/tradingview/lightweight-charts/issues/585)). A late price throws an error ("Cannot update oldest data") and the app must filter it itself ([#592](https://github.com/tradingview/lightweight-charts/issues/592)); fixing an old candle means reloading all data ([#504](https://github.com/tradingview/lightweight-charts/issues/504)). Replay is not built in; people who build it fight the chart jumping ([#1518](https://github.com/tradingview/lightweight-charts/issues/1518), [#2054](https://github.com/tradingview/lightweight-charts/issues/2054)). No built-in help for screen readers; the docs say so and offer a tutorial and a plugin ([docs](https://tradingview.github.io/lightweight-charts/tutorials/a11y/intro), [#1440](https://github.com/tradingview/lightweight-charts/issues/1440)). | Small size, canvas drawing, simple "set data, then update" shape. | Its rule that the chart knows nothing about the expected time between candles. We know it (one minute), so we can be honest about holes. |
| **Highcharts Stock** | Mature. Best-in-class accessibility add-on: text description, keyboard, data table, even sound ([accessibility docs](https://www.highcharts.com/docs/accessibility/accessibility-module), [audio charts](https://www.highcharts.com/docs/sonification/getting-started)). | By default it "stitches together" the periods either side of missing data, and the hole vanishes; the answer is a setting people do not know about ([#8670](https://github.com/highcharts/highcharts/issues/8670)). One user asked for better docs "so others do not need to search hours" ([#13516](https://github.com/highcharts/highcharts/issues/13516)). | The idea that a chart should explain itself in words. A gap rule based on "longer than expected". | Big option tree, paid licence, many chart types. |
| **amCharts 5** | Polished stock chart with toolbar, grouping of candles when zoomed out, a "gapless" time axis. | Lag reported with 15,000 candles, 3,000 on screen; the advice is to group data ([#1686](https://github.com/amcharts/amcharts5/issues/1686)). An open report of memory growing after 10+ hours of live updates ([#2039](https://github.com/amcharts/amcharts5/issues/2039)). | Building bigger candles from smaller ones when zoomed out. | Heavy object model, animations, toolbars. |
| **ECharts** | Huge range of chart types, good zoom slider, free. | Candles on a real time axis overlap and leave big holes; bug open since 2023 ([#18675](https://github.com/apache/echarts/issues/18675)). Showing gaps needs you to insert empty values by hand; a request to do it automatically was closed as stale ([#20289](https://github.com/apache/echarts/issues/20289)). | Nothing structural. Confirms the gap pain is common. | General-purpose config, large download. |
| **uPlot** | Very fast and very small. Proof that plain canvas is enough. | Candles are an example plugin, not a built-in ([#98](https://github.com/leeoniya/uPlot/issues/98)). One "empty" value has to mean both "no update" and "data unavailable", and users cannot tell them apart ([#461](https://github.com/leeoniya/uPlot/issues/461), [#1100](https://github.com/leeoniya/uPlot/issues/1100)). | Speed mindset: draw only what is on screen, no extras. Keep "no data" and "nothing changed" as two different things. | Its bare look and do-it-yourself interaction. |
| **D3** | A toolbox, not a chart. Excellent maths for scales and "nice" axis steps. Total freedom. | You build pan, zoom, crosshair and tooltips yourself, and drawing many shapes as page elements gets slow ([Scott Logic test: "very laggy" on zoom](https://blog.scottlogic.com/2016/03/18/d3fc-love-canvas.html); [SciChart's list of drawbacks](https://www.scichart.com/blog/alternatives-to-d3-js/), note: written by a competitor). | The approach to tidy axis steps (1, 2, 5, 10...). | The library itself. We draw on canvas directly. |

**The pattern.** The same complaint shows up in four of the seven tools (Lightweight Charts, Highcharts Stock, ECharts, uPlot): when data is missing, the chart hides it or makes it hard to show. It either draws a straight line across the hole or squeezes the hole shut. No tool I read says *why* data is missing.

## 2. The focused feature set we will build

| Feature | Why |
| --- | --- |
| Candles, line and area views | Candles are the expected view; line and area are the simple view for non-traders. |
| Pan, zoom, glide after a flick, pinch on touch | This is the "feel" every tool is judged on first. |
| Crosshair that snaps to the nearest candle, with open/high/low/close readout | People read exact numbers far more than they draw. |
| Time and price axes with tidy steps | Uneven or odd labels are a reported confusion ([LWC #1809](https://github.com/tradingview/lightweight-charts/issues/1809)). |
| Last-price line | The one number everyone looks for. |
| Timeframe switching, bigger candles built from 1-minute ones | One data source, no reload, no mismatch between views. |
| Live updates with strict rules for duplicates, late prices, gaps and reconnects | This is exactly where Lightweight Charts leaves the work to the app ([#592](https://github.com/tradingview/lightweight-charts/issues/592), [#504](https://github.com/tradingview/lightweight-charts/issues/504)). |
| Back-to-live button | After scrolling back, one tap home. |
| Clean shutdown (nothing left running or held in memory) | Leaks on long-running live charts are a real report ([amCharts #2039](https://github.com/amcharts/amcharts5/issues/2039)). |

Left out on purpose: drawing tools, indicators, multiple panes, order markers, themes editor, export. Each is a product of its own.

## 3. "Beyond TradingView" candidates

Scores are 1 (weak) to 5 (strong).

- **Pain**: is there real evidence people struggle?
- **20 sec**: can a judge see the point in 20 seconds?
- **Core**: does it live in the logic layer, not just the screen?
- **<1 h**: can it be built in under an hour on top of the baseline?

| # | Candidate | What it is | Evidence | Pain | 20 sec | Core | <1 h | Total |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | **Honest gaps** | Missing minutes are shown as a marked empty band with a reason ("feed disconnected 2 min", "no trades"). Never joined, never squeezed shut. | LWC [#699](https://github.com/tradingview/lightweight-charts/issues/699), [#1426](https://github.com/tradingview/lightweight-charts/issues/1426), [#585](https://github.com/tradingview/lightweight-charts/issues/585); Highcharts [#8670](https://github.com/highcharts/highcharts/issues/8670); ECharts [#20289](https://github.com/apache/echarts/issues/20289); uPlot [#1100](https://github.com/leeoniya/uPlot/issues/1100) | 5 | 4 | 5 | 4 | **18** |
| 2 | **Since here** | Tap any candle. See change, high, low and average from that candle to now. It keeps updating as new prices arrive. | TradingView's range tools need two placed points ([help](https://www.tradingview.com/support/solutions/43000516996-date-and-price-range-drawing-tools/)). I found no complaint thread, so the pain evidence is indirect (my read). | 3 | 5 | 5 | 5 | **18** |
| 3 | **The chart describes itself** | A plain sentence ("Up 1.2% in the last hour, between 97,100 and 98,400, one gap at 14:02") plus the same facts as data, for people, screen readers and AI agents. | LWC has none built in ([docs](https://tradingview.github.io/lightweight-charts/tutorials/a11y/intro), [#1440](https://github.com/tradingview/lightweight-charts/issues/1440)). Highcharts treats it as essential ([docs](https://www.highcharts.com/docs/accessibility/accessibility-module)). | 4 | 4 | 5 | 3 | **16** |
| 4 | **Replay** | Rewind and watch the chart rebuild candle by candle. | Paid for minute charts on TradingView ([help](https://www.tradingview.com/support/solutions/43000692816-how-much-data-is-available-for-bar-replay/)); hard to build on LWC ([#1518](https://github.com/tradingview/lightweight-charts/issues/1518), [#2054](https://github.com/tradingview/lightweight-charts/issues/2054)). | 4 | 5 | 4 | 3 | **16** |
| 5 | **Feed-health strip** | A thin strip showing delay, duplicates dropped and reconnects. | LWC leaves bad live data to the app ([#592](https://github.com/tradingview/lightweight-charts/issues/592)). TradingView already shows a "delayed" status, so this is less new. | 3 | 3 | 5 | 4 | **15** |
| 6 | **Corrected-candle mark** (found in research) | When a late price changes a candle that had already closed, the candle gets a small mark and says what changed. | LWC cannot change a past candle without reloading everything ([#504](https://github.com/tradingview/lightweight-charts/issues/504)). | 2 | 2 | 5 | 4 | **13** |

## 4. The picks

**Pick 1: Honest gaps.**
The strongest evidence by far: the same complaint in four tools, one request open since 2021. Our live rules already know when and why data is missing, so the chart only has to show it.

**Pick 2: Since here.**
One tap answers the question people actually ask: "how has it done since then?". It is the fastest to demo, the fastest to build, and it is pure maths in the core.

Candidates 1 and 2 tie on score. They also show well together: tap a candle before a gap, and "since here" can say "includes 1 gap of 2 minutes".

**Reserve: The chart describes itself.**
Real gap in Lightweight Charts and a clear story for screen readers and AI agents. It is the reserve only because good wording takes longer than an hour to get right; a short version (trend, range, gaps) is safe.

**Why not replay.** It is the most fun to watch, but TradingView already has it. It is "paid there, free here", not "missing there". It also touches pan, zoom and live mode, so it is the riskiest to finish on time.

**Why not the feed-health strip as a headline.** Its best part (reconnects and missing data) is already told by honest gaps. A small status dot next to the back-to-live button covers the rest.

## 5. Limits of this research

- Time-boxed. Issue threads and docs were read, not every comment.
- TradingView's full product has no public issue tracker. Its evidence is from its own help and docs pages.
- The "since here" pain is my reasoning from how TradingView's tool works, not from user complaints.
- The D3 speed claim rests on one 2016 test and one competitor's article.
