// Phase 4: blend two real extracted DNAs (CLI core), critique against the blend, and drive the Blend tab.
import { mkdtemp, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { runBlend } from '../src/blend/index.js';
import { BlendRecipe } from '../src/blend/schema.js';
import { DesignDna } from '../src/core/schema.js';
import { runCritique } from '../src/critique/index.js';
import { launch } from '../src/extract/browser.js';
import { runExtract } from '../src/extract/index.js';
import { createApp } from '../src/server/app.js';

const baseUrl = inject('baseUrl');
let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'dna-blend-'));
  await runExtract({ url: `${baseUrl}/pro.html`, name: 'pro', root });
  await runExtract({ url: `${baseUrl}/slop.html`, name: 'slop', root });
});

describe('blend (real extractions)', () => {
  it('blends two DNAs into a valid DNA + tokens.css + design.md that critique accepts', async () => {
    const r = await runBlend(
      {
        name: 'mix',
        sources: ['pro', 'slop'],
        axes: { palette: 'slop', typography: 'pro', spacing: 'slop', surface: 'pro' },
      },
      { root },
    );
    expect(r.written).toBe(true);
    const dir = join(root, 'refs', 'mix');
    const dna = DesignDna.parse(JSON.parse(await readFile(join(dir, 'design-dna.json'), 'utf8')));
    const pro = DesignDna.parse(
      JSON.parse(await readFile(join(root, 'refs', 'pro', 'design-dna.json'), 'utf8')),
    );
    expect(dna.typography).toEqual(pro.typography);
    const recipe = BlendRecipe.parse(JSON.parse(await readFile(join(dir, 'blend.json'), 'utf8')));
    expect(recipe.contrast.pairs.length).toBeGreaterThan(0);
    expect(recipe.contrast.pairs.every((p) => p.ok)).toBe(true);
    expect(await readFile(join(dir, 'tokens.css'), 'utf8')).toContain(
      `--font-size-base: ${pro.typography.bodySize}px;`,
    );
    expect(await readFile(join(dir, 'design.md'), 'utf8')).toContain('blend: palette ← slop');

    const c = await runCritique({ url: `${baseUrl}/pro.html`, dnaPath: join(dir, 'design-dna.json'), root });
    expect(c.report.images.some((i) => i.kind === 'ref')).toBe(true); // surface screenshots were copied
  });
});

describe('Blend tab (viewer)', () => {
  let server: ReturnType<typeof serve>;
  let appUrl: string;

  beforeAll(async () => {
    const webDir = await mkdtemp(join(tmpdir(), 'dna-web-'));
    await build({ logLevel: 'silent', build: { outDir: webDir, emptyOutDir: true } });
    server = serve({ fetch: createApp({ root, webDir }).fetch, hostname: '127.0.0.1', port: 0 });
    await new Promise((r) => server.once('listening', r));
    appUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server?.close();
  });

  it('previews palette, contrast and tokens.css, then saves a new reference', async () => {
    const browser = await launch();
    try {
      const page = await browser.newPage();
      await page.goto(`${appUrl}/#/blend`);
      await page.getByRole('heading', { name: 'Blend' }).waitFor();
      for (const name of ['pro', 'slop']) {
        const box = page.getByRole('checkbox', { name, exact: true });
        if (!(await box.isChecked())) await box.check();
      }
      await page.getByRole('combobox', { name: 'Palette' }).selectOption('slop');
      await page.getByRole('combobox', { name: 'Typography' }).selectOption('pro');
      await page.getByLabel('Name').fill('ui-mix');
      await expect.poll(() => page.getByTestId('tokens-preview').textContent()).toContain('--font-size-base');
      expect(await page.getByTestId('contrast-table').locator('tbody tr').count()).toBeGreaterThan(0);
      await page.getByRole('button', { name: 'Save blend' }).click();
      await page.waitForURL(/#\/refs\/ui-mix$/);
      await page.getByRole('heading', { name: 'ui-mix' }).waitFor();
      const saved = DesignDna.parse(
        JSON.parse(await readFile(join(root, 'refs', 'ui-mix', 'design-dna.json'), 'utf8')),
      );
      expect(saved.notes[0]).toContain('palette ← slop');
    } finally {
      await browser.close();
    }
  });
});
