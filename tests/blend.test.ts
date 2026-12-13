import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { runBlend } from '../src/blend/index.js';
import { blendDna, mixAllowedColors, mixPalette } from '../src/blend/merge.js';
import { BlendRecipe } from '../src/blend/schema.js';
import { exists } from '../src/core/refs.js';
import { DesignDna } from '../src/core/schema.js';

const a = DesignDna.parse(JSON.parse(await readFile('tests/fixtures/pro.design-dna.json', 'utf8')));
const b: DesignDna = DesignDna.parse({
  ...structuredClone(a),
  source: { ...a.source, url: 'https://fixture.test/b.html', screenshotTiles: ['shots/ref-01.png'] },
  color: {
    palette: [
      { hex: '#ffffff', role: 'background', areaRatio: 0.7, usageCount: 10 },
      { hex: '#222222', role: 'text-primary', areaRatio: 0.02, usageCount: 30 },
      { hex: '#0bd99f', role: 'accent', areaRatio: 0.1, usageCount: 5 }, // 1.8:1 on light backgrounds
      { hex: '#3a65ed', role: 'accent', areaRatio: 0.05, usageCount: 3 },
    ],
    allowedColors: [
      { hex: '#cf222e', role: 'accent', areaRatio: 0.001, usageCount: 2 }, // code highlight
      { hex: '#f0f0f0', role: 'border', areaRatio: 0.001, usageCount: 1 },
    ],
    neutralAreaRatio: 0.72,
    accentAreaRatio: 0.15,
    accentHueCount: 2,
  },
  typography: { ...a.typography, bodySize: 18, h1Size: 64, jumpRatio: 3.56, scale: [14, 18, 24, 64] },
  spacing: { ...a.spacing, baseUnit: 8, scale: [8, 16, 32, 64], sectionGapMedian: 128 },
  shape: { ...a.shape, radii: [{ px: 20, usageRatio: 1 }] },
  layout: { contentMaxWidth: 1200, measureChars: 30, measureScript: 'cjk' },
});
const sources = [
  { id: 'a', dna: a },
  { id: 'b', dna: b },
];

describe('blendDna (pure)', () => {
  it('takes each axis from its source', () => {
    const { dna } = blendDna(
      sources,
      { palette: 0, accent: 0, typography: 1, spacing: 0, surface: 1 },
      'fix',
    );
    expect(dna.color.palette.map((p) => p.hex)).toEqual(a.color.palette.map((p) => p.hex));
    expect(dna.typography).toEqual(b.typography);
    expect(dna.layout).toEqual({ contentMaxWidth: 1200, measureChars: 30, measureScript: 'cjk' });
    expect(dna.spacing).toEqual(a.spacing);
    expect(dna.shape).toEqual(b.shape);
    expect(dna.source).toEqual(b.source);
    expect(dna.notes[0]).toBe(
      'blend: palette ← a, typography ← b, spacing ← a, surface ← b; reference screenshots from b.',
    );
    expect(() => DesignDna.parse(dna)).not.toThrow();
  });

  it('accent override: neutrals from palette source, accents and accent metrics from the other', () => {
    const mixed = mixPalette(a, b);
    expect(mixed.filter((p) => p.role !== 'accent')).toEqual(
      a.color.palette.filter((p) => p.role !== 'accent'),
    );
    expect(mixed.filter((p) => p.role === 'accent').map((p) => p.hex)).toEqual(['#0bd99f', '#3a65ed']);
    const { dna, audit } = blendDna(
      sources,
      { palette: 0, accent: 1, typography: 0, spacing: 0, surface: 0 },
      'fix',
    );
    expect(dna.color.accentAreaRatio).toBe(0.15);
    // The cross-site accent breaks 3:1 on the palette background and is fixed.
    expect(audit.adjustments.map((x) => x.token)).toContain('--color-accent');
    expect(audit.pairs.every((p) => p.ok)).toBe(true);
    expect(dna.notes.some((n) => n.startsWith('contrast fix: --color-accent #0bd99f'))).toBe(true);
    expect(dna.notes.some((n) => n.startsWith('on-accent label:'))).toBe(true);
  });

  it('allowedColors follow the color axes and are never tokens', () => {
    const same = blendDna(
      sources,
      { palette: 1, accent: 1, typography: 0, spacing: 0, surface: 0 },
      'fix',
    ).dna;
    expect(same.color.allowedColors).toEqual(b.color.allowedColors);
    // Accent override: base neutrals' allowed list + the accent source's accents (cut ones and low-usage ones).
    const mixed = mixAllowedColors(b, a, mixPalette(b, a));
    expect(mixed.map((p) => p.hex)).toEqual(['#f0f0f0']); // a's accent is in the palette, a has no allowed accents
    const other = mixAllowedColors(a, b, mixPalette(a, b));
    expect(other.map((p) => p.hex)).toEqual(['#cf222e']);
  });

  it('re-derives Anti-Slop rules from the blended numbers', () => {
    const { dna } = blendDna(
      sources,
      { palette: 1, accent: 1, typography: 1, spacing: 1, surface: 1 },
      'fix',
    );
    expect(dna.antiSlop.length).toBeGreaterThan(0);
    expect(dna.antiSlop.every((c) => c.origin === 'default')).toBe(true);
  });
});

