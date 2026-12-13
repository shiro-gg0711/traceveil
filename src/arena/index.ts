// Design Arena: one DNA + one content, several compositions, each critiqued at PC and SP widths.
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compileTokensCss } from '../compile/tokens-css.js';
import { DEFAULT_ROOT, isSafeName, readJson, repoRelative, sha256, writeJson, writeOut } from '../core/fs.js';
import { resolveDna } from '../core/refs.js';
import type { Viewport } from '../core/schema.js';
import { runCritique } from '../critique/index.js';
import { LAYOUT_LABELS, renderLayout } from './layouts.js';
import {
  ARENA_SCHEMA_VERSION,
  ArenaContent,
  ArenaResult,
  ArenaSpec,
  type ArenaSpecInput,
  type ArenaVariantResult,
  LAYOUTS,
  type ViewportResult,
} from './schema.js';

/** Violations kept per variant and viewport in result.json (the full list is in each report). */
export const ARENA_VIOLATION_LIMIT = 20;

export interface ArenaOptions {
  spec: ArenaSpecInput;
  root?: string;
  now?: Date;
  critique?: typeof runCritique;
}

export const arenaDir = (root: string, id: string) => join(root, 'arenas', id);

/** Best first: combined score desc, then total errors asc, then id. */
export function rankVariants(variants: ArenaVariantResult[]): string[] {
  const errors = (v: ArenaVariantResult) => v.pc.counts.error + v.sp.counts.error;
  return [...variants]
    .sort((a, b) => b.score - a.score || errors(a) - errors(b) || a.id.localeCompare(b.id))
    .map((v) => v.id);
}

/** Spec with every built-in layout, for a DNA and content. */
export function defaultArenaSpec(
  id: string,
  dnaId: string,
  content: ArenaSpecInput['content'],
): ArenaSpecInput {
  return {
    schemaVersion: ARENA_SCHEMA_VERSION,
    id,
    dnaId,
    content,
    variants: LAYOUTS.map((layout) => ({ id: layout, layout })),
  };
}

export async function runArena(opts: ArenaOptions): Promise<ArenaResult> {
  const root = opts.root ?? DEFAULT_ROOT;
  const critique = opts.critique ?? runCritique;
  const spec = ArenaSpec.parse(opts.spec);
  const dir = arenaDir(root, spec.id);
  await writeJson(join(dir, 'arena.json'), ArenaSpec, spec);

  const ref = await resolveDna(spec.dnaId, root);
  const dnaHash = sha256(ref.raw);
  await writeOut(
    join(dir, 'tokens.css'),
    compileTokensCss(ref.dna, { dnaPath: repoRelative(ref.dnaPath), dnaHash }),
  );
  const previous = await readJson(join(dir, 'result.json'), ArenaResult).catch(() => null);

  const variants: ArenaVariantResult[] = [];
  for (const v of spec.variants) {
    let url: string;
    let htmlPath: string | null = null;
    if ('layout' in v) {
      const file = join(dir, 'variants', v.id, 'index.html');
      await writeOut(file, renderLayout(v.layout, spec.content, ref.dna, '../../tokens.css'));
      url = pathToFileURL(resolve(file)).href;
      htmlPath = repoRelative(file);
    } else {
      url = v.url;
    }
    const at = async (viewport: Viewport): Promise<ViewportResult> => {
      const r = await critique({
        url,
        dnaPath: ref.dnaPath,
        viewport,
        root,
        runsDir: join(dir, 'runs'),
        updateLatest: false,
        now: opts.now,
      });
      return {
        viewport,
        runId: r.report.runId,
        verdict: r.report.verdict,
        score: r.report.score,
        counts: r.report.counts,
        violations: r.report.violations.slice(0, ARENA_VIOLATION_LIMIT).map((x) => ({
          id: x.id,
          check: x.check,
          severity: x.severity,
          selector: x.selector,
          fix: x.fix,
        })),
        violationsTotal: r.report.violations.length,
        thumb: r.report.images.find((i) => i.kind === 'target')?.path ?? null,
        reportMd: repoRelative(r.reportMdPath),
      };
    };
    const pc = await at(spec.viewports.pc);
    const sp = await at(spec.viewports.sp);
    variants.push({
      id: v.id,
      label: v.label ?? ('layout' in v ? LAYOUT_LABELS[v.layout] : v.id),
      layout: 'layout' in v ? v.layout : null,
      url,
      htmlPath,
      pc,
      sp,
      score: Math.round(((pc.score + sp.score) / 2) * 10) / 10,
    });
  }

  const selected =
    previous?.selected && variants.some((x) => x.id === previous.selected) ? previous.selected : null;
  return writeJson(join(dir, 'result.json'), ArenaResult, {
    schemaVersion: ARENA_SCHEMA_VERSION,
    arenaId: spec.id,
    dnaId: ref.dnaId,
    dnaHash,
    createdAt: (opts.now ?? new Date()).toISOString(),
    variants,
    ranking: rankVariants(variants),
    selected,
  } satisfies ArenaResult);
}

/** Record the adopted variant (or clear it with null). */
export async function selectVariant(root: string, arenaId: string, variantId: string | null) {
  if (!isSafeName(arenaId)) throw new Error(`invalid arena id "${arenaId}"`);
  const path = join(arenaDir(root, arenaId), 'result.json');
  const result = await readJson(path, ArenaResult);
  if (variantId !== null && !result.variants.some((v) => v.id === variantId)) {
    throw new Error(`unknown variant "${variantId}"`);
  }
  return writeJson(path, ArenaResult, { ...result, selected: variantId });
}

export async function loadArena(root: string, arenaId: string) {
  if (!isSafeName(arenaId)) return null;
  const dir = arenaDir(root, arenaId);
  try {
    const spec = await readJson(join(dir, 'arena.json'), ArenaSpec);
    const result = await readJson(join(dir, 'result.json'), ArenaResult).catch(() => null);
    return { spec, result };
  } catch {
    return null;
  }
}

export async function listArenas(root: string) {
  let names: string[] = [];
  try {
    names = (await readdir(join(root, 'arenas'), { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
  const out = [];
  for (const name of names) {
    const a = await loadArena(root, name);
    if (!a) continue;
    out.push({
      id: name,
      dnaId: a.spec.dnaId,
      variants: a.spec.variants.length,
      createdAt: a.result?.createdAt ?? null,
      best: a.result?.ranking[0] ?? null,
      selected: a.result?.selected ?? null,
    });
  }
  return out;
}

/** Example content shipped with the repo (examples/arena-content.json). */
export async function readContent(path: string) {
  return ArenaContent.parse(JSON.parse(await readFile(path, 'utf8')));
}
