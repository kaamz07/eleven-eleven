# Feed relay

A small Cloudflare Worker that sits between the demo page and Twelve Data.

- The Twelve Data key is stored on the Worker as a secret. It is never in the browser or in this repository.
- One shared connection to Twelve Data, however many browsers are watching. It opens when the first browser connects and closes a minute after the last one leaves.
- Live address: https://eleven-eleven-feed.mohamedkamil2000.workers.dev

## Routes

| Route | What it returns |
|---|---|
| `GET /history?symbol=BTC/USD&count=1000&before=<ms>` | `{ symbol, candles }`: one-minute candles, oldest first, times in milliseconds (UTC). `before` asks for candles strictly older than that time. `count` is 1 to 5000. |
| `GET /live` (WebSocket) | Send `{"action":"subscribe","symbol":"BTC/USD"}`. Receive `{"type":"tick","symbol","time","price"}` for every raw price, and `{"type":"status","upstream":"live"}` when the relay's own connection changes. |
| `GET /health` | What the relay is doing: connection state, browsers connected, prices passed on. |

Symbols: `BTC/USD` and `ETH/USD`.

## Deploy

```
cd feed
npx wrangler deploy
npx wrangler secret put TWELVE_DATA_API_KEY
```

Needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the shell.
