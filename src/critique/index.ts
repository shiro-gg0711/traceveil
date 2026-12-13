import { copyFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { buildTokens } from '../compile/tokens.js';
import { DEFAULT_ROOT, readJson, repoRelative, sha256, writeJson, writeOut } from '../core/fs.js';
import {
  crop,
  decodePng,
  dominantColor,
  encodePng,
  fitLongEdge,
  fitWidth,
  type Img,
  sideBySide,
  strokeRect,
  tiles,
} from '../core/image.js';
import {
  CritiqueReport,
  DesignDna,
  LatestRun,
  SCHEMA_VERSION,
  type Viewport,
  type Violation,
} from '../core/schema.js';
import { analyzePage } from '../extract/analyze/index.js';
import { capture } from '../extract/browser.js';
import { runChecks, score } from './checks.js';
import { renderCritiquePrompt, renderReportMd } from './report-md.js';
import { CROP_LIMIT } from './thresholds.js';

export interface CritiqueOptions {
  url: string;
  dnaPath: string;
  viewport?: Viewport;
  root?: string;
  now?: Date;
  /** Run directory parent (default `<root>/runs`). Delta is computed within it. */
  runsDir?: string;
  /** Write `<runsDir>/latest.json` (default true; the arena keeps its runs out of the loop pointer). */
  updateLatest?: boolean;
}

export interface CritiqueResult {
  report: CritiqueReport;
  exitCode: 0 | 1;
  dir: string;
  reportMdPath: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const formatRunId = (d: Date) =>
  `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

/** A phone-width run against a desktop DNA relaxes desktop-only checks (see MOBILE_RELAXED). */
export const isMobileRun = (target: Viewport, ref: Viewport) => target.width < 768 && ref.width >= 1024;

async function listRunIds(runsDir: string): Promise<string[]> {
  try {
    return (await readdir(runsDir, { withFileTypes: true }))
      .filter((e) => e.isDirectory() && /^\d{8}-\d{6}(-\d+)?$/.test(e.name))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

async function allocateRunId(runsDir: string, now: Date): Promise<string> {
  const existing = new Set(await listRunIds(runsDir));
  const base = formatRunId(now);
  let id = base;
  for (let n = 2; existing.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** Most recent earlier run on the same URL + DNA hash. */
async function previousReport(
  runsDir: string,
  targetUrl: string,
  dnaHash: string,
): Promise<CritiqueReport | null> {
  for (const id of (await listRunIds(runsDir)).reverse()) {
    try {
      const r = await readJson(join(runsDir, id, 'report.json'), CritiqueReport);
      if (r.targetUrl === targetUrl && r.dnaHash === dnaHash) return r;
    } catch {
      // incomplete or foreign run directory: skip
    }
  }
  return null;
}

function computeDelta(prev: CritiqueReport | null, current: Violation[]): CritiqueReport['delta'] {
  const cur = new Set(current.map((v) => v.id));
  if (!prev) return { previousRunId: null, fixed: 0, new: current.length, remaining: current.length };
  const before = new Set(prev.violations.map((v) => v.id));
  return {
    previousRunId: prev.runId,
    fixed: [...before].filter((id) => !cur.has(id)).length,
    new: [...cur].filter((id) => !before.has(id)).length,
    remaining: current.length,
  };
}

async function writePng(path: string, img: Img) {
  await writeOut(path, encodePng(img));
  return repoRelative(path);
}

export async function runCritique(opts: CritiqueOptions): Promise<CritiqueResult> {
  const root = opts.root ?? DEFAULT_ROOT;
  const runsDir = opts.runsDir ?? join(root, 'runs');
  const rawDna = await readFile(opts.dnaPath, 'utf8');
  const dna = DesignDna.parse(JSON.parse(rawDna));
  const dnaHash = sha256(rawDna);
  const viewport = opts.viewport ?? dna.source.viewport;

  const { page, screenshot } = await capture(opts.url, viewport);
  const measured = analyzePage(page, { allowColors: dna.color.palette.map((p) => p.hex) });
  const violations = runChecks({
    page,
    measured,
    dna,
    tokens: buildTokens(dna),
    sampleBg: (rect) => dominantColor(screenshot, rect),
    mobile: isMobileRun(viewport, dna.source.viewport),
  });

  await mkdir(runsDir, { recursive: true });
  const prev = await previousReport(runsDir, opts.url, dnaHash);
  const runId = await allocateRunId(runsDir, opts.now ?? new Date());
  const dir = join(runsDir, runId);
  const shots = join(dir, 'shots');
  await mkdir(shots, { recursive: true });

  // Images: target tiles, reference tiles, side-by-side pairs, violation crops.
  const images: CritiqueReport['images'] = [];
  const targetTiles = tiles(fitWidth(screenshot));
  const refDir = dirname(opts.dnaPath);
  const refTiles: (Img | null)[] = [];
  for (const [i, rel] of dna.source.screenshotTiles.entries()) {
    const src = join(refDir, rel);
    try {
      const dest = join(shots, `ref-${pad(i + 1)}.png`);
      await copyFile(src, dest);
      refTiles.push(decodePng(await readFile(dest)));
      images.push({ kind: 'ref', path: repoRelative(dest) });
    } catch {
      refTiles.push(null);
    }
  }
  for (const [i, t] of targetTiles.entries()) {
    images.push({ kind: 'target', path: await writePng(join(shots, `target-${pad(i + 1)}.png`), t) });
  }
  for (const [i, t] of targetTiles.entries()) {
    const sbs = sideBySide(refTiles[i] ?? null, t);
    images.push({
      kind: 'side-by-side',
      path: await writePng(join(shots, `side-by-side-${pad(i + 1)}.png`), sbs),
    });
  }
  const cropped = new Set<string>();
  for (const v of violations) {
    if (cropped.size >= CROP_LIMIT) break;
    if (!v.rect || cropped.has(v.selector) || v.rect.y >= screenshot.height) continue;
    const margin = 24;
    const area = {
      x: v.rect.x - margin,
      y: v.rect.y - margin,
      w: v.rect.w + 2 * margin,
      h: Math.min(v.rect.h, 1200) + 2 * margin,
    };
    const img = crop(screenshot, area);
    const ox = Math.max(0, Math.floor(area.x));
    const oy = Math.max(0, Math.floor(area.y));
    strokeRect(img, { x: v.rect.x - ox, y: v.rect.y - oy, w: v.rect.w, h: v.rect.h });
    v.crop = await writePng(join(shots, `v-${v.id}.png`), fitLongEdge(img));
    images.push({ kind: 'violation', path: v.crop });
    cropped.add(v.selector);
  }

  const counts = {
    error: violations.filter((v) => v.severity === 'error').length,
    warn: violations.filter((v) => v.severity === 'warn').length,
  };
  const report = await writeJson(join(dir, 'report.json'), CritiqueReport, {
    schemaVersion: SCHEMA_VERSION,
    runId,
    createdAt: (opts.now ?? new Date()).toISOString(),
    targetUrl: opts.url,
    dnaPath: repoRelative(opts.dnaPath),
    dnaHash,
    verdict: counts.error > 0 ? 'fail' : 'pass',
    score: score(violations),
    counts,
    delta: computeDelta(prev, violations),
    measured,
    violations,
    images,
  } satisfies CritiqueReport);
  const exitCode = counts.error > 0 ? 1 : 0;
  const reportMdPath = join(dir, 'report.md');
  await writeOut(reportMdPath, renderReportMd(report, dna, exitCode));
  await writeOut(join(dir, 'critique-prompt.md'), renderCritiquePrompt(report, dna));
  if (opts.updateLatest === false) return { report, exitCode, dir, reportMdPath };
  await writeJson(join(runsDir, 'latest.json'), LatestRun, {
    runId,
    dir: repoRelative(dir),
    report: repoRelative(reportMdPath),
    verdict: report.verdict,
    exitCode,
  });
  return { report, exitCode, dir, reportMdPath };
}
