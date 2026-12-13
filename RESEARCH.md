# Eleven Eleven: research (second pass)

Written for a product designer. Short sentences, everyday words.
Every quote below is copied exactly from a page that was opened and read. Where something is my own reasoning, it says "my read".

Two words used often:

- **Candle**: one bar on the chart. It shows the first, highest, lowest and last price in one slice of time (here, one minute).
- **Feed**: the live stream of prices coming into the chart.

How to read a complaint line: "quote" (link, date, how many votes or replies). "Score" is Reddit's upvotes minus downvotes.

## 0. How this research was done

- **Tools.** Context.dev's web search and page-reading service did the searching and opened the pages. Its own documentation was read first. Reddit threads were read through its Reddit reader, which also returns the date, score and number of comments.
- **One exception.** For eleven GitHub issues, the dates and the counts of comments and reactions were double-checked with GitHub's own data service, not Context.dev. The issue pages themselves were read through Context.dev, except Lightweight Charts #1809, which was read only through GitHub's data service.
- **Pages actually opened: 96.** 51 Reddit pages (threads, plus a few search listings), 21 GitHub issues and discussions, 5 Stack Overflow questions, 5 Hacker News threads, 8 TradingView help, docs and script pages, and 6 others (blogs, docs, forums). Not all are cited; some were off-topic once read.
- **Searches run:** at least 34 (the number in the research log). A search result that was not opened is never used as evidence here.
- **Real time spent:** not measured reliably. The machine's clock was reset during the session, so I cannot give an honest number of minutes. The limit set for this pass was 40 minutes.
- **Limits** are listed in section 5.

## 1. The seven tools

