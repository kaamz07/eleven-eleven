# Moving Eleven Eleven to Flutter

The library is three layers. Only two small files know about the browser.

| Layer | Files | Lines | In Flutter |
|---|---|---|---|
| Core | `src/core/*.ts` | about 1,550 | Translate line for line to Dart. No browser calls to replace. |
| Painter | `src/render/painter.ts`, `play.ts` | 49 | Translate as is (an abstract class and one loop). |
| Canvas painter | `src/render/canvas.ts` | 72 | Rewrite on `dart:ui` `Canvas`. |
| Browser glue | `src/web/chart.ts` | about 370 | Rewrite as a widget. |

Proof the core is clean: `npx tsc -p tsconfig.core.json --noEmit` compiles `src/core` with no browser types available at all, and `npm test` runs it in plain Node.

## Core: TypeScript to Dart

| TypeScript | Dart |
|---|---|
| `Float64Array`, `Uint8Array` | `Float64List`, `Uint8List` from `dart:typed_data` |
| `interface` with plain fields | `class` with `final` fields |
| Union of string literals (`'applied' \| 'merged'`) | `enum` |
| `Cmd` union with a `k` field | `sealed class Cmd` with one subclass per kind |
| Functions that take state and return new state (`state.ts`) | Same; `copyWith` instead of object spread |
| `Math.*` | `dart:math` |
| `Date` | Not used by the core. Times are numbers in ms; the calendar maths is in `scale.ts` |
| Text width | Passed in as a function, so the core never measures text itself |

## The painter: eleven methods

| `Painter` | `dart:ui` |
|---|---|
| `begin(w, h, background)` | `canvas.drawRect(Offset.zero & size, Paint()..color = background)` |
| `rect` | `canvas.drawRect` |
| `line` (with optional dashes) | `canvas.drawLine`; dashes by stepping along the line or with `Path` + `PathMetric` |
| `path(points, stroke, fill, fade?)` | `Path()..moveTo..lineTo`, then `canvas.drawPath`; `fade` is a `LinearGradient` shader on the fill paint |
| `circle` | `canvas.drawCircle` |
| `alpha(a)` | keep `a` and apply it to each paint's colour with `withOpacity` |
| `text` | `TextPainter(text: TextSpan(...))..layout()..paint(canvas, offset)`, offset by alignment |
| `measureText` | `TextPainter..layout()` then `.width` (cache by string) |
| `clip` / `unclip` | `canvas.save(); canvas.clipRect(...)` / `canvas.restore()` |
| `end` | nothing |

## Browser glue to a widget

| Browser (`src/web/chart.ts`) | Flutter |
|---|---|
| `<canvas>` and device pixel ratio | `CustomPaint` with a `CustomPainter` (Flutter handles pixel ratio) |
| `ResizeObserver` | `LayoutBuilder` |
| `requestAnimationFrame` when something changed | A `ChangeNotifier` passed as `repaint:` to the `CustomPainter` |
| Pointer drag, pinch | `GestureDetector` `onScaleStart / onScaleUpdate / onScaleEnd` (covers both) |
| Wheel | `Listener.onPointerSignal` with `PointerScrollEvent` |
| Mouse hover crosshair | `MouseRegion.onHover`; on touch, `onLongPressMoveUpdate` |
| Tap to anchor "Since here" | `onTapUp` |
| Glide after a flick | `Ticker` calling `momentumStep` from the core each frame |
| Keyboard (arrows, +, -, Enter, Esc, L) | `Focus` + `onKeyEvent`, or `Shortcuts` and `Actions` |
| Easing (price scale, slide, fade, pulse) | the same `Ticker`; the eased values are plain numbers handed to the scene builder |
| `destroy()` | `State.dispose()` |
| `aria-label` from `describe()` | `Semantics(label: ...)` |

## Order of work

1. Translate `types`, `store`, `rules`, `timeframe`, `scale` and port `test/core.test.ts` with them. The tests are the safety net.
2. Translate `state`, `since`, `describe`, `scene`, `engine`.
3. Write the `dart:ui` painter and a `CustomPaint` that plays one scene. A static chart appears.
4. Add gestures, calling the same `panBy`, `zoomAt`, `setCrosshair`, `setAnchor` the browser glue calls.

## What was not done

No Dart code has been written or run. This is a mapping, checked against the Flutter API by reading, not by building.
