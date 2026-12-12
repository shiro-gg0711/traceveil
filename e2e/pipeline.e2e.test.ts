import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { runCompile } from '../src/compile/index.js';
import { decodePng, MAX_IMAGE_EDGE } from '../src/core/image.js';
import { type CritiqueReport, DesignDna } from '../src/core/schema.js';
import { runCritique } from '../src/critique/index.js';
import { runExtract } from '../src/extract/index.js';

const baseUrl = inject('baseUrl');
const scratchDir = inject('scratchDir');
let root: string;
let dnaPath: string;

/** report.json without run metadata (runId, timestamps, delta) for determinism checks. */
function stable(r: CritiqueReport) {
  const { runId, createdAt: _c, delta: _d, ...rest } = r;
  return JSON.parse(JSON.stringify(rest).replaceAll(runId, 'RUN'));
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'dna-root-'));
  const r = await runExtract({ url: `${baseUrl}/pro.html`, name: 'pro', root });
  dnaPath = r.dnaPath;
});

describe('extract', () => {
  it('pro.html yields known values and a schema-valid DNA', async () => {
    const dna = DesignDna.parse(JSON.parse(await readFile(dnaPath, 'utf8')));
    expect(Math.abs(dna.typography.jumpRatio - 4)).toBeLessThanOrEqual(0.05);
    expect(dna.spacing.baseUnit).toBe(8);
    expect(dna.typography.bodySize).toBe(16);
    expect(dna.typography.scale).toEqual([14, 16, 24, 40, 64]);
    expect(dna.shape.radii.map((r) => r.px)).toEqual([0, 4]);
    expect(dna.color.palette.find((p) => p.role === 'accent')?.hex).toBe('#c2410c');
    expect(dna.antiSlop).toHaveLength(7);
    for (const tile of dna.source.screenshotTiles) {
      const img = decodePng(await readFile(join(root, 'refs', 'pro', tile)));
      expect(Math.max(img.width, img.height)).toBeLessThanOrEqual(MAX_IMAGE_EDGE);
    }
  });
});

describe('critique', () => {
  it('pro.html against its own DNA passes with 0 errors', async () => {
    const r = await runCritique({ url: `${baseUrl}/pro.html`, dnaPath, root });
    expect(r.exitCode).toBe(0);
    expect(r.report.counts.error).toBe(0);
  });

  it('slop.html fails with the expected checks, bounded images and relative paths', async () => {
    const r = await runCritique({ url: `${baseUrl}/slop.html`, dnaPath, root });
    expect(r.exitCode).toBe(1);
    const checks = new Set(r.report.violations.map((v) => v.check));
    for (const id of [
      'slop.gradient-purple',
      'slop.radius-uniform',
      'slop.shadow-soup',
      'slop.flat-hierarchy',
      'type.jump-ratio',
    ]) {
      expect(checks, id).toContain(id);
    }
    const md = await readFile(r.reportMdPath, 'utf8');
    expect(md.split('\n')[0]).toMatch(/^# FAIL — score \d+\/100/);
    expect(r.report.images.some((i) => i.kind === 'side-by-side')).toBe(true);
    expect(r.report.images.some((i) => i.kind === 'violation')).toBe(true);
    for (const img of r.report.images) {
      expect(img.path.startsWith('/')).toBe(false);
      const png = decodePng(await readFile(img.path));
      expect(Math.max(png.width, png.height)).toBeLessThanOrEqual(MAX_IMAGE_EDGE);
      if (img.kind !== 'ref') expect(md).toContain(img.path);
    }
    const latest = JSON.parse(await readFile(join(root, 'runs', 'latest.json'), 'utf8'));
    expect(latest.runId).toBe(r.report.runId);
    expect(latest.exitCode).toBe(1);
  });

  it('is deterministic on unchanged input', async () => {
    const a = await runCritique({ url: `${baseUrl}/slop.html`, dnaPath, root });
    const b = await runCritique({ url: `${baseUrl}/slop.html`, dnaPath, root });
    expect(stable(b.report)).toEqual(stable(a.report));
    expect(b.report.delta).toMatchObject({ previousRunId: a.report.runId, fixed: 0, new: 0 });
  });

  it('reports fixed ≥ 1 after fixing one violation in a copy of slop.html', async () => {
    const html = await readFile(join('e2e', 'fixtures', 'slop.html'), 'utf8');
    const copy = join(scratchDir, 'slop-copy.html');
    await writeFile(copy, html);
    const url = `${baseUrl}/scratch/slop-copy.html`;
    await runCritique({ url, dnaPath, root });
    await writeFile(copy, html.replace('Supercharge your workflow ✨', 'Supercharge your workflow'));
    const after = await runCritique({ url, dnaPath, root });
    expect(after.report.delta.fixed).toBeGreaterThanOrEqual(1);
  });
});

describe('compile', () => {
  it('every tokens.css custom property resolves to a non-empty value in Chromium', async () => {
    const out = join(root, 'compiled');
    const { tokensPath, rulesPath } = await runCompile({ dnaPath, outDir: out });
    const css = await readFile(tokensPath, 'utf8');
    const names = [...css.matchAll(/^\s+(--[a-z0-9-]+):/gm)].map((m) => m[1] ?? '');
    expect(names.length).toBeGreaterThan(10);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(`<style>${css}</style><p>x</p>`);
      const values = await page.evaluate(
        (ns) => ns.map((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim()),
        names,
      );
      for (const [i, v] of values.entries()) expect(v, names[i]).not.toBe('');
    } finally {
      await browser.close();
    }
    expect((await readFile(rulesPath, 'utf8')).split('\n').length).toBeLessThan(120);
  });
});