| Tool | What it does well | Where users hit friction | What we take | What we leave out |
| --- | --- | --- | --- | --- |
| **TradingView** (the full product and its paid "Advanced Charts" library) | The standard everyone compares to. Smooth pan and zoom, crosshair, many drawing tools, replay. Its paid library also supports screen readers and keyboard use ([docs](https://www.tradingview.com/charting-library-docs/latest/getting_started/accessibility/)). | **Measuring a change is awkward** (8 threads, section 3). **Missing candles confuse people**: a reply explains "TradingView cuts times when no transactions have taken place off the chart." ([Reddit](https://www.reddit.com/r/TradingView/comments/uh101m/missing_minute_candles/), 2022-05-02, score 6, 11 comments). **Trust in the live feed**: "PAID Real-time data isn’t truly real-time." ([Reddit](https://www.reddit.com/r/TradingView/comments/1klf67z/tradingview_is_not_suitable_for_scalping/), 2025-05-13, score 161, 102 comments). **Replay is limited by plan**: "Essential users have access to 6 months of 1-minute data." ([TradingView help](https://www.tradingview.com/support/solutions/43000692816-how-much-data-is-available-for-bar-replay/), no date on page). TradingView itself admits "At times, our U.S. stock data might appear incomplete or slightly different from what you see on other platforms." ([TradingView help](https://www.tradingview.com/support/solutions/43000473924-why-might-my-us-stock-data-look-incorrect/), no date on page). | The feel: pan, zoom, crosshair that snaps to a candle, last-price line, back-to-live button. | Drawing tools, indicators, scripting, accounts, alerts. Too broad for one day. |
| **Lightweight Charts** (TradingView's free small library) | Small, fast, good looking, simple to start. Closest to what we are building. | **Lines are drawn across missing data**: "An option like connectGaps (guess default true to keep back compability) would be great." ([#699](https://github.com/tradingview/lightweight-charts/issues/699), opened 2021-02-11, still open, 13 comments, 4 thumbs-up); "where i draw ,i want to blank, not to join." ([#1042](https://github.com/tradingview/lightweight-charts/issues/1042), 2022-03-09, 4 comments). **Holes are squeezed shut**: a user needs "always N pixels = N amount of time" (part of a sentence, [#1426](https://github.com/tradingview/lightweight-charts/issues/1426), 2023-09-18, 6 comments, 3 reactions, labelled "working as intended"); "Currently, when you disconnect from a data source and reconnect later, the chart compresses the timeline to fit only the available data points, which makes it hard to see the actual time gaps that occurred." ([discussion #2032](https://github.com/tradingview/lightweight-charts/discussions/2032), 2025-12-19, 0 replies). Same confusion on Stack Overflow: "space used is more or less the same so the chart look strange" (part of a sentence, [question](https://stackoverflow.com/questions/62328580/tradingview-lightweight-charts-time-axis-strange-behaviour), 2020-06-11, viewed 4k times). **A late price is an error**: "Cannot update oldest data" (issue title, [#592](https://github.com/tradingview/lightweight-charts/issues/592), 2020-10-12, 14 comments). **No screen reader help built in**: "Please add screen reader support." ([#1440](https://github.com/tradingview/lightweight-charts/issues/1440), 2023-10-10, 6 comments, closed with advice to add it yourself). **Replay is do-it-yourself** ([#1518](https://github.com/tradingview/lightweight-charts/issues/1518), 2024-02-13, 4 comments; [#2054](https://github.com/tradingview/lightweight-charts/issues/2054), 2026-01-19, 2 comments). | Small size, canvas drawing, simple "set data, then update" shape. | Its rule that the chart knows nothing about the expected time between candles. We know it (one minute), so we can be honest about holes. |
| **Highcharts Stock** | Mature. Best-in-class accessibility add-on: text description, keyboard, data table ([docs](https://www.highcharts.com/docs/accessibility/accessibility-module)). | **Holes vanish by default**: "The first and third period of the above example are just "stitched together", the second period (missing data) isn't shown." ([#8670](https://github.com/highcharts/highcharts/issues/8670), 2018-07-24, 2 comments). **The fix is hard to find**: "I really looked into the documentation of gapSize and gapUnit and I did not managed to get it working." ([#13516](https://github.com/highcharts/highcharts/issues/13516), 2020-05-13, 6 comments, 1 reaction). Older still: "If two adjacent points are separated for more than 5 minutes I want to show a gap in the chart." ([Stack Overflow](https://stackoverflow.com/questions/30119238/show-gap-of-missing-data-with-highstock), 2015-05-08, viewed 2k times). | The idea that a chart should explain itself in words. A gap rule based on "longer than expected". | Big option tree, paid licence, many chart types. |
| **amCharts 5** | Polished stock chart with toolbar and grouping of candles when zoomed out. | **Speed with many candles**: "Hello, is there a way to reduce lag and increase performance for stock charts when handling large data?" ([#1686](https://github.com/amcharts/amcharts5/issues/1686), 2024-08-27, 5 comments). **Long-running live charts**: "However, after running for 10+ hours, a severe memory leak occurs." ([#2039](https://github.com/amcharts/amcharts5/issues/2039), 2026-04-21, 3 comments, closed 2026-06-15). | Building bigger candles from smaller ones when zoomed out. | Heavy object model, animations, toolbars. |
| **ECharts** | Huge range of chart types, good zoom slider, free. | **Candles on a real time axis**: "Huge gaps between groups of candlesticks." (a line in the bug report, [#18675](https://github.com/apache/echarts/issues/18675), 2023-05-28, still open, 10 comments, 4 reactions). **Showing gaps needs hand work**: "Be able to visualize gaps in charts without needing to specify nulls in the data, especially in Timeseries type charts and the interval can be given." ([#20289](https://github.com/apache/echarts/issues/20289), 2024-08-23, 6 comments, closed 2026-09-04). | Nothing structural. Confirms the gap pain is common. | General-purpose config, large download. |
| **uPlot** | Very fast and very small. Proof that plain canvas is enough ([Hacker News launch](https://news.ycombinator.com/item?id=23045207), 2020-05-01, 785 points, 102 comments). | **Two meanings for one empty value**: "I would like to migrate from dygraph to uPlot, but this is currently blocking." ([#1100](https://github.com/leeoniya/uPlot/issues/1100), 2025-10-19, 4 comments); "But I'm really stuck into this." ([#461](https://github.com/leeoniya/uPlot/issues/461), 2021-02-20, 3 comments). **Not usable without sight**: "Right now, at least the uPlot demo is inaccessible to screen reader users and only partially accessible to keyboard users." The author's reply: "i don't think this will ever be built into uPlot since the required code to make it actually good would be quite large." ([Hacker News](https://news.ycombinator.com/item?id=27442097), June 2021). Candles are an example add-on, not built in ([#98](https://github.com/leeoniya/uPlot/issues/98), 2020-01-23). | Speed mindset: draw only what is on screen. Keep "no data" and "nothing changed" as two different things. | Its bare look and do-it-yourself interaction. |
| **D3** | A toolbox, not a chart. Excellent maths for scales and tidy axis steps. Total freedom. | You build pan, zoom, crosshair and tooltips yourself, and drawing candles as page elements gets slow: "the svg becomes very laggy and unresponsive on zoom" (part of a sentence, [Scott Logic blog](https://blog.scottlogic.com/2016/03/18/d3fc-love-canvas.html), 2016-03-18). | The approach to tidy axis steps (1, 2, 5, 10...). | The library itself. We draw on canvas directly. |

**The pattern.** The same complaint shows up in four of the seven tools (Lightweight Charts, Highcharts Stock, ECharts, uPlot) and among TradingView's own users: when data is missing, the chart hides it, squeezes it shut or draws across it. No tool I read says *why* data is missing. That leaves users guessing, and on Reddit other users have to explain it to them.

## 2. The focused feature set we will build

| Feature | Why |
| --- | --- |
| Candles, line and area views | Candles are the expected view; line and area are the simple view for non-traders. |
| Pan, zoom, glide after a flick, pinch on touch | This is the "feel" every tool is judged on first. |
| Crosshair that snaps to the nearest candle, with open/high/low/close readout | People read exact numbers far more than they draw. |
| Time and price axes with tidy, evenly spaced steps | One user: "I am expecting the time intervals rendered in the Horizontal Time Scale to be consistent in both width and duration." ([LWC #1809](https://github.com/tradingview/lightweight-charts/issues/1809), 2025-02-12, 4 comments). |
| Last-price line | The one number everyone looks for. |
| Timeframe switching, bigger candles built from 1-minute ones | One data source, no reload, no mismatch between views. |
| Live updates with strict rules for duplicates, late prices, gaps and reconnects | This is exactly where Lightweight Charts leaves the work to the app ([#592](https://github.com/tradingview/lightweight-charts/issues/592); [#504](https://github.com/tradingview/lightweight-charts/issues/504), 2020-07-01, 7 comments). |
| Back-to-live button with a small feed status (live, delayed, reconnecting) | After scrolling back, one tap home; and feed trust is the loudest TradingView complaint found (section 3, row 5). |
| Clean shutdown (nothing left running or held in memory) | Leaks on long-running live charts are a real report ([amCharts #2039](https://github.com/amcharts/amcharts5/issues/2039)). |

Left out on purpose: drawing tools, indicators, multiple panes, order markers, themes editor, export. Each is a product of its own.

## 3. "Beyond TradingView" candidates

Scores are 1 (weak) to 5 (strong).

- **Pain**: is there real evidence people struggle?
- **20 sec**: can a judge see the point in 20 seconds?
- **Core**: does it live in the logic layer, not just the screen?
- **<1 h**: can it be built in under an hour on top of the baseline?

| # | Candidate | What it is | Pain | 20 sec | Core | <1 h | Total | Change from first pass |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | **Since here** | Tap any candle. See change, high, low, average and volume from that candle to now. It stays on the chart and keeps updating. | 4 | 5 | 5 | 5 | **19** | Pain up from 3 to 4: direct evidence found. |
| 2 | **Honest gaps** | Missing minutes are a marked empty band with a reason ("feed disconnected 2 min", "no trades"). Never joined, never squeezed shut. | 5 | 4 | 5 | 4 | **18** | Same score, more evidence. |
| 3 | **The chart describes itself** | A plain sentence ("Up 1.2% in the last hour, between 97,100 and 98,400, one gap at 14:02") plus the same facts as data, for people, screen readers and AI agents. | 4 | 4 | 5 | 3 | **16** | Same. |
| 4 | **Feed-health strip** | A thin strip showing delay, duplicates dropped and reconnects. | 4 | 3 | 5 | 4 | **16** | Pain up from 3 to 4. |
| 5 | **Replay** | Rewind and watch the chart rebuild candle by candle. | 4 | 5 | 4 | 2 | **15** | Build score down from 3 to 2: what people ask for is the hard version. |
| 6 | **Corrected-candle mark** | When a late price changes a candle that had already closed, the candle gets a small mark and says what changed. | 3 | 2 | 5 | 4 | **14** | Pain up from 2 to 3. |
| 7 | **Candles lined up to the market's opening time** (new) | Hourly candles start when the market opens, not on the clock hour. | 4 | 2 | 5 | 3 | **14** | New. |

### Evidence, candidate by candidate

**1. Since here.** The first pass had no user evidence. This pass found people asking for exactly this.

- "I am trying to get off Google Finance, and one feature I liked was being able to drag the cursor across the chart to get the percent change in a pop up box." ([Reddit](https://www.reddit.com/r/TradingView/comments/17ea2sy/is_there_a_way_to_display_the_percent_change/), 2023-10-23, score 4, 7 comments)
- "I want to plot percent change of the stock (say SPY) based on a day i selected." ([Reddit](https://www.reddit.com/r/TradingView/comments/urmv2h/calculating_percentage_change_from_a_specified/), 2022-05-17, score 0, 0 comments)
- "how do i leave the measure tool on the chart? when i use it, it disappears after i move the cursor away." ([Reddit](https://www.reddit.com/r/TradingView/comments/wg10no/how_do_i_leave_the_measure_tool_on_the_chart/), 2022-08-04, score 5, 12 comments)
- "I've seen a lot of requests for a percentage change indicator/tool that is NOT the ruler or price range tool that we already have." A user built a script so the number updates with the live price. ([Reddit](https://www.reddit.com/r/TradingView/comments/s18k9m/percentage_change_indicator/), 2022-01-11, score 4, 2 comments). On the same author's first post a reply says "Been searching for one like this for quite some time." ([Reddit](https://www.reddit.com/r/TradingView/comments/s0hxpn/percentage_change_tool/), 2022-01-10, score 8, 18 comments)
- "This would help me answer questions such as ‘the instrument was 10% higher 5 days ago’." ([Reddit](https://www.reddit.com/r/TradingView/comments/17ckdtk/percent_scale_relative_to_current_price/), 2023-10-20, score 2, 1 comment)
- "Percent change and percent change from a year ago is a must feature that tradingview should add. It makes a hige difference." ([Reddit](https://www.reddit.com/r/TradingView/comments/15d9a9c/percent_change_from_a_year_ago_feature/), 2023-07-30, score 3, 4 comments)
- "Calculate and report the amount of volume measured from any point A to point B." ([Reddit](https://www.reddit.com/r/TradingView/comments/k2o2u5/we_do_not_have_a_volume_measurement_tool_a_tool/), 2020-11-28, score 9, 9 comments; TradingView's own account replied asking what it should show)
- Not only TradingView. On another trading product: "is there a function to display % change from an anchor date" (part of a sentence, [Reddit r/thinkorswim](https://www.reddit.com/r/thinkorswim/comments/fnbv8k/change_from_anchor_date/), 2020-03-23, score 1, 2 comments). The answer was to write code.
- People have written their own add-ons to get it, for example "Percent % Change Since Specific Date / Time" ([TradingView script page](https://www.tradingview.com/script/XsbUGCbC-Percent-Change-Since-Specific-Date-Time/), 2024-11-19).
- TradingView's own tools need two placed points and do not follow the live price ([measure tool help](https://www.tradingview.com/support/solutions/43000537228-how-to-use-measure-tool-quickly/), [date and price range help](https://www.tradingview.com/support/solutions/43000516996-date-and-price-range-drawing-tools/)).

My read: no single thread is big (the largest has 18 comments). But the same ask comes back every year from 2020 to 2023, in several wordings, and people build workarounds. That is a steady, real need, not a loud one. The evidence also shapes the design: it must stay on the chart (the measure tool vanishes), it must update live (the range tool does not), and it should include volume.

**2. Honest gaps.** Library evidence is in the table in section 1 (Lightweight Charts #699, #1042, #1426, discussion #2032; Highcharts #8670, #13516; ECharts #20289; uPlot #1100; two Stack Overflow questions). New this pass, from TradingView's own users:

- "TradingView cuts times when no transactions have taken place off the chart." (a reply explaining it to a confused user, [Reddit](https://www.reddit.com/r/TradingView/comments/uh101m/missing_minute_candles/), 2022-05-02, score 6, 11 comments)
- "It's not missing data, you're looking at a 1min chart on a thinly traded asset." (a reply, [Reddit](https://www.reddit.com/r/TradingView/comments/m1j07g/why_are_my_charts_missing_data/), 2021-03-09, score 5, 15 comments)
- "Since today somehow there are gaps everywhere on OANDA." ([Reddit](https://www.reddit.com/r/TradingView/comments/1dt5byw/gaps_between_candles_on_oanda_charts/), 2024-07-01, score 13, 46 comments)
- "I'm done with the constant chart freezes, the disappearing drawings, missing candles and then those with HUGE gaps" (start of a longer sentence, [Reddit](https://www.reddit.com/r/TradingView/comments/1riuvq4/any_better_alternatives_to_tradingview/), 2026-03-02, score 84, 98 comments)

My read: users cannot tell "nobody traded" from "the feed broke". Those are the two reasons our gap band must name.

**3. The chart describes itself.**

- "Please add screen reader support." ([Lightweight Charts #1440](https://github.com/tradingview/lightweight-charts/issues/1440), 2023-10-10, 6 comments). The Lightweight Charts docs offer a tutorial, not a built-in ([docs](https://tradingview.github.io/lightweight-charts/tutorials/a11y/intro)).
- uPlot's author on building it in: "i don't think this will ever be built into uPlot since the required code to make it actually good would be quite large." ([Hacker News](https://news.ycombinator.com/item?id=27442097), June 2021)
- A blind investor: "Specifically, I'm looking for programs that read out loud prices of stocks and % gains." ([Reddit r/investing](https://www.reddit.com/r/investing/comments/o7pjth/looking_for_resources_for_visually_impaired/), 2021-06-25, score 22, 16 comments)
- A whole product now exists for this: "A trading and charting terminal you can use without seeing the screen." ([accessibletrader.com](https://accessibletrader.com/), no date on page)
- Fair note: Highcharts and TradingView's paid library already do this well. The gap is in the small free libraries.
- I found no opened page with users complaining that AI agents cannot read charts. That part of the idea is my read, not evidence.

**4. Feed-health strip.** The loudest complaints of the whole pass are here.

- "PAID Real-time data isn’t truly real-time." ([Reddit](https://www.reddit.com/r/TradingView/comments/1klf67z/tradingview_is_not_suitable_for_scalping/), 2025-05-13, score 161, 102 comments)
- "Charts show non-real-time data at times of increased volatility on the Binance exchange, which is why we lose money because your service shows us unreliable data." ([Reddit](https://www.reddit.com/r/TradingView/comments/135f20j/fix_the_charts_or_give_people_back_their/), 2023-05-02, score 100, 67 comments)
- "For many years now, even with paid data, there has existed a 2 second delay on 1min candles for US equites and candle patterns that do not match what is going through the tape." ([Reddit](https://www.reddit.com/r/TradingView/comments/v96ke6/delayed_data_and_incorrect_price_action_on_lower/), 2022-06-10, score 38, 32 comments)

My read: these people are angry at the data supplier. A chart cannot make a slow feed fast. It can only be honest that the feed is slow or broken. That honesty is the same story as honest gaps, so it belongs inside pick 2 as a small status, not as a third headline.

**5. Replay.** Demand is real and loud, but for a bigger thing than we can build.

- "This has been asked for multiple years." (a reply, [Reddit](https://www.reddit.com/r/TradingView/comments/xtgz3s/replay_mode_on_2_different_timeframes_at_the_same/), 2022-10-02, score 229, 57 comments). The ask is replay on two timeframes at once.
- "It's 2022 and they haven't implemented it." (a reply, [Reddit](https://www.reddit.com/r/TradingView/comments/htq88t/bar_replay_should_work_with_multiple_charts_layout/), posted 2020-07-18, score 80, 35 comments). Same ask.
- "Essential users have access to 6 months of 1-minute data." ([TradingView help](https://www.tradingview.com/support/solutions/43000692816-how-much-data-is-available-for-bar-replay/)). Replay depth depends on the paid plan.

My read: plain replay is already in TradingView. What users miss is replay across several charts at once, which is a multi-chart feature and well over an hour.

**6. Corrected-candle mark.**

- A user showed gaps appearing live and wrote: "EDIT: next day with a forced refresh of the broker data the gaps magically disappear as they didn't even exist in the first place!" (image caption in the post, [Reddit](https://www.reddit.com/r/TradingView/comments/1u4l0xa/warning_tradingview_chart_feed_vs_broker_feed/), 2026-06-13, score 41, 82 comments)
- Lightweight Charts cannot change a past candle without reloading everything ([#504](https://github.com/tradingview/lightweight-charts/issues/504), 2020-07-01, 7 comments).

My read: candles that change after the fact do upset people. But the mark is small and hard to show in 20 seconds.

**7. Candles lined up to the market's opening time (new).**

- "Tradingview users are getting a very different set of hourly candles and levels throughout the day than what a large portion of market participants are looking at with most other platforms." ([Reddit](https://www.reddit.com/r/TradingView/comments/ydn0xk/feature_request_fix_the_hourly_candlestick_charts/), 2022-10-26, score 82, 20 comments)

My read: real pain, but only for markets with opening hours (stocks). It is invisible in a short demo. Noted for later.

## 4. The picks

**Did the picks change? No. The same two, and the same reserve. What changed is how sure we are, and the order.**

**Pick 1: Since here.** (was pick 2)
It now has direct evidence: eight threads from 2020 to 2023 asking for it in plain words, plus people building their own workarounds.
It is also the fastest to show and to build, and the complaints tell us the design: it stays on the chart, it updates live, it includes volume.

**Pick 2: Honest gaps.** (was pick 1)
Still the widest evidence: four libraries, one request open since 2021, and TradingView users who cannot tell "no trades" from "feed broke".
Our live rules already know when and why data is missing, so the chart only has to show it; a small feed status (live, delayed, reconnecting) rides along.

The two show well together: tap a candle before a gap, and "since here" can say "includes 1 gap of 2 minutes".

**Reserve: The chart describes itself.**
Small free libraries do not do it, uPlot's author says he never will, and a blind investor asks for exactly "prices and % gains" read aloud.
It stays the reserve because good wording takes more than an hour; a short version (trend, range, gaps) is safe, and it can reuse the numbers from "since here".

**Why not the feed-health strip, when its complaints are the loudest.** The anger is at slow or wrong data from the supplier, which a chart cannot fix. The honest part (show delay and reconnects) is folded into pick 2.

**Why not replay.** The demand found is for replay across several charts at once. Plain replay is already in TradingView, so it is "paid there, free here", not "missing there". It also touches pan, zoom and live mode, so it is the riskiest to finish on time.

## 5. Limits of this research

- Time-boxed. For long threads, the post and the top replies were read, not every comment.
- Reddit is one community. It shows what people say out loud, not how many people feel it. Scores and comment counts are as of today, 13 December 2026.
- TradingView's full product has no public issue tracker. Its evidence is from Reddit and its own help pages. I did not find a public TradingView "ideas" board to read.
- The "since here" evidence is many small threads, not one big one.
- Two Reddit quotes for gaps come from replies, because the original posts were removed.
- The AI-agent part of "the chart describes itself" has no user evidence in this pass.
- The D3 speed claim rests on one 2016 test. The competitor article cited in the first pass was not re-read and has been dropped.
- Highcharts' sound feature and TradingView's "empty bars" setting were cited in the first pass. They were not re-read this pass, so they are not repeated here.
- No tool was installed and tried by hand. This is reading, not testing.
