// runBlend: resolve sources, blend, compile and (unless dryRun / strict failure) write
// `<root>/refs/<name>/{design-dna.json,tokens.css,design.md,blend.json,shots/}`.
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { compileRef } from '../compile/index.js';
import { compileRulesMd } from '../compile/rules-md.js';
import { compileTokensCss } from '../compile/tokens-css.js';
import { DEFAULT_ROOT, isSafeName, repoRelative, sha256, writeJson } from '../core/fs.js';
import { type ResolvedDna, resolveDna } from '../core/refs.js';
import { DesignDna } from '../core/schema.js';
import { auditPasses, blendDna } from './merge.js';
import { BLEND_AXES, BLEND_SCHEMA_VERSION, BlendInput, BlendRecipe } from './schema.js';

export interface BlendResult {
  ok: boolean; // false: contrast pairs still fail (strict mode) — nothing was written
  written: boolean;
  dnaId: string;
  dna: DesignDna;
  recipe: BlendRecipe;
  tokensCss: string;
  designMd: string;
  paths: { dna: string; tokensCss: string; designMd: string; blendJson: string };
}

/** Serialized exactly as writeJson writes it, so dry-run previews hash the same bytes. */
const serialize = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

export async function runBlend(rawInput: unknown, opts: { root?: string } = {}): Promise<BlendResult> {
  const input = BlendInput.parse(rawInput);
  const root = opts.root ?? DEFAULT_ROOT;
  if (!isSafeName(input.name))
    throw new Error(`invalid blend name "${input.name}" (use letters, digits, . _ -)`);

  const sources: ResolvedDna[] = [];
  for (const s of input.sources) sources.push(await resolveDna(s, root));
  const ids = sources.map((s) => s.dnaId);
  if (new Set(ids).size !== ids.length) throw new Error(`duplicate sources: ${ids.join(', ')}`);
  if (ids.includes(input.name)) throw new Error(`blend name "${input.name}" would overwrite a source DNA`);

  const pick = (p: number | string, label: string) => {
    const i = typeof p === 'number' ? p : ids.indexOf(p);
    if (i < 0 || i >= sources.length)
      throw new Error(`${label}: "${p}" is not one of the sources (${ids.join(', ')})`);
    return i;
  };
  const picks = {
    palette: pick(input.axes.palette, 'palette'),
    typography: pick(input.axes.typography, 'typography'),
    spacing: pick(input.axes.spacing, 'spacing'),
    surface: pick(input.axes.surface, 'surface'),
    accent: pick(input.accent ?? input.axes.palette, 'accent'),
  };

  const { dna: blended, audit } = blendDna(
    sources.map((s) => ({ id: s.dnaId, dna: s.dna })),
    picks,
    input.contrast,
  );
  const dna = DesignDna.parse(blended);
  const recipe = BlendRecipe.parse({
    schemaVersion: BLEND_SCHEMA_VERSION,
    name: input.name,
    sources: sources.map((s) => ({ id: s.dnaId, url: s.dna.source.url, dnaHash: sha256(s.raw) })),
    axes: Object.fromEntries(BLEND_AXES.map((a) => [a, ids[picks[a]]])),
    accent: ids[picks.accent],
    contrast: audit,
  });

  const dir = join(root, 'refs', input.name);
  const paths = {
    dna: join(dir, 'design-dna.json'),
    tokensCss: join(dir, 'tokens.css'),
    designMd: join(dir, 'design.md'),
    blendJson: join(dir, 'blend.json'),
  };
  const raw = serialize(dna);
  const meta = { dnaPath: repoRelative(paths.dna), dnaHash: sha256(raw) };
  const tokensCss = compileTokensCss(dna, meta);
  const designMd = compileRulesMd(dna, { ...meta, tokensPath: repoRelative(paths.tokensCss) });
  const ok = auditPasses(audit);
  const result = { ok, written: false, dnaId: input.name, dna, recipe, tokensCss, designMd, paths };
  if (!ok || input.dryRun) return result;

  // Reference screenshots (layout skeleton) come with the surface axis.
  const surface = sources[picks.surface] as ResolvedDna;
  await rm(join(dir, 'shots'), { recursive: true, force: true });
  for (const tile of dna.source.screenshotTiles) {
    if (!/^shots\/[A-Za-z0-9._-]+\.png$/.test(tile)) continue; // never copy outside the ref dir
    const dest = join(dir, tile);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(join(dirname(surface.dnaPath), tile), dest).catch(() => undefined);
  }
  await writeJson(paths.dna, DesignDna, dna);
  await writeJson(paths.blendJson, BlendRecipe, recipe);
  await compileRef({ dnaId: input.name, dnaPath: paths.dna, raw, dna });
  return { ...result, written: true };
}
