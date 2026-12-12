import { describe, expect, it } from 'vitest';
import {
  countHueGroups,
  deltaE2000,
  deltaEHex,
  extractCssColors,
  hexToRgb,
  isAccentHex,
  parseCssColor,
  rgbToHex,
  rgbToOklch,
} from '../src/core/color.js';

// Sharma, Wu & Dalal (2005), "The CIEDE2000 color-difference formula", Table 1.
const SHARMA: [number, number, number, number, number, number, number][] = [
  [50, 2.6772, -79.7751, 50, 0, -82.7485, 2.0425],
  [50, 3.1571, -77.2803, 50, 0, -82.7485, 2.8615],
  [50, 2.8361, -74.02, 50, 0, -82.7485, 3.4412],
  [50, 0, 0, 50, -1, 2, 2.3669],
  [50, 2.49, -0.001, 50, -2.49, 0.0009, 7.1792],
  [50, 2.5, 0, 73, 25, -18, 27.1492],
  [50, 2.5, 0, 50, 3.1736, 0.5854, 1.0],
  [60.2574, -34.0099, 36.2677, 60.4626, -34.1751, 39.4387, 1.2644],
  [63.0109, -31.0961, -5.8663, 62.8187, -29.7946, -4.0864, 1.263],
  [22.7233, 20.0904, -46.694, 23.0331, 14.973, -42.5619, 2.0373],
  [2.0776, 0.0795, -1.135, 0.9033, -0.0636, -0.5514, 0.9082],
];

describe('deltaE2000', () => {
  it.each(SHARMA)(
    'matches the Sharma reference pair (%f, %f, %f) → %f',
    (L1, a1, b1, L2, a2, b2, expected) => {
      expect(deltaE2000({ L: L1, a: a1, b: b1 }, { L: L2, a: a2, b: b2 })).toBeCloseTo(expected, 3);
      expect(deltaE2000({ L: L2, a: a2, b: b2 }, { L: L1, a: a1, b: b1 })).toBeCloseTo(expected, 3);
    },
  );

  it('is 0 for identical colors and large for black/white', () => {
    expect(deltaEHex('#336699', '#336699')).toBe(0);
    expect(deltaEHex('#000000', '#ffffff')).toBeGreaterThan(99);
  });
});

describe('parseCssColor', () => {
  it('parses computed-style syntaxes', () => {
    expect(parseCssColor('rgb(26, 26, 26)')).toEqual({ r: 26, g: 26, b: 26, a: 1 });
    expect(parseCssColor('rgba(0, 0, 0, 0.5)')).toEqual({ r: 0, g: 0, b: 0, a: 0.5 });
    expect(parseCssColor('rgb(10 20 30 / 50%)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseCssColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseCssColor('color(srgb 1 0 0)')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
  });
  it('parses oklab()/oklch() (Chromium returns them for modern color syntaxes)', () => {
    const white = parseCssColor('oklab(1 0 0)');
    expect(white && rgbToHex(white)).toBe('#ffffff');
    const c = parseCssColor('oklch(0.7 0.1 200 / 0.5)');
    expect(c?.a).toBe(0.5);
    const back = c && rgbToOklch(c);
    expect(back?.L).toBeCloseTo(0.7, 2);
    expect(back?.C).toBeCloseTo(0.1, 2);
    expect(back?.h).toBeCloseTo(200, 0);
  });
  it('returns null for transparent or unsupported values', () => {
    expect(parseCssColor('transparent')).toBeNull();
    expect(parseCssColor('lab(50 20 20)')).toBeNull();
  });
  it('extracts gradient stop colors', () => {
    const colors = extractCssColors('linear-gradient(135deg, rgb(124, 58, 237) 0%, rgb(99, 102, 241) 100%)');
    expect(colors.map(rgbToHex)).toEqual(['#7c3aed', '#6366f1']);
  });
});

describe('OKLCH helpers', () => {
  it('classifies accents by chroma', () => {
    expect(isAccentHex('#c2410c')).toBe(true);
    expect(isAccentHex('#4a4a48')).toBe(false);
  });
  it('puts violet in the 250-300deg hue band', () => {
    const { h } = rgbToOklch(hexToRgb('#7c3aed'));
    expect(h).toBeGreaterThan(250);
    expect(h).toBeLessThan(300);
  });
  it('counts hue groups circularly', () => {
    expect(countHueGroups([])).toBe(0);
    expect(countHueGroups([10, 15, 200])).toBe(2);
    expect(countHueGroups([355, 5])).toBe(1);
  });
});
