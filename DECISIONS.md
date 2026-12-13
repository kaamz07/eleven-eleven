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
