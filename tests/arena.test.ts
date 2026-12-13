import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ARENA_VIOLATION_LIMIT,
  defaultArenaSpec,
  listArenas,
  rankVariants,
  readContent,
  runArena,
  selectVariant,
} from '../src/arena/index.js';
import { renderLayout, vocab } from '../src/arena/layouts.js';
import { ArenaResult, ArenaSpec, type ArenaVariantResult, LAYOUTS } from '../src/arena/schema.js';
import { buildTokens } from '../src/compile/tokens.js';
import { DesignDna, SCHEMA_VERSION } from '../src/core/schema.js';
import type { CritiqueOptions, CritiqueResult } from '../src/critique/index.js';
import { createApp } from '../src/server/app.js';

const fixtureRaw = await readFile(join(import.meta.dirname, 'fixtures', 'pro.design-dna.json'), 'utf8');
const dna = DesignDna.parse(JSON.parse(fixtureRaw));
const content = await readContent(join(import.meta.dirname, '..', 'examples', 'arena-content.json'));

async function rootWithDna() {
  const root = await mkdtemp(join(tmpdir(), 'dna-arena-'));
  await mkdir(join(root, 'refs', 'pro'), { recursive: true });
  await writeFile(join(root, 'refs', 'pro', 'design-dna.json'), fixtureRaw);
  return root;
}

/** Fake critique: score depends on layout and viewport so ranking is exercised. */
function fakeCritique(calls: CritiqueOptions[]) {
  return async (o: CritiqueOptions): Promise<CritiqueResult> => {
    calls.push(o);
    const sp = (o.viewport?.width ?? 1440) < 768;
    const errors = o.url.includes('editorial') ? 3 : o.url.includes('type-led') ? 0 : sp ? 2 : 1;
    const runId = `run-${calls.length}`;
    const dir = join(o.runsDir ?? '', runId);
    const { schemaVersion: _s, source: _src, antiSlop: _a, notes: _n, ...measured } = dna;
    const violations = Array.from({ length: errors * 10 }, (_, i) => ({
      id: `v${i}`,
      check: 'type.off-scale',
      severity: 'error' as const,
      selector: 'p',
      snippet: '',
      property: 'font-size',
      actual: '15px',
      expected: '16px',
      token: null,
      fix: 'x',
      order: i,
      rect: null,
      crop: null,
    }));
    return {
      exitCode: errors ? 1 : 0,
      dir,
      reportMdPath: join(dir, 'report.md'),
      report: {
        schemaVersion: SCHEMA_VERSION,
        runId,
        createdAt: '2026-12-13T00:00:00.000Z',
        targetUrl: o.url,
        dnaPath: o.dnaPath,
        dnaHash: 'x',
        verdict: errors ? 'fail' : 'pass',
        score: 100 - errors * 5,
        counts: { error: violations.length, warn: 0 },
        delta: { previousRunId: null, fixed: 0, new: 0, remaining: 0 },
        measured,
        violations,
        images: [{ kind: 'target', path: join(dir, 'shots', 'target-01.png') }],
      },
    };
  };
}

