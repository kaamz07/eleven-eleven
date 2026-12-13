// The painter: the only thing a new platform (for example Flutter) has to write.
// All coordinates are in logical pixels; the painter handles screen sharpness.

export interface TextStyle {
  color: string;
  /** Font size in logical pixels. */
  size: number;
  align?: 'left' | 'center' | 'right';
  baseline?: 'top' | 'middle' | 'bottom';
  bold?: boolean;
}

export interface StrokeStyle {
  color: string;
  width?: number;
  /** Dash pattern, for example [4, 4]. */
  dash?: number[];
}

export interface Painter {
  /** Start a frame. Clears the surface to `background`. */
  begin(width: number, height: number, background: string): void;
  rect(x: number, y: number, w: number, h: number, fill: string): void;
  line(x1: number, y1: number, x2: number, y2: number, stroke: StrokeStyle): void;
  /** `points` is a flat list: x0, y0, x1, y1, ... */
  path(points: ArrayLike<number>, stroke: StrokeStyle | null, fill: string | null): void;
  text(text: string, x: number, y: number, style: TextStyle): void;
  measureText(text: string, size: number, bold?: boolean): number;
  /** Limit drawing to a rectangle until `unclip`. */
  clip(x: number, y: number, w: number, h: number): void;
  unclip(): void;
  end(): void;
}
