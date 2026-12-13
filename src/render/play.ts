// Plays a scene (a flat list of instructions from the core) onto any painter.
import type { Cmd } from '../core/scene.ts';
import type { Painter } from './painter.ts';

export function play(cmds: readonly Cmd[], p: Painter): void {
  for (const c of cmds) {
    switch (c.k) {
      case 'rect': p.rect(c.x, c.y, c.w, c.h, c.fill); break;
      case 'line': p.line(c.x1, c.y1, c.x2, c.y2, c); break;
      case 'path': p.path(c.pts, c.stroke ? { color: c.stroke, width: c.width } : null, c.fill ?? null, c.fade); break;
      case 'circle': p.circle(c.x, c.y, c.r, c.fill); break;
      case 'alpha': p.alpha(c.a); break;
      case 'text': p.text(c.text, c.x, c.y, c); break;
      case 'clip': p.clip(c.x, c.y, c.w, c.h); break;
      case 'unclip': p.unclip(); break;
    }
  }
}
