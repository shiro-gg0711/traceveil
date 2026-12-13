// MCP tool handlers (pure orchestration over the CLI core). Transport-free so they are unit-tested
// directly; src/mcp/server.ts only registers them.
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import { runBlend } from '../blend/index.js';
import { BlendInput } from '../blend/schema.js';
import { compileRef, runCompile } from '../compile/index.js';
import { DEFAULT_ROOT, repoRelative } from '../core/fs.js';
import { resolveDna } from '../core/refs.js';
import { type DesignDna, Viewport } from '../core/schema.js';
import { runCritique } from '../critique/index.js';
import { runExtract } from '../extract/index.js';

export interface ToolEnv {
  /** Data root (default `.dna`), relative to the studio working directory. */
  root?: string;
  /** Injected for unit tests; default to the real Playwright-backed core functions. */
  extract?: typeof runExtract;
  critique?: typeof runCritique;
}

/** A file the caller can open: path relative to the studio root, plus the absolute path. */
export const FileRef = z.object({ path: z.string(), absPath: z.string() });
export type FileRef = z.infer<typeof FileRef>;
const fileRef = (p: string): FileRef => ({ path: repoRelative(p), absPath: resolve(p) });

// ------------------------------------------------------------------------------- inputs

export const ExtractDnaInput = z.object({
  urls: z.array(z.string().url()).min(1).max(5).describe('Public http(s) reference URLs (one DNA per URL).'),
  names: z
    .array(z.string())
    .optional()
    .describe('Optional DNA ids, same order as urls (letters, digits, . _ -). Default: from the host name.'),
  viewport: Viewport.optional().describe('Default 1440x900.'),
});
export type ExtractDnaInput = z.infer<typeof ExtractDnaInput>;

export const GetDesignRulesInput = z.object({
  projectOrDnaId: z
    .string()
    .min(1)
    .describe('A DNA id (from extract_dna), an Arena id, or a path to a design-dna.json.'),
});
export type GetDesignRulesInput = z.infer<typeof GetDesignRulesInput>;

export const RunCriticInput = z.object({
  targetUrl: z.string().url().describe('Page to critique (http(s) or file:// URL, e.g. your dev server).'),
  dnaId: z.string().min(1).describe('DNA id, Arena id, or design-dna.json path (as for get_design_rules).'),
  viewport: Viewport.optional().describe(
    "Default: the DNA's viewport. Width < 768 relaxes desktop-only checks.",
  ),
});
export type RunCriticInput = z.infer<typeof RunCriticInput>;

export const ApplyDesignRulesInput = z.object({
  dnaId: z.string().min(1).describe('DNA id, Arena id, or design-dna.json path (as for get_design_rules).'),
  outDir: z
    .string()
    .optional()
    .describe(
      'Directory inside the project to write tokens.css and .claude/rules/design.md into, relative to the project root. Default: the project root.',
    ),
});
export type ApplyDesignRulesInput = z.infer<typeof ApplyDesignRulesInput>;

export const BlendDnaInput = BlendInput;
export type BlendDnaInput = z.input<typeof BlendDnaInput>;

// ------------------------------------------------------------------------------- helpers

/** DNA id from a URL: host without www, plus the first path segment when present. */
export function defaultDnaId(url: string): string {
  const u = new URL(url);
  const seg = u.pathname.split('/').find(Boolean) ?? '';
  const raw = [u.hostname.replace(/^www\./, ''), seg].filter(Boolean).join('-');
  const id = raw
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, 64);
  return id || 'ref';
}

export function dnaSummary(dna: DesignDna) {
  return {
    url: dna.source.url,
    palette: [...dna.color.palette]
      .sort((a, b) => b.areaRatio - a.areaRatio)
      .slice(0, 6)
      .map((p) => ({ hex: p.hex, role: p.role, areaRatio: p.areaRatio })),
    accentAreaRatio: dna.color.accentAreaRatio,
    bodySize: dna.typography.bodySize,
    h1Size: dna.typography.h1Size,
    jumpRatio: dna.typography.jumpRatio,
    families: dna.typography.families.map((f) => f.family),
    baseUnit: dna.spacing.baseUnit,
    measure: `${dna.layout.measureChars} ${dna.layout.measureScript}`,
    antiSlopCount: dna.antiSlop.length,
    notes: dna.notes,
  };
}

// ------------------------------------------------------------------------------- tools

