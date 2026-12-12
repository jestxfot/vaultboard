import type { Camera } from './BoardView.ts';

export interface Viewport { w: number; h: number; px: number; py: number }

/** Небольшой запас вокруг экрана для сдвигов без новой отрисовки. На HiDPI ограничиваем его в физических пикселях. */
export function viewport(w: number, h: number, resolution: number, maxTexture: number): Viewport {
  const pad = (size: number) => Math.max(0, Math.floor(Math.min(size * 0.12, 180 / resolution, (maxTexture / resolution - size) / 2)));
  return { w, h, px: pad(w), py: pad(h) };
}

/** Отображение прошлого кадра в новой камере. Все четыре края экрана должны остаться внутри холста. */
export function frameTransform(v: Viewport, from: Camera, to: Camera, origin = { x: v.px, y: v.py }): string | null {
  const k = to.zoom / from.zoom;
  if (k < 0.81 || k > 1.22) return null;
  const x = to.x - (from.x + origin.x) * k;
  const y = to.y - (from.y + origin.y) * k;
  if (x > 0 || y > 0 || x + (v.w + 2 * v.px) * k < v.w || y + (v.h + 2 * v.py) * k < v.h) return null;
  return `translate3d(${x}px,${y}px,0) scale(${k})`;
}

/** При равномерном сдвиге оставляем больше места перед камерой. При зуме и в покое поля симметричны. */
export function frameOrigin(v: Viewport, previous: Camera | null, camera: Camera) {
  const offset = (pad: number, delta: number) =>
    pad + (Math.abs(delta) >= pad * 0.6 ? Math.sign(delta) * Math.floor(pad * 0.8) : 0);
  if (!previous || previous.zoom !== camera.zoom) return { x: v.px, y: v.py };
  return { x: offset(v.px, camera.x - previous.x), y: offset(v.py, camera.y - previous.y) };
}
