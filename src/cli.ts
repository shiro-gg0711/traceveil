#!/usr/bin/env node
// CLI: `npm run dna -- …` in this repo, or the `design-dna` bin elsewhere: <extract|compile|critique|arena|blend> …
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { defaultArenaSpec, readContent, runArena } from './arena/index.js';
import { runBlend } from './blend/index.js';
import { runCompile } from './compile/index.js';
import { parseViewport, repoRelative } from './core/fs.js';
import { runCritique } from './critique/index.js';
import { runExtract } from './extract/index.js';

const USAGE = `Usage (outside this repo, replace "npm run dna --" with "design-dna"):
  npm run dna -- extract <url> --name <ref> [--viewport 1440x900] [--json]
  npm run dna -- compile <design-dna.json> --out <dir> [--json]
  npm run dna -- critique <url> --dna <design-dna.json> [--viewport 1440x900] [--json]
  npm run dna -- arena <arena.json> [--json]
  npm run dna -- arena --id <arena> --dna <dnaId> [--content examples/arena-content.json] [--json]
  npm run dna -- blend <dna> <dna> [<dna>] --name <ref> --palette <dna> --typography <dna>
                 --spacing <dna> --surface <dna> [--accent <dna>] [--strict] [--dry-run] [--json]

Common: --root <dir> (default .dna)
critique exit codes: 0 pass, 1 error-severity violations, 2 tool error
blend exit codes: 0 written (contrast fixed if needed), 1 contrast pairs fail (nothing written), 2 tool error`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      id: { type: 'string' },
      content: { type: 'string' },
      out: { type: 'string' },
      dna: { type: 'string' },
      viewport: { type: 'string' },
      root: { type: 'string' },
      palette: { type: 'string' },
      typography: { type: 'string' },
      spacing: { type: 'string' },
      surface: { type: 'string' },
      accent: { type: 'string' },
      strict: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [cmd, target] = positionals;
  if (values.help || !cmd) {
    console.log(USAGE);
    return values.help ? 0 : 2;
  }
  const viewport = values.viewport ? parseViewport(values.viewport) : undefined;
  const print = (human: string, machine: unknown) =>
    console.log(values.json ? JSON.stringify(machine, null, 2) : human);

  switch (cmd) {
    case 'extract': {
      if (!target || !values.name) throw new Error('extract needs <url> and --name');
      const r = await runExtract({ url: target, name: values.name, viewport, root: values.root });
      const t = r.dna.typography;
      print(
        [
          `extracted ${r.dna.source.url} in ${(r.ms / 1000).toFixed(1)}s → ${repoRelative(r.dnaPath)}`,
          `palette ${r.dna.color.palette.length} colors (accent area ${r.dna.color.accentAreaRatio}, hues ${r.dna.color.accentHueCount})`,
          `type body ${t.bodySize}px h1 ${t.h1Size}px jump ${t.jumpRatio} scale [${t.scale.join(', ')}]`,
          `spacing base ${r.dna.spacing.baseUnit}px on-grid ${r.dna.spacing.onGridRatio}; radii [${r.dna.shape.radii.map((x) => x.px).join(', ')}]`,
          `anti-slop ${r.dna.antiSlop.length} rules${r.dna.notes.length ? `; notes: ${r.dna.notes.join(' | ')}` : ''}`,
        ].join('\n'),
        { dnaPath: repoRelative(r.dnaPath), ms: r.ms, dna: r.dna },
      );
      return 0;
    }
    case 'compile': {
      if (!target || !values.out) throw new Error('compile needs <design-dna.json> and --out');
      const r = await runCompile({ dnaPath: target, outDir: values.out });
      print(`wrote ${repoRelative(r.tokensPath)}\nwrote ${repoRelative(r.rulesPath)}`, {
        tokens: repoRelative(r.tokensPath),
        rules: repoRelative(r.rulesPath),
      });
      return 0;
    }
    case 'critique': {
      if (!target || !values.dna) throw new Error('critique needs <url> and --dna');
      const r = await runCritique({ url: target, dnaPath: values.dna, viewport, root: values.root });
      const { report } = r;
      print(
        `${report.verdict.toUpperCase()} score ${report.score} (${report.counts.error} errors, ${report.counts.warn} warns) ` +
          `fixed ${report.delta.fixed} new ${report.delta.new} remaining ${report.delta.remaining}\n` +
          `report: ${repoRelative(r.reportMdPath)}`,
        {
          runId: report.runId,
          verdict: report.verdict,
          score: report.score,
          counts: report.counts,
          delta: report.delta,
          report: repoRelative(r.reportMdPath),
          exitCode: r.exitCode,
        },
      );
      return r.exitCode;
    }
    case 'arena': {
      const spec = target
        ? JSON.parse(await readFile(target, 'utf8'))
        : values.id && values.dna
          ? defaultArenaSpec(
              values.id,
              values.dna,
              await readContent(values.content ?? 'examples/arena-content.json'),
            )
          : null;
      if (!spec) throw new Error('arena needs <arena.json>, or --id and --dna (a DNA id)');
      const r = await runArena({ spec, root: values.root });
      const byId = new Map(r.variants.map((v) => [v.id, v]));
      print(
        [
          `arena ${r.arenaId} (DNA ${r.dnaId}) — best first:`,
          ...r.ranking.map((id, i) => {
            const v = byId.get(id);
            if (!v) return id;
            const s = (x: typeof v.pc) => `${x.score} (${x.counts.error}E/${x.counts.warn}W)`;
            return `${i + 1}. ${v.id.padEnd(18)} score ${v.score}  PC ${s(v.pc)}  SP ${s(v.sp)}`;
          }),
          `result: ${repoRelative(`${values.root ?? '.dna'}/arenas/${r.arenaId}/result.json`)}`,
        ].join('\n'),
        r,
      );
      return 0;
    }
    case 'blend': {
      const sources = positionals.slice(1);
      const { palette, typography, spacing, surface } = values;
      if (sources.length < 2 || !values.name || !palette || !typography || !spacing || !surface) {
        throw new Error('blend needs 2-3 DNAs, --name and --palette/--typography/--spacing/--surface');
      }
      const r = await runBlend(
        {
          name: values.name,
          sources,
          axes: { palette, typography, spacing, surface },
          accent: values.accent,
          contrast: values.strict ? 'strict' : 'fix',
          dryRun: values['dry-run'],
        },
        { root: values.root },
      );
      const c = r.recipe.contrast;
      print(
        [
          `blend ${r.dnaId}: ${Object.entries(r.recipe.axes)
            .map(([k, v]) => `${k}←${v}`)
            .join(' ')} accent←${r.recipe.accent}`,
          `contrast ${c.pairs.filter((p) => p.ok).length}/${c.pairs.length} pairs pass, ${c.adjustments.length} fixed`,
          ...c.adjustments.map(
            (a) => `  fix ${a.token} ${a.from} → ${a.to} (${a.pair} ${a.ratioBefore} → ${a.ratioAfter}:1)`,
          ),
          ...c.warnings.map((w) => `  warn ${w}`),
          r.written
            ? `wrote ${repoRelative(r.paths.dna)}, tokens.css, design.md, blend.json`
            : r.ok
              ? 'dry run: nothing written'
              : 'contrast pairs fail (strict): nothing written',
        ].join('\n'),
        { ok: r.ok, written: r.written, dnaId: r.dnaId, recipe: r.recipe, paths: r.paths },
      );
      return r.ok ? 0 : 1;
    }
    default:
      console.error(`unknown command "${cmd}"\n\n${USAGE}`);
      return 2;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(`error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 2;
  },
);