describe('arena layouts', () => {
  it.each(LAYOUTS)('%s uses only DNA tokens for colors, sizes and spacing', (layout) => {
    const html = renderLayout(layout, content, dna, '../../tokens.css');
    const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    expect(html).toContain('<link rel="stylesheet" href="../../tokens.css">');
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i); // no raw colors
    expect(css).not.toMatch(/font-size:\s*\d/); // sizes only via tokens
    expect(css).not.toMatch(/(?:padding|margin|gap)[^;:]*:\s*\d+px/); // spacing only via tokens
    expect(css).not.toMatch(/text-align:\s*center|gradient|box-shadow/); // Anti-Slop by construction
    const names = new Set(buildTokens(dna).map((t) => t.name));
    for (const [, name] of css.matchAll(/var\((--[a-z0-9-]+)/g)) expect(names, name).toContain(name);
    for (const s of content.sections) expect(html).toContain(s.heading);
  });

  it('compositions differ while the vocabulary is shared', () => {
    const htmls = LAYOUTS.map((l) => renderLayout(l, content, dna, 't.css'));
    expect(new Set(htmls).size).toBe(LAYOUTS.length);
    const k = vocab(dna);
    expect(k.fs.h1).toBe('var(--font-size-2xl)');
    expect(k.fs.base).toBe('var(--font-size-base)');
  });

  it('escapes content', () => {
    const html = renderLayout('type-led', { ...content, headline: '<script>x</script>' }, dna, 't.css');
    expect(html).not.toContain('<script>x');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('arena spec', () => {
  it('defaults viewports and rejects duplicate variant ids', () => {
    const spec = ArenaSpec.parse(defaultArenaSpec('demo', 'pro', content));
    expect(spec.viewports).toEqual({ pc: { width: 1440, height: 900 }, sp: { width: 390, height: 844 } });
    expect(spec.variants.map((v) => v.id)).toEqual([...LAYOUTS]);
    const dup = { ...spec, variants: [spec.variants[0], spec.variants[0]] };
    expect(ArenaSpec.safeParse(dup).success).toBe(false);
  });

  it('ranks by combined score, then errors, then id', () => {
    const vr = (id: string, score: number, errors: number) =>
      ({
        id,
        score,
        pc: { counts: { error: errors, warn: 0 } },
        sp: { counts: { error: 0, warn: 0 } },
      }) as ArenaVariantResult;
    expect(rankVariants([vr('b', 90, 1), vr('a', 90, 1), vr('c', 90, 0), vr('d', 95, 9)])).toEqual([
      'd',
      'c',
      'a',
      'b',
    ]);
  });
});

describe('runArena', () => {
  it('renders, critiques each variant at PC and SP, ranks and keeps the selection', async () => {
    const root = await rootWithDna();
    const calls: CritiqueOptions[] = [];
    const spec = defaultArenaSpec('demo', 'pro', content);
    const r = await runArena({ spec, root, critique: fakeCritique(calls) });

    expect(calls).toHaveLength(LAYOUTS.length * 2);
    expect(
      calls.every((c) => c.updateLatest === false && c.runsDir === join(root, 'arenas', 'demo', 'runs')),
    ).toBe(true);
    expect(calls.map((c) => c.viewport?.width)).toEqual([1440, 390, 1440, 390, 1440, 390]);
    expect(calls[0]?.url).toMatch(/^file:\/\/.*\/arenas\/demo\/variants\/editorial-2col\/index\.html$/);

    expect(r.ranking).toEqual(['type-led', 'asymmetric-split', 'editorial-2col']);
    const asym = r.variants.find((v) => v.id === 'asymmetric-split');
    expect(asym).toMatchObject({ score: 92.5, label: 'Asymmetric split', layout: 'asymmetric-split' });
    expect(asym?.pc.violations).toHaveLength(10);
    expect(r.variants.find((v) => v.id === 'editorial-2col')?.pc.violations).toHaveLength(
      ARENA_VIOLATION_LIMIT,
    );
    expect(r.variants.find((v) => v.id === 'editorial-2col')?.pc.violationsTotal).toBe(30);

    const onDisk = ArenaResult.parse(
      JSON.parse(await readFile(join(root, 'arenas', 'demo', 'result.json'), 'utf8')),
    );
    expect(onDisk).toEqual(r);
    const html = await readFile(join(root, 'arenas', 'demo', 'variants', 'type-led', 'index.html'), 'utf8');
    expect(html).toContain(content.headline);
    expect(await readFile(join(root, 'arenas', 'demo', 'tokens.css'), 'utf8')).toContain('--font-size-base');

    await selectVariant(root, 'demo', 'asymmetric-split');
    await expect(selectVariant(root, 'demo', 'nope')).rejects.toThrow('unknown variant');
    const again = await runArena({ spec, root, critique: fakeCritique([]) });
    expect(again.selected).toBe('asymmetric-split');
    expect(await listArenas(root)).toEqual([
      expect.objectContaining({
        id: 'demo',
        dnaId: 'pro',
        variants: 3,
        best: 'type-led',
        selected: 'asymmetric-split',
      }),
    ]);
  });

  it('accepts url variants alongside built-in layouts', async () => {
    const root = await rootWithDna();
    const calls: CritiqueOptions[] = [];
    const r = await runArena({
      root,
      critique: fakeCritique(calls),
      spec: {
        schemaVersion: 1,
        id: 'mixed',
        dnaId: 'pro',
        content,
        variants: [
          { id: 'mine', url: 'http://localhost:5173/' },
          { id: 'typo', layout: 'type-led' },
        ],
      },
    });
    expect(r.variants[0]).toMatchObject({ id: 'mine', label: 'mine', layout: null, htmlPath: null });
    expect(calls[0]?.url).toBe('http://localhost:5173/');
  });

  it('fails clearly for an unknown DNA', async () => {
    const root = await rootWithDna();
    await expect(runArena({ root, spec: defaultArenaSpec('x', 'missing', content) })).rejects.toThrow(
      'unknown DNA',
    );
  });
});

describe('arena API', () => {
  it('lists, reads and adopts variants', async () => {
    const root = await rootWithDna();
    await runArena({ spec: defaultArenaSpec('demo', 'pro', content), root, critique: fakeCritique([]) });
    const app = createApp({ root });
    const list = await (await app.request('/api/arenas')).json();
    expect(list).toEqual([expect.objectContaining({ id: 'demo', best: 'type-led', selected: null })]);
    const detail = await (await app.request('/api/arenas/demo')).json();
    expect(detail.spec.id).toBe('demo');
    expect(detail.result.variants).toHaveLength(3);
    expect((await app.request('/api/arenas/missing')).status).toBe(404);

    const post = (path: string, body: unknown) =>
      app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const sel = await post('/api/arenas/demo/select', { variantId: 'editorial-2col' });
    expect((await sel.json()).selected).toBe('editorial-2col');
    expect((await post('/api/arenas/demo/select', { variantId: 'nope' })).status).toBe(400);
    expect((await post('/api/arenas/demo/select', {})).status).toBe(400);
    expect((await post('/api/arenas', { id: 'x', ref: 'missing' })).status).toBe(404);
    expect((await post('/api/arenas', { id: '../x', ref: 'pro' })).status).toBe(400);
  });
});
