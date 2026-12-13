import {
  deltaE2000,
  extractCssColors,
  flatten,
  hexToRgb,
  type Lab,
  rgbToLab,
  rgbToOklch,
} from '../../core/color.js';
import type { AntiSlopConstraint, CollectedElement, CollectedPage, Measured } from '../../core/schema.js';
import { round } from '../../core/stats.js';
import { boxedElements, PILL_RADIUS } from './shape.js';
import { primaryFamily, textElements } from './typography.js';

/**
 * Indigo → violet → purple in OKLCH. Starts above pure/royal blues (#0000ff 264°, #3a65ed 266°)
 * so blue brand colors are not flagged; #6366f1 (277°), #8b5cf6 (293°), #a855f7 (304°) are.
 */
export const PURPLE_HUE: [number, number] = [272, 320];
/** Gradient stops within this ΔE2000 of a reference palette color are the reference's own colors. */
export const PALETTE_ALLOW_DE = 5;
export const DEFAULT_FONTS = [
  'inter',
  'system-ui',
  'arial',
  '-apple-system',
  'blinkmacsystemfont',
  'sans-serif',
];

/** Lab values of palette hexes, for `allow` lists. */
export const paletteLabs = (hexes: string[]): Lab[] => hexes.map((h) => rgbToLab(hexToRgb(h)));

/** A gradient with a purple stop; stops matching an `allow`ed (reference palette) color are ignored. */
export function isPurpleGradient(e: CollectedElement, allow: Lab[] = []): boolean {
  if (!e.backgroundImage.includes('gradient')) return false;
  return extractCssColors(e.backgroundImage).some((c) => {
    const { C, h } = rgbToOklch(c);
    if (C <= 0.05 || h < PURPLE_HUE[0] || h > PURPLE_HUE[1]) return false;
    const lab = rgbToLab(flatten(c));
    return !allow.some((a) => deltaE2000(a, lab) <= PALETTE_ALLOW_DE);
  });
}

/** Any visible element whose own text contains an emoji glyph (cards, labels, lists, headings, buttons…). */
export const hasEmojiIcon = (e: CollectedElement) => e.emojiCount > 0;

export function centeredTextBlocks(page: CollectedPage) {
  const blocks = textElements(page).filter((e) => !e.interactive);
  return { blocks, centered: blocks.filter((e) => e.textAlign === 'center') };
}

/** Radius ≥ 12px shared by (almost) every rounded element, if any. */
export function uniformRadius(page: CollectedPage): {
  radius: number;
  ratio: number;
  elements: CollectedElement[];
} {
  const rounded = boxedElements(page).filter((e) => e.borderRadius > 0 && e.borderRadius < PILL_RADIUS);
  if (rounded.length < 3) return { radius: 0, ratio: 0, elements: [] };
  const counts = new Map<number, number>();
  for (const e of rounded)
    counts.set(Math.round(e.borderRadius), (counts.get(Math.round(e.borderRadius)) ?? 0) + 1);
  const [radius, count] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? [0, 0];
  if (radius < 12) return { radius, ratio: 0, elements: [] };
  return {
    radius,
    ratio: count / rounded.length,
    elements: rounded.filter((e) => Math.round(e.borderRadius) === radius),
  };
}

export function analyzeSlop(page: CollectedPage, bodyFamily: string | undefined, allow: Lab[] = []) {
  const pageArea = page.viewport.width * Math.max(page.pageHeight, 1);
  const purpleArea = page.elements
    .filter((e) => isPurpleGradient(e, allow))
    .reduce((a, e) => a + e.rect.w * e.rect.h, 0);
  const { blocks, centered } = centeredTextBlocks(page);
  return {
    purpleGradientAreaRatio: round(Math.min(1, purpleArea / pageArea), 4),
    uniformRadiusRatio: round(uniformRadius(page).ratio, 4),
    centeredTextRatio: round(blocks.length ? centered.length / blocks.length : 0, 4),
    emojiIconCount: page.elements.reduce((a, e) => a + e.emojiCount, 0),
    defaultFontPrimary: bodyFamily && DEFAULT_FONTS.includes(bodyFamily.toLowerCase()) ? 1 : 0,
  };
}

