// Миниатюра вложенной доски на её карточке: всё, что лежит внутри, уменьшенное под размер карточки.
// Рисуется 2D-холстом один раз (и заново, когда вложенная доска поменялась или карточку растянули),
// на доске это одна картинка — даже большая вложенная доска стоит как одно фото.
import type { BoardDoc, BoxItem, LineItem, ShapeKind } from '../model/types.ts';
import { isLine } from '../model/types.ts';
import { parseBoard } from '../format/board.ts';
import { decodePoints } from '../format/strokes.ts';
import { DEFAULT_STICKY, isDark } from '../format/colors.ts';
import { resolveLook } from '../model/look.ts';
import { layerFlags, layerOf } from '../model/layers.ts';
import { boardFolderOf, boardNameOf, BoardPaths } from '../model/paths.ts';
import { lineGeometry, type Rect, resolveAnchor, samplePath } from './geometry.ts';
import { fontFamily } from './fonts.ts';
import { vault } from '../io/vault.ts';

/** Самая длинная сторона холста миниатюры в пикселях: чётко на карточке, но не дорого по памяти. */
const MAX_PX = 1400;

/** Тексты вложенных досок: читаются по просьбе карточек, перечитываются, когда файл поменялся. */
export class BoardPreviews {
  private readonly docs = new Map<string, BoardDoc | null>();
  private readonly loading = new Set<string>();
  private readonly listeners = new Set<(path: string) => void>();

