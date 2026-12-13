import { describe, expect, it } from 'vitest';
import {
  blank,
  crop,
  decodePng,
  encodePng,
  histogram,
  MAX_IMAGE_EDGE,
  sideBySide,
  tiles,
} from '../src/core/image.js';

describe('image helpers', () => {
  it('tiles a tall page into ≤ 1568px tiles', () => {
    const ts = tiles(blank(1440, 4000));
    expect(ts.map((t) => t.height)).toEqual([1568, 1568, 864]);
    for (const t of ts) expect(Math.max(t.width, t.height)).toBeLessThanOrEqual(MAX_IMAGE_EDGE);
  });

  it('side-by-side stays within the long-edge cap', () => {
    const img = sideBySide(blank(1440, 1568), blank(1440, 1568));
    expect(Math.max(img.width, img.height)).toBeLessThanOrEqual(MAX_IMAGE_EDGE);
    expect(img.width).toBe(720 + 8 + 720);
  });

  it('crops are clamped to the image and PNG round-trips', () => {
    const c = crop(blank(100, 100), { x: -10, y: 90, w: 50, h: 50 });
    expect([c.width, c.height]).toEqual([40, 10]);
    const back = decodePng(encodePng(c));
    expect([back.width, back.height]).toEqual([40, 10]);
  });

  it('histogram quantizes to 5 bits per channel', () => {
    const h = histogram(blank(10, 10, [255, 255, 255]), 1);
    expect(h).toEqual([{ hex: '#fcfcfc', count: 100 }]);
  });
});
