// Token model shared by the compilers and the critique `fix` hints. Pure.
import { deltaEHex } from '../core/color.js';
import type { DesignDna } from '../core/schema.js';
import { round } from '../core/stats.js';
import { PILL_RADIUS } from '../extract/analyze/shape.js';

export interface Token {
  name: string; // CSS custom property, e.g. --font-size-base
  value: string; // CSS value
  group:
    | 'color'
    | 'font-family'
    | 'font-size'
    | 'line-height'
    | 'letter-spacing'
    | 'space'
    | 'radius'
    | 'shadow'
    | 'layout';
  num?: number; // numeric px value (sizes, spacing, radii)
}

const UP = [
  'lg',
  'xl',
  '2xl',
  '3xl',
  '4xl',
  '5xl',
  '6xl',
  '7xl',
  '8xl',
  '9xl',
  '10xl',
  '11xl',
  '12xl',
  '13xl',
  '14xl',
];
const DOWN = ['sm', 'xs', '2xs', '3xs', '4xs', '5xs', '6xs', '7xs'];
const RADII = ['sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl', '5xl'];

function genericFor(family: string): string {
  const f = family.toLowerCase();
  if (/mono|code|courier/.test(f)) return 'monospace';
  if (/serif|georgia|times|garamond|mincho|baskerville/.test(f) && !/sans/.test(f)) return 'serif';
  return 'sans-serif';
}

const quoteFamily = (f: string) =>
  /^[a-z-]+$/i.test(f) && ['serif', 'sans-serif', 'monospace', 'system-ui'].includes(f) ? f : `"${f}"`;

export function buildTokens(dna: DesignDna): Token[] {
  const out: Token[] = [];

  const roleCount = new Map<string, number>();
  for (const p of dna.color.palette) {
    const n = (roleCount.get(p.role) ?? 0) + 1;
    roleCount.set(p.role, n);
    out.push({ name: `--color-${p.role}${n > 1 ? `-${n}` : ''}`, value: p.hex, group: 'color' });
  }

  let other = 0;
  for (const f of dna.typography.families) {
    const name = f.role === 'other' ? `--font-family-other-${++other}` : `--font-family-${f.role}`;
    if (out.some((t) => t.name === name)) continue;
    out.push({ name, value: `${quoteFamily(f.family)}, ${genericFor(f.family)}`, group: 'font-family' });
  }

  const sizes = [...dna.typography.scale].sort((a, b) => a - b);
  const bodyIdx = sizes.indexOf(dna.typography.bodySize);
  sizes.forEach((px, i) => {
    let step: string;
    if (bodyIdx < 0) step = String(i + 1);
    else if (i === bodyIdx) step = 'base';
    else if (i > bodyIdx) step = UP[i - bodyIdx - 1] ?? `up-${i - bodyIdx}`;
    else step = DOWN[bodyIdx - i - 1] ?? `down-${bodyIdx - i}`;
    out.push({ name: `--font-size-${step}`, value: `${px}px`, group: 'font-size', num: px });
  });

  out.push({
    name: '--line-height-body',
    value: String(dna.typography.lineHeight.body || 1.5),
    group: 'line-height',
  });
  out.push({
    name: '--line-height-heading',
    value: String(dna.typography.lineHeight.heading || 1.2),
    group: 'line-height',
  });
  out.push({
    name: '--letter-spacing-heading',
    value: `${dna.typography.headingLetterSpacingEm}em`,
    group: 'letter-spacing',
  });

  const base = dna.spacing.baseUnit;
  out.push({ name: '--space-unit', value: `${base}px`, group: 'space', num: base });
  for (const px of dna.spacing.scale) {
    const mult = round(px / base, 2);
    out.push({
      name: `--space-${String(mult).replace('.', '-')}`,
      value: `${px}px`,
      group: 'space',
      num: px,
    });
  }

  let r = 0;
  for (const { px } of dna.shape.radii) {
    const name =
      px === 0 ? '--radius-none' : px >= PILL_RADIUS ? '--radius-full' : `--radius-${RADII[r++] ?? r}`;
    out.push({ name, value: px >= PILL_RADIUS ? '9999px' : `${px}px`, group: 'radius', num: px });
  }

  dna.shape.shadows.forEach((s, i) => {
    out.push({ name: `--shadow-${i + 1}`, value: s, group: 'shadow' });
  });

  if (dna.layout.contentMaxWidth > 0) {
    out.push({
      name: '--content-max-width',
      value: `${dna.layout.contentMaxWidth}px`,
      group: 'layout',
      num: dna.layout.contentMaxWidth,
    });
  }
  // CJK measures count full-width characters (1 char = 1em); Latin uses ch (width of "0").
  const unit = dna.layout.measureScript === 'cjk' ? 'em' : 'ch';
  out.push({
    name: '--measure',
    value: `${Math.round(dna.layout.measureChars || 66)}${unit}`,
    group: 'layout',
  });
  return out;
}

/** Closest numeric token of a group (for `fix` hints). */
export function nearestToken(tokens: Token[], group: Token['group'], px: number): Token | undefined {
  return tokens
    .filter((t) => t.group === group && t.num !== undefined)
    .sort(
      (a, b) => Math.abs((a.num ?? 0) - px) - Math.abs((b.num ?? 0) - px) || (a.num ?? 0) - (b.num ?? 0),
    )[0];
}

export function nearestColorToken(tokens: Token[], hex: string, role?: string): Token | undefined {
  const colors = tokens.filter((t) => t.group === 'color');
  const pool = role ? colors.filter((t) => t.name.startsWith(`--color-${role}`)) : [];
  const ranked = (pool.length ? pool : colors).sort(
    (a, b) => deltaEHex(a.value, hex) - deltaEHex(b.value, hex) || a.name.localeCompare(b.name),
  );
  return ranked[0];
}

export const tokenRef = (t: Token | undefined) => (t ? `var(${t.name}) (${t.value})` : 'a DNA token');
