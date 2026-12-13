# Examples

Small proofs that the chart drops into a page without a framework. After `npm run build` they are in `site/examples/`; on the deployed site they are under `/examples/`.

| Example | What it shows |
| --- | --- |
| `plain.html` | The chart on a plain web page with one script tag and no build tools. |
| `typescript.html` + `typescript.ts` | The same chart written in TypeScript, using the library's own types and listening to its events. |
| `iframe.html` + `iframe-inner.html` | The chart running inside an embedded frame that can be resized, removed and put back. |
| `index.html` | A short page linking to the three examples. |

Every example loads real BTC/USD one-minute candles from the project's relay (no key needed) and passes each live price to `chart.update`. If the relay cannot be reached, the page says so and falls back to sample data: a made-up random walk that is the same on every load, with one made-up price a second.

To try them locally: `npm run dev`, then open `http://localhost:5173/examples/`.
