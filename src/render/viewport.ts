import type { Camera } from './BoardView.ts';

export interface Viewport { w: number; h: number; px: number; py: number }

/** Небольшой запас вокруг экрана для сдвигов без новой отрисовки. На HiDPI ограничиваем его в физических пикселях. */
export function viewport(w: number, h: number, resolution: number, maxTexture: number): Viewport {
  const pad = (size: number) => Math.max(0, Math.floor(Math.min(size * 0.12, 180 / resolution, (maxTexture / resolution - size) / 2)));
  return { w, h, px: pad(w), py: pad(h) };
}

/** Отображение прошлого кадра в новой камере. Все четыре края экрана должны остаться внутри холста. */
export function frameTransform(v: Viewport, from: Camera, to: Camera): string | null {
  const k = to.zoom / from.zoom;
  if (k < 0.9 || k > 1.12) return null;
  const x = to.x - (from.x + v.px) * k;
  const y = to.y - (from.y + v.py) * k;
  if (x > 0 || y > 0 || x + (v.w + 2 * v.px) * k < v.w || y + (v.h + 2 * v.py) * k < v.h) return null;
  return `translate3d(${x}px,${y}px,0) scale(${k})`;
}