  onChange(fn: (path: string) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Доска уже прочитана: документ; null — прочитать не вышло (нет файла, испорчен); undefined — ещё не читали. */
  get(path: string): BoardDoc | null | undefined {
    return this.docs.get(path);
  }

  request(path: string): void {
    if (this.docs.has(path) || this.loading.has(path)) return;
    this.loading.add(path);
    vault
      .readText(path)
      .then((text) => parseBoard(text))
      .catch(() => null)
      .then((doc) => {
        this.loading.delete(path);
        this.docs.set(path, doc);
        for (const fn of this.listeners) fn(path);
      });
  }

  /** Файл доски поменялся (правка в другом окне, возврат из вложенной доски) — прочитать заново, если её показывают. */
  invalidate(path: string): void {
    if (!this.docs.has(path)) return;
    this.docs.delete(path);
    this.request(path);
  }

  /** Открыли другую доску — всё прочитать заново: пока были внутри вложенной, её могли поменять. */
  clear(): void {
    this.docs.clear();
  }
}

export interface PreviewImages {
  /** Уже загруженная картинка файла (путь от корня базы); нет — попросить загрузить. */
  bitmap(file: string): CanvasImageSource | null;
}

/** Нарисовать миниатюру доски `doc` (её файл — `path`) в холст размером с область карточки. Возвращает и файлы фото, что на ней. */
export function drawBoardPreview(doc: BoardDoc, path: string, area: { w: number; h: number }, images: PreviewImages): { canvas: HTMLCanvasElement; files: string[] } {
  const res = Math.min(2, MAX_PX / Math.max(area.w, area.h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(area.w * res));
  canvas.height = Math.max(1, Math.round(area.h * res));
  const c = canvas.getContext('2d')!;
  const bg = doc.background?.color ?? '#ffffff';
  c.fillStyle = bg;
  c.fillRect(0, 0, canvas.width, canvas.height);
  const files: string[] = [];

  const { hidden } = layerFlags(doc);
  const shown = doc.items.filter((i) => !hidden.has(layerOf(i))).map((i) => resolveLook(i, doc.styles));
  const boxes = new Map<string, BoxItem>();
  for (const i of shown) if (!isLine(i)) boxes.set(i.id, i);
  const rectOf = (id: string) => boxes.get(id);
  const lines = shown.filter(isLine).map((l) => ({ l, pts: linePoints(l, rectOf) })).filter((x) => x.pts.length > 1);

  // Границы содержимого — по ним подбирается масштаб.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes.values()) {
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y - (b.kind === 'frame' ? 24 : 0));
    x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
  }
  for (const { pts } of lines) for (const p of pts) {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  if (!Number.isFinite(x0)) {
    // Пустая доска — так и написать, а не показывать белое поле.
    c.fillStyle = isDark(bg) ? '#9a9a96' : '#a3a3a0';
    c.font = `${Math.round(Math.min(canvas.width, canvas.height) / 10)}px ${fontFamily(undefined)}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('пустая доска', canvas.width / 2, canvas.height / 2);
    return { canvas, files };
  }
  const margin = 0.05;
  const cw = x1 - x0, ch = y1 - y0;
  const k = Math.min((canvas.width * (1 - 2 * margin)) / Math.max(cw, 1), (canvas.height * (1 - 2 * margin)) / Math.max(ch, 1));
  const ox = (canvas.width - cw * k) / 2 - x0 * k, oy = (canvas.height - ch * k) / 2 - y0 * k;
  c.setTransform(k, 0, 0, k, ox, oy);
  /** Сколько пикселей холста в одной точке доски: мельче ~3 px текст не рисуем — его всё равно не прочесть. */
  const readable = (size: number) => size * k >= 3;
  const paths = new BoardPaths(boardFolderOf(path));

  // Рамки — фоном, остальное в порядке слоёв, линии — сверху, как на самой доске.
  const ordered = [...boxes.values()].sort((a, b) => Number(b.kind === 'frame') - Number(a.kind === 'frame'));
  for (const b of ordered) drawItem(c, b, k, readable, (file) => {
    const p = paths.toVault(file);
    files.push(p);
    return images.bitmap(p);
  });
  for (const { l, pts } of lines) {
    c.strokeStyle = l.color ?? '#5b5b5b';
    c.lineWidth = Math.max(l.width ?? 2, 1 / k);
    c.lineJoin = c.lineCap = 'round';
    c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
    c.stroke();
    if ((l.end ?? 'arrow') !== 'none') arrowHead(c, pts[pts.length - 2], pts[pts.length - 1], 8 + (l.width ?? 2) * 2.5);
    if ((l.start ?? 'none') !== 'none') arrowHead(c, pts[1], pts[0], 8 + (l.width ?? 2) * 2.5);
  }
  return { canvas, files };
}

function linePoints(l: LineItem, rectOf: (id: string) => Rect | undefined): { x: number; y: number }[] {
  const centre = (ep: LineItem['from']) => ('item' in ep ? (() => { const r = rectOf(ep.item); return r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : null; })() : ep);
  const ca = centre(l.from), cb = centre(l.to);
  if (!ca || !cb) return [];
  const a = resolveAnchor(l.from, cb, rectOf), b = resolveAnchor(l.to, ca, rectOf);
  return a && b ? samplePath(lineGeometry(a, b, l.path ?? 'straight'), 10) : [];
}

function arrowHead(c: CanvasRenderingContext2D, from: { x: number; y: number }, tip: { x: number; y: number }, size: number): void {
  const len = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const dx = (tip.x - from.x) / len, dy = (tip.y - from.y) / len;
  c.fillStyle = c.strokeStyle;
  c.beginPath();
  c.moveTo(tip.x, tip.y);
  c.lineTo(tip.x - dx * size - dy * size * 0.5, tip.y - dy * size + dx * size * 0.5);
  c.lineTo(tip.x - dx * size + dy * size * 0.5, tip.y - dy * size - dx * size * 0.5);
  c.closePath();
  c.fill();
}

function shapePath(c: CanvasRenderingContext2D, shape: ShapeKind, x: number, y: number, w: number, h: number): void {
  c.beginPath();
  const poly = (pts: number[]) => {
    for (let i = 0; i < pts.length; i += 2) (i ? c.lineTo(x + pts[i] * w, y + pts[i + 1] * h) : c.moveTo(x + pts[i] * w, y + pts[i + 1] * h));
    c.closePath();
  };
  switch (shape) {
    case 'ellipse': c.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); break;
    case 'round': c.roundRect(x, y, w, h, Math.min(w, h) * 0.2); break;
    case 'diamond': poly([0.5, 0, 1, 0.5, 0.5, 1, 0, 0.5]); break;
    case 'triangle': poly([0.5, 0, 1, 1, 0, 1]); break;
    case 'parallelogram': poly([0.2, 0, 1, 0, 0.8, 1, 0, 1]); break;
    case 'hexagon': poly([0.25, 0, 0.75, 0, 1, 0.5, 0.75, 1, 0.25, 1, 0, 0.5]); break;
    default: c.rect(x, y, w, h);
  }
}

const FIT_SIZES = [48, 40, 32, 28, 24, 20, 18, 16, 14, 12, 10, 8];

/** Крупнейший размер из FIT_SIZES, при котором каждое слово влезает по ширине, а все строки — по высоте. */
function fitSize(c: CanvasRenderingContext2D, s: string, w: number, h: number, font: (px: number) => string): number {
  const words = s.split(/\s+/);
  for (const size of FIT_SIZES) {
    c.font = font(size);
    if (words.some((word) => c.measureText(word).width > w)) continue;
    let lines = 0;
    for (const para of s.split('\n')) {
      let line = '';
      lines++;
      for (const word of para.split(/\s+/)) {
        const next = line ? `${line} ${word}` : word;
        if (c.measureText(next).width > w && line) {
          lines++;
          line = word;
        } else line = next;
      }
    }
    if (lines * size * 1.25 <= h) return size;
  }
  return FIT_SIZES[FIT_SIZES.length - 1];
}

/** Текст с переносом по ширине, обрезанный по высоте. */
function text(c: CanvasRenderingContext2D, s: string, x: number, y: number, w: number, h: number, size: number, opts: { color: string; align?: string; bold?: boolean; font?: string; vcenter?: boolean; fit?: boolean }): void {
  const clean = s.replace(/[*_`#>=~]|\[\[|\]\]/g, '').trim();
  if (!clean || w <= 0 || h <= 0) return;
  const font = (px: number) => `${opts.bold ? '700 ' : ''}${px}px ${fontFamily(opts.font)}`;
  // Стикер без своего размера шрифта — как на доске: самый крупный шрифт, при котором текст влезает целиком.
  if (opts.fit) size = fitSize(c, clean, w, h, font);
  c.font = font(size);
  c.fillStyle = opts.color;
  c.textBaseline = 'top';
  const lines: string[] = [];
  for (const para of clean.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (c.measureText(next).width > w && line) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
    if (lines.length * size * 1.25 > h) break;
  }
  const max = Math.max(1, Math.floor(h / (size * 1.25)));
  const shown = lines.slice(0, max);
  const total = shown.length * size * 1.25;
  let ty = opts.vcenter ? y + (h - total) / 2 : y;
  for (const l of shown) {
    const tw = c.measureText(l).width;
    const tx = opts.align === 'center' ? x + (w - tw) / 2 : opts.align === 'right' ? x + w - tw : x;
    c.fillText(l, tx, ty);
    ty += size * 1.25;
  }
}

function drawItem(c: CanvasRenderingContext2D, b: BoxItem, k: number, readable: (size: number) => boolean, image: (file: string) => CanvasImageSource | null): void {
  const { x, y, w, h } = b;
  const thin = 1 / k;
  const border = (fallback: string, width: number) => {
    const bw = b.borderWidth ?? width;
    if (bw <= 0) return;
    c.strokeStyle = b.borderColor ?? fallback;
    c.lineWidth = Math.max(bw, thin);
    c.stroke();
  };
  const ink = b.textColor ?? '#1f1f1f';
  switch (b.kind) {
    case 'frame': {
      c.beginPath();
      c.rect(x, y, w, h);
      if (!b.transparent) {
        c.fillStyle = b.color ?? '#ffffff';
        c.fill();
      }
      border('#d4d4d4', 1);
      if (b.title && readable(14)) text(c, b.title, x, y - 20, w, 18, 14, { color: '#8a8a86', bold: true });
      break;
    }
    case 'sticky': {
      const color = b.color ?? DEFAULT_STICKY;
      c.fillStyle = color;
      c.fillRect(x, y, w, h);
      const size = b.fontSize ?? 32;
      // Мелкий стикер издалека: подобранный шрифт всё равно не прочесть — не тратим время на подбор.
      if (readable(b.fontSize ?? 12)) text(c, b.text, x + 16, y + 16, w - 32, h - 32, size, { color: b.textColor ?? (isDark(color) ? '#ffffff' : '#1f1f1f'), align: b.align ?? 'center', vcenter: true, bold: b.bold, font: b.font, fit: b.fontSize === undefined });
      break;
    }
    case 'shape': {
      shapePath(c, b.shape, x, y, w, h);
      c.fillStyle = b.color ?? '#ffffff';
      c.fill();
      border('#1f1f1f', 2);
      const size = b.fontSize ?? 24;
      if (b.text && readable(size)) text(c, b.text, x + 10, y + 10, w - 20, h - 20, size, { color: ink, align: b.align ?? 'center', vcenter: true, bold: b.bold, font: b.font });
      break;
    }
    case 'text': {
      const size = b.fontSize ?? 18;
      if (readable(size)) text(c, b.text, x, y, w, h + size, size, { color: ink, align: b.align, bold: b.bold, font: b.font });
      else {
        c.fillStyle = '#c9c9c5';
        c.fillRect(x, y + h * 0.3, w, h * 0.4);
      }
      break;
    }
    case 'image': {
      const img = image(b.file);
      if (img) c.drawImage(img, x, y, w, h);
      else {
        c.fillStyle = '#e9e9e6';
        c.fillRect(x, y, w, h);
      }
      break;
    }
    case 'drawing': {
      const sx = b.vw ? w / b.vw : 1, sy = b.vh ? h / b.vh : 1;
      c.lineJoin = c.lineCap = 'round';
      for (const st of b.strokes) {
        const pts = decodePoints(st.pts);
        if (pts.length < 2) continue;
        c.globalAlpha = st.tool === 'marker' ? 0.4 : 1;
        c.strokeStyle = st.color;
        c.lineWidth = Math.max(st.size, thin);
        c.beginPath();
        pts.forEach((p, i) => (i ? c.lineTo(x + p.x * sx, y + p.y * sy) : c.moveTo(x + p.x * sx, y + p.y * sy)));
        c.stroke();
      }
      c.globalAlpha = 1;
      break;
    }
    default: {
      // Карточки: заметка, файл, ссылка, текстовая карточка, вложенная доска.
      c.beginPath();
      c.roundRect(x, y, w, h, 8);
      c.fillStyle = b.color ? mix(b.color, 0.85) : '#ffffff';
      c.fill();
      border(b.color ?? '#d4d4d4', 2);
      const title = b.kind === 'doc' || b.kind === 'file' ? b.file.split('/').pop()!.replace(/\.md$/i, '')
        : b.kind === 'link' ? (b.title ?? b.url)
        : b.kind === 'board' ? `▦ ${boardNameOf(b.file)}`
        : b.text;
      const size = b.kind === 'card' ? (b.fontSize ?? 16) : 15;
      if (title && readable(size)) text(c, title, x + 12, y + 12, w - 24, h - 24, size, { color: ink, bold: b.kind !== 'card', font: b.font });
    }
  }
}

/** Цвет, смешанный с белым: `amount` = 1 — белый. */
function mix(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const m = (v: number) => Math.round(v + (255 - v) * amount);
  return `rgb(${m((n >> 16) & 255)}, ${m((n >> 8) & 255)}, ${m(n & 255)})`;
}

