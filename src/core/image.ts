// PNG helpers on raw RGBA buffers (pngjs). Pure apart from encode/decode.
import { PNG } from 'pngjs';
import type { PixelBin, Rect } from './schema.js';

export interface Img {
  width: number;
  height: number;
  data: Buffer; // RGBA
}

/** Long-edge cap so images are not downscaled when read by Claude. */
export const MAX_IMAGE_EDGE = 1568;

export const decodePng = (buf: Buffer): Img => {
  const p = PNG.sync.read(buf);
  return { width: p.width, height: p.height, data: p.data };
};

export const encodePng = (img: Img): Buffer => {
  const p = new PNG({ width: img.width, height: img.height });
  img.data.copy(p.data);
  return PNG.sync.write(p);
};

export function blank(width: number, height: number, rgb = [255, 255, 255]): Img {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0] ?? 255;
    data[i + 1] = rgb[1] ?? 255;
    data[i + 2] = rgb[2] ?? 255;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

export function crop(img: Img, r: Rect): Img {
  const x0 = Math.max(0, Math.floor(r.x));
  const y0 = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(img.width, Math.ceil(r.x + r.w));
  const y1 = Math.min(img.height, Math.ceil(r.y + r.h));
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const out = blank(w, h);
  for (let y = 0; y < h && y0 + y < img.height; y++) {
    const src = ((y0 + y) * img.width + x0) * 4;
    img.data.copy(out.data, y * w * 4, src, src + Math.min(w, img.width - x0) * 4);
  }
  return out;
}

/** 2× box-filter downscale. */
export function half(img: Img): Img {
  const w = Math.max(1, Math.floor(img.width / 2));
  const h = Math.max(1, Math.floor(img.height / 2));
  const out = blank(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 4; c++) {
        let s = 0;
        for (const [dx, dy] of [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ] as const) {
          const sx = Math.min(img.width - 1, 2 * x + dx);
          const syy = Math.min(img.height - 1, 2 * y + dy);
          s += img.data[(syy * img.width + sx) * 4 + c] ?? 0;
        }
        out.data[(y * w + x) * 4 + c] = Math.round(s / 4);
      }
    }
  }
  return out;
}

/** Halve until the long edge fits `max`. */
export function fitLongEdge(img: Img, max = MAX_IMAGE_EDGE): Img {
  let cur = img;
  while (Math.max(cur.width, cur.height) > max) cur = half(cur);
  return cur;
}

/** Halve until the width fits `max` (for tiling tall pages). */
export function fitWidth(img: Img, max = MAX_IMAGE_EDGE): Img {
  let cur = img;
  while (cur.width > max) cur = half(cur);
  return cur;
}

export function paste(dst: Img, src: Img, x: number, y: number): void {
  for (let row = 0; row < src.height; row++) {
    const dy = y + row;
    if (dy < 0 || dy >= dst.height) continue;
    const w = Math.min(src.width, dst.width - x);
    if (w <= 0) continue;
    src.data.copy(dst.data, (dy * dst.width + x) * 4, row * src.width * 4, (row * src.width + w) * 4);
  }
}

/** Vertical tiles, each ≤ `tileHeight` tall (width must already be ≤ MAX_IMAGE_EDGE). */
export function tiles(img: Img, tileHeight = MAX_IMAGE_EDGE, maxTiles = 12): Img[] {
  const out: Img[] = [];
  for (let y = 0; y < img.height && out.length < maxTiles; y += tileHeight) {
    out.push(crop(img, { x: 0, y, w: img.width, h: Math.min(tileHeight, img.height - y) }));
  }
  return out;
}

/** left | gap | right at 50% scale so the result stays ≤ MAX_IMAGE_EDGE. */
export function sideBySide(left: Img | null, right: Img, gap = 8): Img {
  const l = left ? half(left) : null;
  const r = half(right);
  const lw = l?.width ?? r.width;
  const out = blank(lw + gap + r.width, Math.max(l?.height ?? 0, r.height), [200, 200, 200]);
  if (l) paste(out, l, 0, 0);
  paste(out, r, lw + gap, 0);
  return fitLongEdge(out);
}

