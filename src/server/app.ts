// Hono API over the same core functions as the CLI. Read-only except POST /api/extract|critique.
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  defaultArenaSpec,
  listArenas,
  loadArena,
  readContent,
  runArena,
  selectVariant,
} from '../arena/index.js';
import { ArenaContent } from '../arena/schema.js';
import { runBlend } from '../blend/index.js';
import { BlendInput } from '../blend/schema.js';
import { compileRulesMd } from '../compile/rules-md.js';
import { compileTokensCss } from '../compile/tokens-css.js';
import { DEFAULT_ROOT, isSafeName, repoRelative, sha256 } from '../core/fs.js';
import { CritiqueReport, DesignDna } from '../core/schema.js';
import { runCritique } from '../critique/index.js';
import { runExtract } from '../extract/index.js';

const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

async function dirs(path: string): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

const ExtractBody = z.object({ url: z.string().url(), name: z.string() });
const CritiqueBody = z.object({ url: z.string().url(), ref: z.string() });
const ArenaBody = z.object({ id: z.string(), ref: z.string(), content: ArenaContent.optional() });
const SelectBody = z.object({ variantId: z.string().nullable() });
export const EXAMPLE_CONTENT = 'examples/arena-content.json';

export function createApp(opts: { root?: string; webDir?: string; exampleContent?: string } = {}) {
  const root = opts.root ?? DEFAULT_ROOT;
  const rootAbs = resolve(root);
  const app = new Hono();

  app.onError((err, c) => c.json({ error: err instanceof Error ? err.message : String(err) }, 500));

  const loadRef = async (name: string) => {
    if (!isSafeName(name)) return null;
    const dnaPath = join(root, 'refs', name, 'design-dna.json');
    try {
      const raw = await readFile(dnaPath, 'utf8');
      return { dnaPath, raw, dna: DesignDna.parse(JSON.parse(raw)) };
    } catch {
      return null;
    }
  };

  app.get('/api/refs', async (c) => {
    const out = [];
    for (const name of await dirs(join(root, 'refs'))) {
      const ref = await loadRef(name);
      if (ref) out.push({ name, url: ref.dna.source.url, capturedAt: ref.dna.source.capturedAt });
    }
    return c.json(out);
  });

  app.get('/api/refs/:name', async (c) => {
    const ref = await loadRef(c.req.param('name'));
    if (!ref) return c.json({ error: 'not found' }, 404);
    const meta = { dnaPath: repoRelative(ref.dnaPath), dnaHash: sha256(ref.raw) };
    return c.json({
      name: c.req.param('name'),
      dnaPath: meta.dnaPath,
      dna: ref.dna,
      tokensCss: compileTokensCss(ref.dna, meta),
      designMd: compileRulesMd(ref.dna, { ...meta, tokensPath: 'tokens.css' }),
      tiles: ref.dna.source.screenshotTiles.map((t) =>
        repoRelative(join(root, 'refs', c.req.param('name'), t)),
      ),
    });
  });

  app.get('/api/runs', async (c) => {
    const out = [];
    for (const runId of (await dirs(join(root, 'runs'))).reverse()) {
      try {
        const r = CritiqueReport.parse(
          JSON.parse(await readFile(join(root, 'runs', runId, 'report.json'), 'utf8')),
        );
        out.push({
          runId,
          targetUrl: r.targetUrl,
          dnaPath: r.dnaPath,
          verdict: r.verdict,
          score: r.score,
          counts: r.counts,
        });
      } catch {
        // incomplete run
      }
    }
    return c.json(out);
  });

  app.get('/api/runs/:runId', async (c) => {
    const runId = c.req.param('runId');
    if (!isSafeName(runId)) return c.json({ error: 'not found' }, 404);
    try {
      const dir = join(root, 'runs', runId);
      const report = CritiqueReport.parse(JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')));
      return c.json({ report, reportMd: await readFile(join(dir, 'report.md'), 'utf8') });
    } catch {
      return c.json({ error: 'not found' }, 404);
    }
  });

  app.post('/api/extract', async (c) => {
    const body = ExtractBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success || !isSafeName(body.data.name)) return c.json({ error: 'expected { url, name }' }, 400);
    const r = await runExtract({ url: body.data.url, name: body.data.name, root });
    return c.json({ name: body.data.name, dnaPath: repoRelative(r.dnaPath), ms: r.ms });
  });

  app.post('/api/critique', async (c) => {
    const body = CritiqueBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'expected { url, ref }' }, 400);
    const ref = await loadRef(body.data.ref);
    if (!ref) return c.json({ error: `unknown ref "${body.data.ref}"` }, 404);
    const r = await runCritique({ url: body.data.url, dnaPath: ref.dnaPath, root });
    return c.json({ runId: r.report.runId, verdict: r.report.verdict, exitCode: r.exitCode });
  });

  // Design Arena: list / detail / create (all built-in layouts) / rerun / adopt a variant.
  // Blend: dryRun true previews (nothing written); false saves to refs/<name>/.
  app.post('/api/blend', async (c) => {
    const body = BlendInput.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: body.error.issues.map((i) => i.message).join('; ') }, 400);
    const r = await runBlend(body.data, { root });
    return c.json({
      ok: r.ok,
      written: r.written,
      dnaId: r.dnaId,
      dna: r.dna,
      recipe: r.recipe,
      tokensCss: r.tokensCss,
      designMd: r.designMd,
    });
  });

  app.get('/api/arenas', async (c) => c.json(await listArenas(root)));

  app.get('/api/arenas/:id', async (c) => {
    const a = await loadArena(root, c.req.param('id'));
    return a ? c.json(a) : c.json({ error: 'not found' }, 404);
  });

  app.post('/api/arenas', async (c) => {
    const body = ArenaBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success || !isSafeName(body.data.id))
      return c.json({ error: 'expected { id, ref, content? }' }, 400);
    if (!(await loadRef(body.data.ref))) return c.json({ error: `unknown ref "${body.data.ref}"` }, 404);
    const content = body.data.content ?? (await readContent(opts.exampleContent ?? EXAMPLE_CONTENT));
    const result = await runArena({ spec: defaultArenaSpec(body.data.id, body.data.ref, content), root });
    return c.json(result);
  });

  app.post('/api/arenas/:id/run', async (c) => {
    const a = await loadArena(root, c.req.param('id'));
    if (!a) return c.json({ error: 'not found' }, 404);
    return c.json(await runArena({ spec: a.spec, root }));
  });

  app.post('/api/arenas/:id/select', async (c) => {
    const body = SelectBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'expected { variantId }' }, 400);
    const a = await loadArena(root, c.req.param('id'));
    if (!a?.result) return c.json({ error: 'not found' }, 404);
    try {
      return c.json(await selectVariant(root, c.req.param('id'), body.data.variantId));
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400);
    }
  });

  // Generated artifacts, addressed by their repo-relative path (as written in reports).
  app.get('/files/*', async (c) => {
    const rel = decodeURIComponent(c.req.path.slice('/files/'.length));
    const abs = resolve(rel);
    if (!abs.startsWith(rootAbs + sep)) return c.text('forbidden', 403);
    try {
      const body = await readFile(abs);
      return c.body(body, 200, { 'content-type': TYPES[extname(abs)] ?? 'application/octet-stream' });
    } catch {
      return c.text('not found', 404);
    }
  });

  // Built viewer (npm run build), if present.
  if (opts.webDir) {
    const webAbs = resolve(opts.webDir);
    app.get('*', async (c) => {
      const path = c.req.path === '/' ? '/index.html' : c.req.path;
      const abs = resolve(join(webAbs, path));
      if (!abs.startsWith(webAbs + sep)) return c.text('forbidden', 403);
      try {
        return c.body(await readFile(abs), 200, {
          'content-type': TYPES[extname(abs)] ?? 'application/octet-stream',
        });
      } catch {
        return c.body(await readFile(join(webAbs, 'index.html')), 200, {
          'content-type': TYPES['.html'] ?? 'text/html',
        });
      }
    });
  }
  return app;
}
