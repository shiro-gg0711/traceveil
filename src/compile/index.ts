import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { readJson, repoRelative, sha256, writeOut } from '../core/fs.js';
import type { ResolvedDna } from '../core/refs.js';
import { DesignDna } from '../core/schema.js';
import { compileRulesMd } from './rules-md.js';
import { compileTokensCss } from './tokens-css.js';

export async function runCompile(opts: { dnaPath: string; outDir: string }) {
  const raw = await readFile(opts.dnaPath, 'utf8');
  const dna = await readJson(opts.dnaPath, DesignDna);
  const meta = { dnaPath: repoRelative(opts.dnaPath), dnaHash: sha256(raw) };
  const tokensPath = join(opts.outDir, 'tokens.css');
  const rulesPath = join(opts.outDir, '.claude', 'rules', 'design.md');
  await writeOut(tokensPath, compileTokensCss(dna, meta));
  await writeOut(rulesPath, compileRulesMd(dna, { ...meta, tokensPath: repoRelative(tokensPath) }));
  return { tokensPath, rulesPath };
}

/** tokens.css + design.md for a ref, written beside its design-dna.json. */
export async function compileRef(r: ResolvedDna) {
  const dir = dirname(r.dnaPath);
  const meta = { dnaPath: repoRelative(r.dnaPath), dnaHash: sha256(r.raw) };
  const tokensPath = join(dir, 'tokens.css');
  const designPath = join(dir, 'design.md');
  const tokensCss = compileTokensCss(r.dna, meta);
  const designMd = compileRulesMd(r.dna, { ...meta, tokensPath: repoRelative(tokensPath) });
  await writeOut(tokensPath, tokensCss);
  await writeOut(designPath, designMd);
  return { tokensCss, designMd, tokensPath, designPath };
}