export async function extractDna(input: ExtractDnaInput, env: ToolEnv = {}) {
  const root = env.root ?? DEFAULT_ROOT;
  const extract = env.extract ?? runExtract;
  const used = new Set<string>();
  const results = [];
  for (const [i, url] of input.urls.entries()) {
    let dnaId = input.names?.[i] ?? defaultDnaId(url);
    for (let n = 2; used.has(dnaId); n++) dnaId = `${input.names?.[i] ?? defaultDnaId(url)}-${n}`;
    used.add(dnaId);
    try {
      const r = await extract({ url, name: dnaId, root, viewport: input.viewport });
      const resolved = { dnaId, dnaPath: r.dnaPath, raw: await readFile(r.dnaPath, 'utf8'), dna: r.dna };
      const c = await compileRef(resolved);
      results.push({
        url,
        dnaId,
        ok: true as const,
        files: { dna: fileRef(r.dnaPath), tokensCss: fileRef(c.tokensPath), designMd: fileRef(c.designPath) },
        summary: dnaSummary(r.dna),
        ms: r.ms,
      });
    } catch (err) {
      results.push({
        url,
        dnaId,
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { results };
}

export async function getDesignRules(input: GetDesignRulesInput, env: ToolEnv = {}) {
  const r = await resolveDna(input.projectOrDnaId, env.root);
  const c = await compileRef(r);
  return {
    dnaId: r.dnaId,
    files: { dna: fileRef(r.dnaPath), tokensCss: fileRef(c.tokensPath), designMd: fileRef(c.designPath) },
    summary: dnaSummary(r.dna),
    tokensCss: c.tokensCss,
    designMd: c.designMd,
  };
}

/** Violations returned inline (the full list is in report.md / report.json). */
export const CRITIC_VIOLATION_LIMIT = 20;

export async function runCritic(input: RunCriticInput, env: ToolEnv = {}) {
  const url = new URL(input.targetUrl);
  if (!/^(https?|file):$/.test(url.protocol)) throw new Error('targetUrl must be http(s) or file://');
  const r = await resolveDna(input.dnaId, env.root);
  const critique = env.critique ?? runCritique;
  const res = await critique({ url: url.href, dnaPath: r.dnaPath, viewport: input.viewport, root: env.root });
  const { report } = res;
  const promptPath = join(res.dir, 'critique-prompt.md');
  const critiquePrompt = await readFile(promptPath, 'utf8').catch(() => '');
  return {
    runId: report.runId,
    dnaId: r.dnaId,
    verdict: report.verdict,
    exitCode: res.exitCode,
    score: report.score,
    counts: report.counts,
    delta: report.delta,
    violations: report.violations.slice(0, CRITIC_VIOLATION_LIMIT).map((v) => ({
      id: v.id,
      check: v.check,
      severity: v.severity,
      selector: v.selector,
      actual: v.actual,
      expected: v.expected,
      fix: v.fix,
      crop: v.crop ? fileRef(v.crop) : null,
    })),
    violationsTotal: report.violations.length,
    images: report.images.map((i) => ({ kind: i.kind, ...fileRef(i.path) })),
    reportMd: fileRef(res.reportMdPath),
    critiquePrompt,
    next:
      res.exitCode === 0
        ? 'PASS: no error-severity violations. Warnings are optional polish.'
        : 'Fix each violation with the token in its fix line (open the side-by-side and crop images first), then call run_critic again. Stop when delta.remaining has not decreased for 3 runs and report to the user.',
  };
}

/** Resolve `outDir` under the project root (cwd); refuse absolute paths and `..` escapes. */
export function projectDir(outDir = '.'): string {
  const abs = resolve(outDir);
  const rel = relative(process.cwd(), abs);
  if (isAbsolute(outDir) || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`outDir must be a relative path inside the project root (${process.cwd()})`);
  }
  return abs;
}

export async function applyDesignRules(input: ApplyDesignRulesInput, env: ToolEnv = {}) {
  const r = await resolveDna(input.dnaId, env.root);
  const out = await runCompile({ dnaPath: r.dnaPath, outDir: projectDir(input.outDir) });
  return {
    dnaId: r.dnaId,
    files: { tokensCss: fileRef(out.tokensPath), rules: fileRef(out.rulesPath) },
    next: `Import ${repoRelative(out.tokensPath)} in the app and use only its var(--…) tokens. Claude Code loads ${repoRelative(out.rulesPath)} automatically. Then build the page, start the dev server and call run_critic with dnaId "${r.dnaId}".`,
  };
}

export async function blendDna(input: BlendDnaInput, env: ToolEnv = {}) {
  const r = await runBlend(input, { root: env.root });
  return {
    ok: r.ok,
    written: r.written,
    dnaId: r.dnaId,
    axes: r.recipe.axes,
    accent: r.recipe.accent,
    files: r.written
      ? {
          dna: fileRef(r.paths.dna),
          tokensCss: fileRef(r.paths.tokensCss),
          designMd: fileRef(r.paths.designMd),
          blendJson: fileRef(r.paths.blendJson),
        }
      : null,
    contrast: r.recipe.contrast,
    summary: dnaSummary(r.dna),
    tokensCss: r.tokensCss,
    designMd: r.designMd,
    next: r.written
      ? `Use dnaId "${r.dnaId}" with get_design_rules / run_critic like any extracted DNA.`
      : r.ok
        ? 'Dry run: nothing written. Call again with dryRun false to save.'
        : 'Contrast pairs fail in strict mode: nothing written. Pick other axes, or use contrast "fix".',
  };
}
