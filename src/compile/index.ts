import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readJson, repoRelative, sha256, writeOut } from '../core/fs.js';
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