export function strokeRect(img: Img, r: Rect, width = 2, rgb = [230, 0, 0]): void {
  const set = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
    const i = (y * img.width + x) * 4;
    img.data[i] = rgb[0] ?? 0;
    img.data[i + 1] = rgb[1] ?? 0;
    img.data[i + 2] = rgb[2] ?? 0;
    img.data[i + 3] = 255;
  };
  const x0 = Math.round(r.x);
  const y0 = Math.round(r.y);
  const x1 = Math.round(r.x + r.w) - 1;
  const y1 = Math.round(r.y + r.h) - 1;
  for (let t = 0; t < width; t++) {
    for (let x = x0; x <= x1; x++) {
      set(x, y0 + t);
      set(x, y1 - t);
    }
    for (let y = y0; y <= y1; y++) {
      set(x0 + t, y);
      set(x1 - t, y);
    }
  }
}

/**
 * Quantized color histogram (5 bits per channel, sampled every `stride` px).
 * Bins below `minShare` of samples are dropped. Sorted by count desc, then hex.
 */
export function histogram(img: Img, stride = 2, minShare = 0.00002): PixelBin[] {
  const counts = new Map<number, number>();
  let total = 0;
  for (let y = 0; y < img.height; y += stride) {
    for (let x = 0; x < img.width; x += stride) {
      const i = (y * img.width + x) * 4;
      const key =
        (((img.data[i] ?? 0) >> 3) << 10) |
        (((img.data[i + 1] ?? 0) >> 3) << 5) |
        ((img.data[i + 2] ?? 0) >> 3);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      total++;
    }
  }
  const out: PixelBin[] = [];
  for (const [key, count] of counts) {
    if (count < total * minShare) continue;
    const ch = (v: number) => ((v << 3) | 4).toString(16).padStart(2, '0');
    out.push({ hex: `#${ch((key >> 10) & 31)}${ch((key >> 5) & 31)}${ch(key & 31)}`, count });
  }
  return out.sort((a, b) => b.count - a.count || a.hex.localeCompare(b.hex));
}

/**
 * Most frequent color inside `r` (5-bit-per-channel bins, averaged within the winning bin), or null
 * when the rect is outside the image. Text strokes are a minority of a text box, so this is the
 * backdrop the text is drawn on (also over photos, gradients and video frames).
 */
export function dominantColor(img: Img, r: Rect): { r: number; g: number; b: number } | null {
  const x0 = Math.max(0, Math.floor(r.x));
  const y0 = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(img.width, Math.ceil(r.x + r.w));
  const y1 = Math.min(img.height, Math.ceil(r.y + r.h));
  if (x1 <= x0 || y1 <= y0) return null;
  const bins = new Map<number, [number, number, number, number]>();
  const stride = (x1 - x0) * (y1 - y0) > 40_000 ? 2 : 1;
  for (let y = y0; y < y1; y += stride) {
    for (let x = x0; x < x1; x += stride) {
      const i = (y * img.width + x) * 4;
      const [cr, cg, cb] = [img.data[i] ?? 0, img.data[i + 1] ?? 0, img.data[i + 2] ?? 0];
      const key = ((cr >> 3) << 10) | ((cg >> 3) << 5) | (cb >> 3);
      const bin = bins.get(key) ?? [0, 0, 0, 0];
      bin[0] += cr;
      bin[1] += cg;
      bin[2] += cb;
      bin[3]++;
      bins.set(key, bin);
    }
  }
  let best: [number, number, number, number] | null = null;
  // Ties resolve to the lowest bin key so the result is deterministic.
  for (const [, bin] of [...bins].sort((a, b) => a[0] - b[0])) {
    if (!best || bin[3] > best[3]) best = bin;
  }
  if (!best) return null;
  return {
    r: Math.round(best[0] / best[3]),
    g: Math.round(best[1] / best[3]),
    b: Math.round(best[2] / best[3]),
  };
}