export const bodyFamilyOf = (page: CollectedPage) => {
  const usage = new Map<string, number>();
  for (const e of textElements(page)) {
    if (e.heading > 0) continue;
    const f = primaryFamily(e.fontFamily);
    usage.set(f, (usage.get(f) ?? 0) + e.textLength);
  }
  return [...usage.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
};

// ---------------------------------------------------------------------------------------------
// Anti-Slop constraints (SPEC §3.5)

type Draft = Omit<AntiSlopConstraint, 'origin'>;

export const DEFAULT_ANTI_SLOP: Draft[] = [
  {
    id: 'slop.gradient-purple',
    description:
      'No gradient with a stop hue in 272-320deg (OKLCH, indigo to purple) covering more than 5% of the page; reference palette colors are exempt',
    metric: 'slop.purpleGradientAreaRatio',
    op: '<=',
    value: 0.05,
    severity: 'error',
  },
  {
    id: 'slop.radius-uniform',
    description: 'Rounded elements must not all share one radius >= 12px (share must stay < 0.9)',
    metric: 'slop.uniformRadiusRatio',
    op: '<',
    value: 0.9,
    severity: 'warn',
  },
  {
    id: 'slop.center-everything',
    description: 'At most 60% of text blocks may use text-align: center',
    metric: 'slop.centeredTextRatio',
    op: '<=',
    value: 0.6,
    severity: 'warn',
  },
  {
    id: 'slop.shadow-soup',
    description: 'At most 2 distinct box-shadow values',
    metric: 'shape.shadowCount',
    op: '<=',
    value: 2,
    severity: 'warn',
  },
  {
    id: 'slop.flat-hierarchy',
    description: 'h1/body font-size jump ratio must be >= 2.0',
    metric: 'typography.jumpRatio',
    op: '>=',
    value: 2,
    severity: 'error',
  },
  {
    id: 'slop.emoji-icons',
    description: 'No emoji glyphs in any visible text (headings, buttons, cards, labels, lists)',
    metric: 'slop.emojiIconCount',
    op: '<=',
    value: 0,
    severity: 'error',
  },
  {
    id: 'slop.default-font',
    description: 'Primary body family must not be only a system default (Inter, system-ui, Arial)',
    metric: 'slop.defaultFontPrimary',
    op: '==',
    value: 0,
    severity: 'warn',
  },
];

export function readMetric(m: Measured, path: string): number {
  let cur: unknown = m;
  for (const key of path.split('.')) cur = (cur as Record<string, unknown> | undefined)?.[key];
  if (typeof cur !== 'number') throw new Error(`metric ${path} is not a number`);
  return cur;
}

export function satisfies(actual: number, op: AntiSlopConstraint['op'], value: number): boolean {
  switch (op) {
    case '<=':
      return actual <= value;
    case '>=':
      return actual >= value;
    case '<':
      return actual < value;
    case '>':
      return actual > value;
    case '==':
      return actual === value;
  }
}

/** Defaults, minus those the reference itself measurably violates (dropped with a note). */
export function deriveAntiSlop(measured: Measured): { antiSlop: AntiSlopConstraint[]; notes: string[] } {
  const antiSlop: AntiSlopConstraint[] = [];
  const notes: string[] = [];
  for (const d of DEFAULT_ANTI_SLOP) {
    const actual = readMetric(measured, d.metric);
    if (satisfies(actual, d.op, d.value)) antiSlop.push({ ...d, origin: 'default' });
    else notes.push(`${d.id} dropped: reference measures ${d.metric} = ${actual} (rule: ${d.op} ${d.value})`);
  }
  return { antiSlop, notes };
}
