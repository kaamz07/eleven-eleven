// The canvas painter. The only file that knows how to draw. ~80 lines to rewrite for another platform.
import type { Fade, Painter, StrokeStyle, TextStyle } from './painter.ts';

export function createCanvasPainter(canvas: HTMLCanvasElement, fontFamily: string): Painter & { setFont(family: string): void } {
  const ctx = canvas.getContext('2d', { alpha: false })!;
  let dpr = 1, family = fontFamily, font = '';
  const widths = new Map<string, number>();
  /** Snap to whole device pixels so thin lines and candle edges stay sharp. */
  const snap = (v: number) => Math.round(v * dpr) / dpr;
  const setFont = (size: number, bold?: boolean) => {
    const f = (bold ? '600 ' : '') + size + 'px ' + family;
    if (f !== font) { ctx.font = f; font = f; }
  };
  const stroke = (s: StrokeStyle) => {
    ctx.strokeStyle = s.color; ctx.lineWidth = s.width ?? 1;
    ctx.setLineDash(s.dash ?? []);
  };
  return {
    setFont(f) { family = f; font = ''; widths.clear(); },
    begin(width, height, background) {
      dpr = canvas.width / Math.max(1, width);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      font = '';
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, width, height);
    },
    rect(x, y, w, h, fill) {
      const x1 = snap(x), y1 = snap(y);
      ctx.fillStyle = fill;
      ctx.fillRect(x1, y1, Math.max(1 / dpr, snap(x + w) - x1), Math.max(1 / dpr, snap(y + h) - y1));
    },
    line(x1, y1, x2, y2, s) {
      stroke(s);
      // A 1px straight line sits on the centre of a device pixel.
      const off = ((s.width ?? 1) * dpr) % 2 >= 1 ? 0.5 / dpr : 0;
      ctx.beginPath();
      if (x1 === x2) { const x = snap(x1) + off; ctx.moveTo(x, y1); ctx.lineTo(x, y2); }
      else if (y1 === y2) { const y = snap(y1) + off; ctx.moveTo(x1, y); ctx.lineTo(x2, y); }
      else { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
      ctx.stroke();
    },
    path(pts, s, fill, fade?: Fade) {
      if (pts.length < 4) return;
      ctx.beginPath();
      ctx.moveTo(pts[0]!, pts[1]!);
      for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i]!, pts[i + 1]!);
      if (fill) {
        ctx.closePath();
        if (fade) {
          const g = ctx.createLinearGradient(0, fade.y0, 0, fade.y1);
          g.addColorStop(0, fill); g.addColorStop(1, fade.to);
          ctx.fillStyle = g;
        } else ctx.fillStyle = fill;
        ctx.fill();
      }
      if (s) { ctx.lineJoin = 'round'; stroke(s); ctx.stroke(); }
    },
    circle(x, y, r, fill) {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832);
      ctx.fillStyle = fill; ctx.fill();
    },
    alpha(a) { ctx.globalAlpha = a; },
    text(text, x, y, st: TextStyle) {
      setFont(st.size, st.bold);
      ctx.fillStyle = st.color;
      ctx.textAlign = st.align ?? 'left';
      ctx.textBaseline = st.baseline ?? 'alphabetic';
      ctx.fillText(text, x, y);
    },
    measureText(text, size, bold) {
      const key = (bold ? 'b' : 'n') + size + text;
      let w = widths.get(key);
      if (w === undefined) {
        setFont(size, bold);
        w = ctx.measureText(text).width;
        if (widths.size > 2000) widths.clear();
        widths.set(key, w);
      }
      return w;
    },
    clip(x, y, w, h) { ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); },
    unclip() { ctx.restore(); font = ''; },
    end() {},
  };
}
