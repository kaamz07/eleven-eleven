# Examples

Small proofs that the chart drops into a page without a framework. After `npm run build` they are in `site/examples/`; on the deployed site they are under `/examples/`.

| Example | What it shows |
| --- | --- |
| `plain.html` | The chart on a plain web page with one script tag and no build tools. |
| `typescript.html` + `typescript.ts` | The same chart written in TypeScript, using the library's own types and listening to its events. |
| `iframe.html` + `iframe-inner.html` | The chart running inside an embedded frame that can be resized, removed and put back. |
| `index.html` | A short page linking to the three examples. |

Every example uses sample data: a made-up random walk that is the same on every load, labelled as such on the page. Each one also sends one live price a second through `chart.update` to prove the live path.

To try them locally: `npm run dev`, then open `http://localhost:5173/examples/`.
