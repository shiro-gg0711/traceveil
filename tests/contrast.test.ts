import { describe, expect, it } from 'vitest';
import { buildTokens } from '../src/compile/tokens.js';
import { blank, dominantColor } from '../src/core/image.js';
import type { CollectedPage } from '../src/core/schema.js';
import { runChecks } from '../src/critique/checks.js';
import { cssBackdrop, isLargeText, type textContrast } from '../src/critique/contrast.js';
import { analyzePage, buildDna } from '../src/extract/analyze/index.js';
import { referencePage, text } from './helpers.js';

const LONG = 'Every transaction is matched against the rules you already use in your books today.';
const dna = buildDna(referencePage(), { capturedAt: '2026-12-12T00:00:00.000Z', screenshotTiles: [] });
const tokens = buildTokens(dna);

function withText(p: Parameters<typeof text>[1], sampleBg?: Parameters<typeof textContrast>[1]) {
  const pg: CollectedPage = structuredClone(referencePage());
  pg.elements.push({ ...text(LONG, p), i: pg.elements.length });
  return runChecks({ page: pg, measured: analyzePage(pg), dna, tokens, sampleBg }).filter(
    (v) => v.check === 'a11y.contrast',
  );
}

describe('a11y.contrast', () => {
  it('composites translucent background layers over white', () => {
    expect(cssBackdrop([])).toEqual({ r: 255, g: 255, b: 255 });
    expect(cssBackdrop(['rgba(0, 0, 0, 0.5)', 'rgb(255, 255, 255)'])).toEqual({
      r: 127.5,
      g: 127.5,
      b: 127.5,
    });
  });

  it('uses WCAG large-text thresholds', () => {
    expect(isLargeText({ fontSize: 24, fontWeight: 400 })).toBe(true);
    expect(isLargeText({ fontSize: 19, fontWeight: 700 })).toBe(true);
    expect(isLargeText({ fontSize: 19, fontWeight: 400 })).toBe(false);
  });

  it('#777 on white (4.48:1) fails AA as an error for body text', () => {
    const v = withText({ color: 'rgb(119, 119, 119)' });
    expect(v).toHaveLength(1);
    expect(v[0]?.severity).toBe('error');
    expect(v[0]?.actual).toBe('4.48:1 (#777777 on #ffffff, css)');
    expect(v[0]?.fix).toContain('var(--color-text');
  });

  it('#767676 on white (4.54:1) passes', () => {
    expect(withText({ color: 'rgb(118, 118, 118)' })).toEqual([]);
  });

  it('large text passes at 3:1 and short UI text only warns', () => {
    expect(withText({ color: 'rgb(140, 140, 140)', fontSize: 24 })).toEqual([]);
    const short = withText({ color: 'rgb(170, 170, 170)', textLength: 8 });
    expect(short[0]?.severity).toBe('warn');
  });

  it('the screenshot sample overrides a failing CSS backdrop (text over positioned media)', () => {
    // White text over an absolutely positioned dark video: CSS sees white canvas.
    const white = { color: 'rgb(255, 255, 255)' };
    expect(withText(white)).toHaveLength(1);
    expect(withText(white, () => ({ r: 20, g: 20, b: 20 }))).toEqual([]);
  });

  it('background images are judged only by the screenshot', () => {
    const p = { color: 'rgb(255, 255, 255)', bgImage: true };
    expect(withText(p)).toEqual([]); // no screenshot → unknown, skipped
    const v = withText(p, () => ({ r: 230, g: 230, b: 230 }));
    expect(v[0]?.actual).toContain('screenshot');
  });

  it('dominantColor returns the backdrop, not the minority text strokes', () => {
    const img = blank(40, 20, [16, 32, 64]);
    for (let x = 5; x < 15; x++) {
      const i = (10 * 40 + x) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 255;
      img.data[i + 2] = 255;
    }
    expect(dominantColor(img, { x: 0, y: 0, w: 40, h: 20 })).toEqual({ r: 16, g: 32, b: 64 });
    expect(dominantColor(img, { x: 100, y: 0, w: 10, h: 10 })).toBeNull();
  });
});
