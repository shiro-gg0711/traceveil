import type { CritiqueReport, DesignDna, Violation } from '../core/schema.js';
import { REPORT_LIST_LIMIT } from './thresholds.js';

const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

function violationLine(v: Violation, n: number): string {
  const snippet = v.snippet ? ` "${esc(v.snippet)}"` : '';
  const crop = v.crop ? ` — crop: ${v.crop}` : '';
  return `${n}. **${v.severity}** \`${v.check}\` \`${v.selector}\`${snippet}\n   ${esc(v.property)}: ${esc(v.actual)} (expected ${esc(v.expected)}) → **fix:** ${esc(v.fix)}${crop}`;
}

/** Pure: report → report.md. The first lines carry the verdict, score, counts and delta. */
export function renderReportMd(r: CritiqueReport, dna: DesignDna, exitCode: number): string {
  const d = r.delta;
  const deltaLine = d.previousRunId
    ? `delta vs ${d.previousRunId}: fixed ${d.fixed} · new ${d.new} · remaining ${d.remaining}`
    : `delta: first run for this URL + DNA · remaining ${d.remaining}`;
  const listed = r.violations.slice(0, REPORT_LIST_LIMIT);
  const rest = r.violations.slice(REPORT_LIST_LIMIT);
  const restByCheck = new Map<string, number>();
  for (const v of rest) restByCheck.set(v.check, (restByCheck.get(v.check) ?? 0) + 1);
  const img = (kind: string) => r.images.filter((i) => i.kind === kind).map((i) => `- ${i.path}`);
  const m = r.measured;
  const row = (name: string, target: string | number, ref: string | number) =>
    `| ${name} | ${target} | ${ref} |`;

  return [
    `# ${r.verdict.toUpperCase()} — score ${r.score}/100 — ${r.counts.error} errors, ${r.counts.warn} warns`,
    '',
    `- ${deltaLine}`,
    `- exit code ${exitCode} (0 pass / 1 error-severity violations / 2 tool error)`,
    `- target ${r.targetUrl}`,
    `- DNA ${r.dnaPath} (sha256 ${r.dnaHash.slice(0, 12)}) · run ${r.runId}`,
    `- look first: ${r.images.find((i) => i.kind === 'side-by-side')?.path ?? r.images[0]?.path ?? 'no images'}`,
    '',
    `## Violations (${r.violations.length}${rest.length ? `, first ${REPORT_LIST_LIMIT} listed` : ''})`,
    '',
    ...(listed.length ? listed.map((v, i) => violationLine(v, i + 1)) : ['None.']),
    ...(rest.length
      ? ['', `Not listed: ${[...restByCheck].map(([c, n]) => `${c} × ${n}`).join(', ')} (see report.json).`]
      : []),
    '',
    '## Images (repo-relative; open with the Read tool)',
    '',
    'side-by-side = reference (left) | target (right), 50% scale, same tile index:',
    ...img('side-by-side'),
    'violation crops (element outlined in red):',
    ...(img('violation').length ? img('violation') : ['- none']),
    'full-size target tiles:',
    ...img('target'),
    '',
    '## Measured (target vs DNA)',
    '',
    '| metric | target | DNA |',
    '|---|---|---|',
    row('accent area ratio', m.color.accentAreaRatio, dna.color.accentAreaRatio),
    row('accent hues', m.color.accentHueCount, dna.color.accentHueCount),
    row('font families', m.typography.families.length, dna.typography.families.length),
    row(
      'body / h1 px',
      `${m.typography.bodySize} / ${m.typography.h1Size}`,
      `${dna.typography.bodySize} / ${dna.typography.h1Size}`,
    ),
    row('jump ratio h1/body', m.typography.jumpRatio, dna.typography.jumpRatio),
    row('type scale', m.typography.scale.join(' '), dna.typography.scale.join(' ')),
    row(
      'spacing base / on-grid',
      `${m.spacing.baseUnit} / ${m.spacing.onGridRatio}`,
      `${dna.spacing.baseUnit} / ${dna.spacing.onGridRatio}`,
    ),
    row('radii', m.shape.radii.map((x) => x.px).join(' '), dna.shape.radii.map((x) => x.px).join(' ')),
    row('distinct shadows', m.shape.shadowCount, dna.shape.shadowCount),
    row('measure (chars/line)', m.layout.measureChars, dna.layout.measureChars),
    row('centered text ratio', m.slop.centeredTextRatio, dna.slop.centeredTextRatio),
    '',
    'Fix with tokens (`var(--…)`), never raw px/hex. Rerun until exit code 0; stop if `remaining` has not',
    'decreased for 3 consecutive runs and report to the user.',
    '',
  ].join('\n');
}

/** Pure: VLM prompt for a visual review of the same run (no API call is made). */
export function renderCritiquePrompt(r: CritiqueReport, dna: DesignDna): string {
  const sbs = r.images.filter((i) => i.kind === 'side-by-side').map((i) => `- ${i.path}`);
  const crops = r.images.filter((i) => i.kind === 'violation').map((i) => `- ${i.path}`);
  return [
    '# Visual critique prompt',
    '',
    'You are reviewing a generated web page against a reference design. Judge only what is measurable or',
    'directly visible; do not use adjectives such as "modern" or "clean" as reasons.',
    '',
    '## Images',
    '',
    'Each side-by-side image shows the reference (left) and the target (right) at 50% scale, same scroll range:',
    ...sbs,
    'Crops of deterministic violations (element outlined in red):',
    ...(crops.length ? crops : ['- none']),
    '',
    '## Reference rules (from the Design DNA)',
    '',
    `- Palette: ${dna.color.palette.map((p) => `${p.hex} (${p.role}, ${Math.round(p.areaRatio * 1000) / 10}%)`).join(', ')}`,
    `- Accent area ${dna.color.accentAreaRatio}; accent hues ${dna.color.accentHueCount}`,
    `- Type scale ${dna.typography.scale.join('/')}px; body ${dna.typography.bodySize}px; h1/body ${dna.typography.jumpRatio}`,
    `- Spacing base ${dna.spacing.baseUnit}px; section gap median ${dna.spacing.sectionGapMedian}px`,
    `- Radii ${dna.shape.radii.map((x) => x.px).join('/')}px; shadows ${dna.shape.shadowCount}; content width ${dna.layout.contentMaxWidth}px`,
    `- Never: ${dna.antiSlop.map((c) => c.id).join(', ')}`,
    '',
    `## Deterministic result: ${r.verdict.toUpperCase()} (score ${r.score}, ${r.counts.error} errors, ${r.counts.warn} warns)`,
    '',
    '## What to look for (things the DOM ruler cannot see)',
    '',
    '1. Visual hierarchy: is the first heading clearly dominant, with the same size contrast as the reference?',
    '2. Density and rhythm: do section gaps and block spacing match the reference, or is the target cramped/sparse?',
    '3. Color balance: is the accent used as sparingly and in the same kinds of places as in the reference?',
    '4. Alignment: are text blocks left-aligned on a shared edge, or centered everywhere?',
    '5. Decoration: gradients, glows, oversized shadows or uniform pill shapes the reference does not use.',
    '',
    'Answer as a list. For each issue: tile index, region (top/middle/bottom), what differs, and the token-based',
    'fix (e.g. `padding-block: var(--space-12)`). Do not repeat issues already listed in report.md.',
    '',
  ].join('\n');
}
