import { describe, expect, it } from 'vitest';
import { DesignDna } from '../src/core/schema.js';
import { analyzeColor } from '../src/extract/analyze/color.js';
import { analyzePage, buildDna } from '../src/extract/analyze/index.js';
import { normalizeShadow } from '../src/extract/analyze/shape.js';
import { deriveAntiSlop } from '../src/extract/analyze/slop.js';
import { analyzeSpacing } from '../src/extract/analyze/spacing.js';
import { analyzeTypography } from '../src/extract/analyze/typography.js';
import { el, page, referencePage, text } from './helpers.js';

const meta = { capturedAt: '2026-12-12T00:00:00.000Z', screenshotTiles: ['shots/ref-01.png'] };

describe('analyzers', () => {
  it('typography: body, h1, jump ratio, scale, line-height normal → 1.2', () => {
    const t = analyzeTypography(referencePage());
    expect(t.bodySize).toBe(16);
    expect(t.h1Size).toBe(64);
    expect(t.jumpRatio).toBe(4);
    expect(t.scale).toEqual([14, 16, 40, 64]);
    expect(t.families).toEqual([{ family: 'Source Serif Pro', role: 'body', usageRatio: 1 }]);
    expect(t.headingLetterSpacingEm).toBe(-0.01); // median of h1 (-0.02em) and h2 (0)
    const normal = analyzeTypography(page([text('x'.repeat(30), { lineHeight: null })]));
    expect(normal.lineHeight.body).toBe(1.2);
  });

  it('spacing: base unit 8 and on-grid ratio; hairlines ignored', () => {
    const s = analyzeSpacing(referencePage());
    expect(s.baseUnit).toBe(8);
    expect(s.onGridRatio).toBe(1);
    expect(s.scale).toContain(96);
    const hair = analyzeSpacing(page([el({ margin: [1, 2, 0, 0], padding: [8, 8, 8, 8] })]));
    expect(hair.onGridRatio).toBe(1);
  });

  it('color: palette from CSS usage, roles and pixel area ratios', () => {
    const c = analyzeColor(referencePage());
    const byHex = Object.fromEntries(c.palette.map((p) => [p.hex, p]));
    expect(byHex['#fbfaf7']?.role).toBe('background');
    expect(byHex['#1a1a1a']?.role).toBe('text-primary');
    expect(byHex['#4a4a48']?.role).toBe('text-muted');
    expect(byHex['#c2410c']?.role).toBe('accent');
    expect(byHex['#d9d6cf']?.role).toBe('border');
    expect(byHex['#fbfaf7']?.areaRatio).toBeGreaterThan(0.9);
    expect(c.accentHueCount).toBe(1);
    expect(c.accentAreaRatio).toBeCloseTo(40 / 9640, 3);
    expect(c.palette.length).toBeLessThanOrEqual(12);
  });

  it('color: colors beyond the 12-color palette go to allowedColors (not tokenized)', () => {
    // Badge links: each color used twice by links, so the small-accent filter keeps them ranked.
    const extra = Array.from({ length: 15 }, (_, i) =>
      text(`badge ${i}`, { tag: 'a', color: `rgb(${20 + i * 15}, ${200 - i * 12}, ${(i * 37) % 255})` }),
    ).flatMap((e) => [e, { ...e }]);
    const c = analyzeColor(page([...referencePage().elements, ...extra]));
    expect(c.palette).toHaveLength(12);
    expect(c.allowedColors.length).toBeGreaterThan(0);
    const all = [...c.palette, ...c.allowedColors].map((p) => p.hex);
    expect(new Set(all).size).toBe(all.length);
  });

  it('buildDna produces a schema-valid DNA with every default Anti-Slop rule', () => {
    const dna = buildDna(referencePage(), meta);
    expect(DesignDna.safeParse(dna).success).toBe(true);
    expect(dna.antiSlop.map((a) => a.id)).toEqual([
      'slop.gradient-purple',
      'slop.radius-uniform',
      'slop.center-everything',
      'slop.shadow-soup',
      'slop.flat-hierarchy',
      'slop.emoji-icons',
      'slop.default-font',
    ]);
    expect(dna.notes).toEqual([]);
  });

  it('drops an Anti-Slop default the reference itself violates, with a note', () => {
    const ref = referencePage();
    for (const e of ref.elements) if (e.textLength > 0) e.fontFamily = 'Inter, sans-serif';
    const { antiSlop, notes } = deriveAntiSlop(analyzePage(ref));
    expect(antiSlop.some((a) => a.id === 'slop.default-font')).toBe(false);
    expect(notes[0]).toMatch(/^slop\.default-font dropped/);
  });
});

describe('normalizeShadow', () => {
  it('drops transparent placeholder layers', () => {
    expect(normalizeShadow('rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgba(0, 0, 0, 0) 0px 0px 0px 0px')).toBe(
      'none',
    );
    expect(
      normalizeShadow('rgba(0, 0, 0, 0) 0px 0px 0px 0px, rgb(233, 237, 240) 0px 0px 0px 1px inset'),
    ).toBe('rgb(233, 237, 240) 0px 0px 0px 1px inset');
    expect(normalizeShadow('none')).toBe('none');
  });
});

describe('schema', () => {
  it('rejects invalid DNA shapes', () => {
    const dna = buildDna(referencePage(), meta);
    expect(DesignDna.safeParse({ ...dna, schemaVersion: 2 }).success).toBe(false);
    expect(DesignDna.safeParse({ ...dna, color: { ...dna.color, accentAreaRatio: 1.5 } }).success).toBe(
      false,
    );
    expect(
      DesignDna.safeParse({
        ...dna,
        color: { ...dna.color, palette: [{ hex: 'red', role: 'text-primary', areaRatio: 0, usageCount: 1 }] },
      }).success,
    ).toBe(false);
    const { typography: _t, ...missing } = dna;
    expect(DesignDna.safeParse(missing).success).toBe(false);
  });
});
