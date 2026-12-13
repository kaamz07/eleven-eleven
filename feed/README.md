# Feed relay

A small Cloudflare Worker that sits between the demo page and Twelve Data.

- The Twelve Data key is stored on the Worker as a secret. It is never in the browser or in this repository.
- One shared connection to Twelve Data, however many browsers are watching. It opens when the first browser connects and closes a minute after the last one leaves.
- Live address: https://eleven-eleven-feed.mohamedkamil2000.workers.dev

## Routes

| Route | What it returns |
|---|---|
| `GET /history?symbol=BTC/USD&count=1000&before=<ms>&interval=1min` | `{ symbol, interval, candles }`: candles of the asked length (`1min` by default, or `1h`, `1day`, straight from Twelve Data), oldest first, times in milliseconds (UTC). `before` asks for candles strictly older than that time. `count` is 1 to 5000. |
| `GET /live` (WebSocket) | Send `{"action":"subscribe","symbol":"BTC/USD"}`. Receive `{"type":"tick","symbol","time","price"}` for every raw price, and `{"type":"status","upstream":"live"}` when the relay's own connection changes. |
| `GET /symbols` | `{ symbols }`: each is `{ symbol, name, kind, always }`. `always` is true for markets that trade all week. |
| `GET /news?symbol=BTC/USD` | `{ symbol, items, fetchedAt }`: up to 20 headlines from the last 48 hours, newest first. Each item is `{ id, time, title, source, url }`, `time` in milliseconds. Shared for 3 minutes. If the news source is down: the last good list with `stale: true`, or `{ items: [], error }`. |
| `GET /health` | What the relay is doing: connection state, browsers connected, prices passed on. |

Symbols: 16 markets, listed by `GET /symbols`: crypto (`BTC/USD`, `ETH/USD`, `SOL/USD`, `XRP/USD`, `DOGE/USD`, `BNB/USD`), currencies (`EUR/USD`, `GBP/USD`, `USD/JPY`), gold (`XAU/USD`), stocks (`AAPL`, `NVDA`, `TSLA`, `MSFT`) and funds (`SPY`, `QQQ`). The relay asks Twelve Data only for the symbols some browser is watching, and stops asking when nobody is.

## News

Headlines come from [Context.dev](https://docs.context.dev/news/overview) News Search (`POST https://api.context.dev/v1/news/search`): a search for the exact word "Bitcoin" or "Ethereum", English only, published in the last 48 hours. The relay keeps only articles whose headline names the coin and whose publisher states a publish time, drops press releases and copies of the same story, and never guesses a time. The Context.dev key is a Worker secret.

## Deploy

```
cd feed
npx wrangler deploy
npx wrangler secret put TWELVE_DATA_API_KEY
npx wrangler secret put CONTEXT_DEV_API_KEY
```

Needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the shell.
