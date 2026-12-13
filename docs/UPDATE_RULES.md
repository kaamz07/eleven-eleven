# Update rules

Every call to `chart.update(event)` goes through these rules (`src/core/rules.ts`) and returns exactly one outcome. The demo counts them on screen; `chart.getStats().outcomes` has the same numbers.

"Newest candle" means the candle with the latest start time in memory. "Candle time" is the event time rounded down to the minute.

## Price events (`type: 'tick'`)

Checked in this order; the first match wins.

| # | Situation | What the chart does | Outcome |
|---|---|---|---|
| 1 | Time or price is not a real number, or price is zero or negative | Nothing | `ignored-invalid` |
| 2 | Candle time is older than the oldest candle kept | Nothing; counted | `dropped-too-old` |
| 3 | The event has an `id` already seen | Nothing | `ignored-duplicate` |
| 4 | No `id`; same time as the candle's newest price **and** same price as its close | Nothing (it would change nothing) | `ignored-duplicate` |
| 5 | No `id`; time older than the candle's newest price, and this exact time and price were already taken in | Nothing | `ignored-duplicate` |
| 6 | Newest candle; time is the same as or newer than its newest price | High and low widen if needed; **close becomes this price** | `applied` |
| 7 | Newest candle; time is older than its newest price | High and low widen if needed; close does **not** change | `merged` |
| 8 | An older candle that was built from live prices | As 6 or 7 within that candle | `merged` |
| 9 | An older candle that came from server history | High and low widen if needed; close never changes | `merged` |
| 10 | The minute right after the newest candle | A new candle starts: open, high, low and close all equal this price | `applied` |
| 11 | A minute further ahead, skipping one or more | A new candle starts; the skipped minutes are recorded as a gap with a reason. No candles are invented | `gap-opened` |
| 12 | A minute inside an existing gap | A real candle is added there; the gap shrinks or splits | `merged` |

Why rule 4 looks at the close: Twelve Data stamps every live price to the start of its minute, so many different prices share one time. A price that returns to an earlier value in the same minute is real news and is applied; only an immediate exact repeat is a duplicate. Feeds that give each event an `id` get exact duplicate detection through rule 3.

## Whole candles (`type: 'candle'`)

| Situation | What the chart does | Outcome |
|---|---|---|
| Not a valid candle (missing numbers, high below low, and so on) | Nothing | `ignored-invalid` |
| Older than everything kept | Nothing | `dropped-too-old` |
| Identical to the stored candle | Nothing | `ignored-duplicate` |
| Same time as the newest candle, or the next minute | Stored as given | `applied` |
| An older candle | Replaced | `merged` |
| Skips one or more minutes | Stored; gap recorded | `gap-opened` |

## Server history after a reconnect (`type: 'reconcile'`)

| Situation | What the chart does | Outcome |
|---|---|---|
| No usable candles | Nothing | `ignored-invalid` |
| Otherwise | Inside the span the server sent, every locally built candle is removed and the server's candles take their place. Gaps the server has data for close. One exception: if the newest candle is still forming and was built live, it keeps its live close, and its high and low become the wider of the two | `reconciled` (with `replaced` = number of candles) |

## Feed status (`type: 'status'`)

`live`, `delayed`, `reconnecting`, `offline`, `connecting`. No data changes. The chart remembers when the feed was down, so a gap that overlaps a disconnect is labelled "feed disconnected". Outcome: `status`.

## Gap reasons

| Reason | Shown as | When |
|---|---|---|
| `disconnect` | "feed disconnected" | The missing minutes overlap a time the feed was reported down |
| `feed-gap` | "no prices received" | The feed was up but sent nothing |
| `history-gap` | "missing in history" | The hole was already in the loaded history |

## Memory

Candles live in fixed-size number columns (20,000 by default). When full, the oldest candle is dropped for each new one, and counted in `getStats().evicted`. The columns never grow.

## What never happens

- A candle is never invented for a minute with no data.
- A line or area is never drawn across a gap.
- A late price never moves a close.
- An ignored event never causes a redraw.