describe('runBlend (files)', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'dna-blend-'));
    for (const [id, dna] of [
      ['a', a],
      ['b', b],
    ] as const) {
      const dir = join(root, 'refs', id);
      await mkdir(join(dir, 'shots'), { recursive: true });
      await writeFile(join(dir, 'design-dna.json'), `${JSON.stringify(dna, null, 2)}\n`);
      await writeFile(join(dir, 'shots', 'ref-01.png'), `png-${id}`);
    }
  });
  const input = {
    name: 'mix',
    sources: ['a', 'b'],
    axes: { palette: 'a', typography: 'b', spacing: 0, surface: 'b' },
    accent: 'b',
  };

  it('writes dna, tokens.css, design.md, blend.json and the surface screenshots', async () => {
    const r = await runBlend(input, { root });
    expect(r).toMatchObject({ ok: true, written: true, dnaId: 'mix' });
    const dir = join(root, 'refs', 'mix');
    DesignDna.parse(JSON.parse(await readFile(join(dir, 'design-dna.json'), 'utf8')));
    const recipe = BlendRecipe.parse(JSON.parse(await readFile(join(dir, 'blend.json'), 'utf8')));
    expect(recipe.axes).toEqual({ palette: 'a', typography: 'b', spacing: 'a', surface: 'b' });
    expect(recipe.accent).toBe('b');
    const tokens = await readFile(join(dir, 'tokens.css'), 'utf8');
    expect(tokens).toContain('--font-size-base: 18px;');
    expect(tokens).toContain(`--color-accent: ${r.dna.color.palette.find((p) => p.role === 'accent')?.hex};`);
    expect(await readFile(join(dir, 'design.md'), 'utf8')).toContain('contrast fix: --color-accent');
    expect(await readFile(join(dir, 'shots', 'ref-01.png'), 'utf8')).toBe('png-b');
    expect(await exists(join(dir, 'shots', 'ref-02.png'))).toBe(false);
  });

  it('is deterministic', async () => {
    const one = await runBlend(input, { root });
    const raw1 = await readFile(join(root, 'refs', 'mix', 'design-dna.json'), 'utf8');
    const two = await runBlend(input, { root });
    expect(await readFile(join(root, 'refs', 'mix', 'design-dna.json'), 'utf8')).toBe(raw1);
    expect(two.tokensCss).toBe(one.tokensCss);
    expect(two.designMd).toBe(one.designMd);
  });

  it('dryRun previews without writing; strict refuses broken pairs without writing', async () => {
    const dry = await runBlend({ ...input, dryRun: true }, { root });
    expect(dry).toMatchObject({ ok: true, written: false });
    expect(dry.tokensCss).toContain(':root {');
    expect(await exists(join(root, 'refs', 'mix'))).toBe(false);
    const strict = await runBlend({ ...input, contrast: 'strict' }, { root });
    expect(strict).toMatchObject({ ok: false, written: false });
    expect(strict.recipe.contrast.warnings.join('\n')).toContain('accent/background');
    expect(await exists(join(root, 'refs', 'mix'))).toBe(false);
  });

  it('rejects unknown picks, duplicate sources and overwriting a source', async () => {
    await expect(runBlend({ ...input, axes: { ...input.axes, palette: 'zzz' } }, { root })).rejects.toThrow(
      /palette: "zzz" is not one of the sources/,
    );
    await expect(runBlend({ ...input, axes: { ...input.axes, spacing: 2 } }, { root })).rejects.toThrow(
      /spacing/,
    );
    await expect(runBlend({ ...input, sources: ['a', 'a'] }, { root })).rejects.toThrow(/duplicate/);
    await expect(runBlend({ ...input, name: 'a' }, { root })).rejects.toThrow(/overwrite/);
    await expect(runBlend({ ...input, sources: ['a'] }, { root })).rejects.toThrow();
  });
});
