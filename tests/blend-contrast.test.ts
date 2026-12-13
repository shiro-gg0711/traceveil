import { describe, expect, it } from 'vitest';
import {
  adjustLightness,
  auditContrast,
  paletteTokenNames,
  pickLabel,
  ratioOf,
} from '../src/blend/contrast.js';
import { hexToRgb, rgbToOklch } from '../src/core/color.js';
import type { PaletteColor } from '../src/core/schema.js';

const c = (hex: string, role: PaletteColor['role'], areaRatio = 0.01): PaletteColor => ({
  hex,
  role,
  areaRatio,
  usageCount: 1,
});
const hue = (hex: string) => rgbToOklch(hexToRgb(hex)).h;

describe('adjustLightness', () => {
  it('reaches the minimum with the smallest lightness step and keeps the hue', () => {
    const r = adjustLightness('#009cea', '#ffffff', 4.5);
    expect(r.fallback).toBe(false);
    expect(ratioOf(r.hex, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(ratioOf(r.hex, '#ffffff')).toBeLessThan(4.7); // minimal, not pushed to black
    expect(Math.abs(hue(r.hex) - hue('#009cea'))).toBeLessThan(3);
  });

  it('keeps greys grey', () => {
    const r = adjustLightness('#838383', '#ffffff', 4.5);
    const { r: red, g, b } = hexToRgb(r.hex);
    expect(red).toBe(g);
    expect(g).toBe(b);
    expect(ratioOf(r.hex, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('lightens on dark backgrounds', () => {
    const r = adjustLightness('#3a3a5a', '#121212', 4.5);
    expect(ratioOf(r.hex, '#121212')).toBeGreaterThanOrEqual(4.5);
    expect(rgbToOklch(hexToRgb(r.hex)).L).toBeGreaterThan(rgbToOklch(hexToRgb('#3a3a5a')).L);
  });

  it('returns passing colors unchanged and falls back to black/white when unreachable', () => {
    expect(adjustLightness('#1a1a1a', '#ffffff', 4.5)).toEqual({ hex: '#1a1a1a', fallback: false });
    // Mid grey: neither direction reaches 21:1 except pure black; 22:1 is impossible.
    const r = adjustLightness('#777777', '#777777', 22);
    expect(r.fallback).toBe(true);
    expect(['#000000', '#ffffff']).toContain(r.hex);
  });
});

describe('auditContrast', () => {
  const palette = [
    c('#ffffff', 'background', 0.8),
    c('#2b2b2b', 'text-primary'),
    c('#838383', 'text-muted'), // 3.79:1 on white
    c('#e2f5ff', 'surface'),
    c('#474747', 'surface'), // inverse band
    c('#009cea', 'accent', 0.05), // white label fails, 3.02:1 on white
    c('#0bd99f', 'accent'), // 1.83:1 on white
  ];

  it('names pairs like tokens.css and treats dark surfaces as inverse', () => {
    expect(paletteTokenNames(palette)).toEqual([
      'background',
      'text-primary',
      'text-muted',
      'surface',
      'surface-2',
      'accent',
      'accent-2',
    ]);
    const { audit } = auditContrast(palette, 'strict');
    const ids = audit.pairs.map((p) => p.id);
    expect(ids).toContain('text-muted/surface');
    expect(ids).toContain('background/surface-2');
    expect(ids).not.toContain('text-primary/surface-2');
    expect(ids).toContain('on-accent/accent');
    expect(ids).toContain('accent-2/background');
  });

  it('strict: reports failures and changes nothing', () => {
    const { palette: out, audit } = auditContrast(palette, 'strict');
    expect(out.map((p) => p.hex)).toEqual(palette.map((p) => p.hex));
    expect(audit.adjustments).toEqual([]);
    const failing = audit.pairs.filter((p) => !p.ok).map((p) => p.id);
    expect(failing).toEqual(['text-muted/background', 'text-muted/surface', 'accent-2/background']);
    expect(audit.warnings).toHaveLength(3);
  });

  it('fix: every pair passes, one record per token, backgrounds untouched', () => {
    const { palette: out, audit } = auditContrast(palette, 'fix');
    expect(audit.pairs.every((p) => p.ok)).toBe(true);
    expect(audit.warnings).toEqual([]);
    expect(audit.adjustments.map((a) => a.token)).toEqual(['--color-text-muted', '--color-accent-2']);
    expect(audit.adjustments[0]).toMatchObject({
      from: '#838383',
      pair: 'text-muted/background, text-muted/surface',
    });
    expect(out[0]?.hex).toBe('#ffffff');
    expect(out[3]?.hex).toBe('#e2f5ff');
    expect(palette[2]?.hex).toBe('#838383'); // input not mutated
  });

  it('fix: darkens a mid-tone primary accent until its best label passes 4.5:1', () => {
    const { palette: out, audit } = auditContrast(
      [c('#ffffff', 'background', 0.9), c('#7a7a7a', 'text-primary'), c('#3d8bff', 'accent', 0.05)],
      'fix',
    );
    const label = audit.pairs.find((p) => p.id === 'on-accent/accent');
    expect(label?.ok).toBe(true);
    expect(out[2]?.hex).not.toBe('#3d8bff');
    expect(audit.pairs.every((p) => p.ok)).toBe(true);
  });

  it('works for dark-mode palettes', () => {
    const { audit } = auditContrast(
      [c('#0d1117', 'background', 0.9), c('#8b949e', 'text-primary'), c('#30363d', 'text-muted')],
      'fix',
    );
    expect(audit.pairs.every((p) => p.ok)).toBe(true);
    expect(audit.adjustments.map((a) => a.token)).toEqual(['--color-text-muted']);
  });

  it('warns when no background or text color exists', () => {
    expect(auditContrast([c('#123456', 'accent')], 'fix').audit.warnings[0]).toContain('no background');
    expect(auditContrast([c('#ffffff', 'background')], 'fix').audit.warnings[0]).toContain('no text');
  });
});

describe('pickLabel', () => {
  it('keeps a passing label, else picks the label whose fix keeps accent ≥ 3:1 on the background', () => {
    expect(pickLabel('#0b5cad', '#ffffff', ['#ffffff', '#2c3437'])).toBe('#ffffff');
    // #009cea: dark label is "best" (4.19:1) but lightening the accent breaks 3:1 on white → white label.
    expect(pickLabel('#009cea', '#ffffff', ['#ffffff', '#ffffff', '#2c3437'])).toBe('#ffffff');
  });

  it('auditContrast: cross-site accent on a light page passes both accent pairs', () => {
    const { audit } = auditContrast(
      [c('#ffffff', 'background', 0.9), c('#2c3437', 'text-primary'), c('#009cea', 'accent', 0.05)],
      'fix',
    );
    expect(audit.pairs.every((p) => p.ok)).toBe(true);
    expect(audit.pairs.find((p) => p.id === 'on-accent/accent')?.fg).toBe('background'); // #ffffff
  });
});
