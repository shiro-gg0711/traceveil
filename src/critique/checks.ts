// Deterministic checks (SPEC §3.4). Pure functions over CollectedPage + Measured + DNA.
import { createHash } from 'node:crypto';
import { nearestColorToken, nearestToken, type Token, tokenRef } from '../compile/tokens.js';
import {
  contrastRatio,
  deltaE2000,
  flatten,
  hexToRgb,
  parseCssColor,
  type Rgb,
  rgbToHex,
  rgbToLab,
} from '../core/color.js';
import type {
  CollectedElement,
  CollectedPage,
  DesignDna,
  Measured,
  Rect,
  Severity,
  Violation,
} from '../core/schema.js';
import { isOnGrid, onGridRatio, round, snapHalf } from '../core/stats.js';
import { pageBackdrop } from '../extract/analyze/color.js';
import { boxedElements, hasShadow, PILL_RADIUS } from '../extract/analyze/shape.js';
import {
  centeredTextBlocks,
  hasEmojiIcon,
  isPurpleGradient,
  paletteLabs,
  readMetric,
  satisfies,
  uniformRadius,
} from '../extract/analyze/slop.js';
import { allSpacingValues, spacingValues } from '../extract/analyze/spacing.js';
import { primaryFamily, textElements } from '../extract/analyze/typography.js';
import { isBodyText, textContrast } from './contrast.js';
import { MOBILE_RELAXED, measureBounds, TOL } from './thresholds.js';

export interface CheckContext {
  page: CollectedPage;
  measured: Measured;
  dna: DesignDna;
  tokens: Token[];
  /** Backdrop color behind a rect, sampled from the target screenshot (critique runs only). */
  sampleBg?: (rect: Rect) => Rgb | null;
  /** Narrow viewport against a desktop DNA: desktop-only checks are downgraded to warn. */
  mobile?: boolean;
}

interface Draft {
  check: string;
  severity: Severity;
  el?: CollectedElement;
  property: string;
  actual: string;
  expected: string;
  token?: Token;
  fix: string;
}

export const violationId = (check: string, selector: string, property: string) =>
  createHash('sha1').update(`${check}|${selector}|${property}`).digest('hex').slice(0, 10);

function mk(d: Draft): Violation {
  const selector = d.el?.selector ?? 'html';
  return {
    id: violationId(d.check, selector, d.property),
    check: d.check,
    severity: d.severity,
    selector,
    snippet: (d.el?.text ?? '').slice(0, 40),
    property: d.property,
    actual: d.actual,
    expected: d.expected,
    token: d.token?.name ?? null,
    fix: d.fix,
    order: d.el?.i ?? -1,
    rect: d.el && d.el.rect.w > 0 && d.el.rect.h > 0 ? d.el.rect : null,
    crop: null,
  };
}

// ------------------------------------------------------------------------------- per element

function offPalette(ctx: CheckContext): Violation[] {
  const backdrop = pageBackdrop(ctx.page);
  const palette = ctx.dna.color.palette.map((p) => rgbToLab(hexToRgb(p.hex)));
  const allowed = ctx.dna.color.allowedColors.map((p) => rgbToLab(hexToRgb(p.hex)));
  const out: Violation[] = [];
  const test = (el: CollectedElement, property: string, css: string, role: string) => {
    const c = parseCssColor(css);
    if (!c || c.a < (property === 'color' ? 0.1 : 0.5)) return;
    const hex = rgbToHex(flatten(c, backdrop));
    const lab = rgbToLab(hexToRgb(hex));
    const min = Math.min(...palette.map((p) => deltaE2000(p, lab)));
    if (min <= TOL.paletteDeltaE) return;
    if (allowed.some((p) => deltaE2000(p, lab) <= TOL.paletteDeltaE)) return;
    const token = nearestColorToken(ctx.tokens, hex, role);
    out.push(
      mk({
        check: 'color.off-palette',
        severity: 'error',
        el,
        property,
        actual: hex,
        expected: `palette or allowed color within ΔE2000 ${TOL.paletteDeltaE} (nearest palette ΔE ${round(min, 1)})`,
        token,
        fix: `${property}: ${hex} → ${tokenRef(token)}`,
      }),
    );
  };
  for (const el of ctx.page.elements) {
    if (el.textLength > 0) test(el, 'color', el.color, 'text');
    if (el.rect.w > 0 && el.rect.h > 0) test(el, 'background-color', el.backgroundColor, 'surface');
  }
  return out;
}

function offScale(ctx: CheckContext): Violation[] {
  const scale = ctx.dna.typography.scale;
  return textElements(ctx.page)
    .filter((el) => !scale.some((s) => Math.abs(s - el.fontSize) <= TOL.fontSizePx))
    .map((el) => {
      const token = nearestToken(ctx.tokens, 'font-size', el.fontSize);
      return mk({
        check: 'type.off-scale',
        severity: 'error',
        el,
        property: 'font-size',
        actual: `${snapHalf(el.fontSize)}px`,
        expected: `one of ${scale.join('/')}px (± ${TOL.fontSizePx})`,
        token,
        fix: `font-size: ${snapHalf(el.fontSize)}px → ${tokenRef(token)}`,
      });
    });
}

function offGrid(ctx: CheckContext): Violation[] {
  const base = ctx.dna.spacing.baseUnit;
  const out: Violation[] = [];
  for (const el of ctx.page.elements) {
    for (const { property, value } of spacingValues(el)) {
      if (isOnGrid(value, base)) continue;
      const token = nearestToken(ctx.tokens, 'space', value);
      out.push(
        mk({
          check: 'space.off-grid',
          severity: 'warn',
          el,
          property,
          actual: `${value}px`,
          expected: `multiple of ${base}px`,
          token,
          fix: `${property}: ${value}px → ${tokenRef(token)}`,
        }),
      );
    }
  }
  return out;
}

function radiusSet(ctx: CheckContext): Violation[] {
  const set = ctx.dna.shape.radii.map((r) => r.px);
  return boxedElements(ctx.page)
    .filter((el) => el.borderRadius > 0)
    .filter((el) => {
      const r = Math.min(el.borderRadius, PILL_RADIUS);
      return !set.some((s) => Math.abs(s - r) <= TOL.radiusPx);
    })
    .map((el) => {
      const token = nearestToken(ctx.tokens, 'radius', el.borderRadius);
      const actual = el.borderRadius >= PILL_RADIUS ? 'pill (50%/9999px)' : `${snapHalf(el.borderRadius)}px`;
      return mk({
        check: 'shape.radius-set',
        severity: 'warn',
        el,
        property: 'border-radius',
        actual,
        expected: `one of ${set.map((s) => (s >= PILL_RADIUS ? 'full' : `${s}px`)).join('/')}`,
        token,
        fix: `border-radius: ${actual} → ${tokenRef(token)}`,
      });
    });
}

function contrast(ctx: CheckContext): Violation[] {
  const textTokens = ctx.tokens.filter((t) => t.group === 'color' && t.name.startsWith('--color-text'));
  const out: Violation[] = [];
  for (const el of ctx.page.elements) {
    const r = textContrast(el, ctx.sampleBg);
    if (!r || r.ratio >= r.min) continue;
    const fg = rgbToHex(r.fg);
    const bg = rgbToHex(r.bg);
    // Suggest the DNA text color with the best contrast on this backdrop.
    const token = [...textTokens].sort(
      (a, b) =>
        contrastRatio(hexToRgb(b.value), r.bg) - contrastRatio(hexToRgb(a.value), r.bg) ||
        a.name.localeCompare(b.name),
    )[0];
    out.push(
      mk({
        check: 'a11y.contrast',
        severity: isBodyText(el) ? 'error' : 'warn',
        el,
        property: 'color',
        actual: `${r.ratio}:1 (${fg} on ${bg}, ${r.source})`,
        expected: `≥ ${r.min}:1 (WCAG AA${r.min < 4.5 ? ', large text' : ''})`,
        token,
        fix: token
          ? `color: ${fg} → ${tokenRef(token)} (${round(contrastRatio(hexToRgb(token.value), r.bg), 2)}:1), or change the background`
          : 'Raise the text/background contrast.',
      }),
    );
  }
  return out;
}

// ------------------------------------------------------------------------------- page level

function pageChecks(ctx: CheckContext): Violation[] {
  const { measured: m, dna, page } = ctx;
  const out: Violation[] = [];
  const texts = textElements(page);
  const h1 = page.elements.find((e) => e.heading === 1 && e.textLength > 0) ?? texts[0];

  const accentMax = Math.max(dna.color.accentAreaRatio * TOL.accentAreaFactor, TOL.accentAreaFloor);
  if (m.color.accentAreaRatio > accentMax) {
    out.push(
      mk({
        check: 'color.accent-area',
        severity: 'error',
        property: 'accent area ratio',
        actual: String(m.color.accentAreaRatio),
        expected: `≤ ${round(accentMax, 4)} (DNA ${dna.color.accentAreaRatio} × ${TOL.accentAreaFactor})`,
        fix: 'Reduce saturated (OKLCH chroma > 0.08) fills; use --color-background/--color-surface for large areas.',
      }),
    );
  }
  if (m.color.accentHueCount > dna.color.accentHueCount + TOL.accentHueSlack) {
    out.push(
      mk({
        check: 'color.accent-hues',
        severity: 'warn',
        property: 'accent hue count',
        actual: String(m.color.accentHueCount),
        expected: `≤ ${dna.color.accentHueCount + TOL.accentHueSlack}`,
        fix: 'Use only the --color-accent* tokens for saturated colors.',
      }),
    );
  }
  const minJump = round(dna.typography.jumpRatio * TOL.jumpRatioFactor, 2);
  if (m.typography.jumpRatio < minJump) {
    const token = nearestToken(ctx.tokens, 'font-size', dna.typography.h1Size);
    out.push(
      mk({
        check: 'type.jump-ratio',
        severity: 'error',
        el: h1,
        property: 'h1/body ratio',
        actual: `${m.typography.jumpRatio} (h1 ${m.typography.h1Size}px / body ${m.typography.bodySize}px)`,
        expected: `≥ ${minJump} (DNA ${dna.typography.jumpRatio})`,
        token,
        fix: `h1 font-size: ${m.typography.h1Size}px → ${tokenRef(token)}`,
      }),
    );
  }
  if (m.typography.families.length > dna.typography.families.length) {
    const known = new Set(dna.typography.families.map((f) => f.family.toLowerCase()));
    const el = texts.find((e) => !known.has(primaryFamily(e.fontFamily).toLowerCase()));
    out.push(
      mk({
        check: 'type.family-count',
        severity: 'error',
        el,
        property: 'font-family count',
        actual: `${m.typography.families.length} (${m.typography.families.map((f) => f.family).join(', ')})`,
        expected: `≤ ${dna.typography.families.length} (${dna.typography.families.map((f) => f.family).join(', ')})`,
        fix: 'Use only var(--font-family-*) tokens.',
      }),
    );
  }
  const grid = onGridRatio(allSpacingValues(page), dna.spacing.baseUnit);
  const minGrid = round(dna.spacing.onGridRatio - TOL.onGridSlack, 3);
  if (grid < minGrid) {
    out.push(
      mk({
        check: 'space.on-grid-ratio',
        severity: 'error',
        property: 'on-grid ratio',
        actual: String(round(grid, 3)),
        expected: `≥ ${minGrid} (base ${dna.spacing.baseUnit}px)`,
        fix: 'Replace raw margin/padding/gap values with var(--space-*) tokens.',
      }),
    );
  }
  if (m.shape.shadowCount > dna.shape.shadowCount + TOL.shadowSlack) {
    out.push(
      mk({
        check: 'shape.shadow-variants',
        severity: 'warn',
        el: boxedElements(page).find(hasShadow),
        property: 'distinct box-shadows',
        actual: String(m.shape.shadowCount),
        expected: `≤ ${dna.shape.shadowCount + TOL.shadowSlack}`,
        fix: 'Use only var(--shadow-*) tokens (or none).',
      }),
    );
  }
  const measure = m.layout.measureChars;
  const bounds = measureBounds(dna.layout, m.layout.measureScript);
  if (measure > 0 && (measure < bounds.min || measure > bounds.max)) {
    const unit = m.layout.measureScript === 'cjk' ? 'full-width chars' : 'chars';
    out.push(
      mk({
        check: 'layout.measure',
        severity: 'warn',
        el: page.elements.find((e) => e.measure !== null),
        property: 'median chars per line',
        actual: `${measure} (${m.layout.measureScript})`,
        expected: `${bounds.min}–${bounds.max} ${unit}`,
        fix: 'max-width: var(--measure) on text blocks.',
      }),
    );
  }
  return out;
}

function slopRepresentative(page: CollectedPage, id: string, dna: DesignDna): CollectedElement | undefined {
  switch (id) {
    case 'slop.gradient-purple': {
      const allow = paletteLabs(dna.color.palette.map((p) => p.hex));
      return page.elements.find((e) => isPurpleGradient(e, allow));
    }
    case 'slop.radius-uniform':
      return uniformRadius(page).elements[0];
    case 'slop.center-everything':
      return centeredTextBlocks(page).centered[0];
    case 'slop.shadow-soup':
      return boxedElements(page).find(hasShadow);
    case 'slop.flat-hierarchy':
      return page.elements.find((e) => e.heading === 1 && e.textLength > 0);
    case 'slop.emoji-icons':
      return page.elements.find(hasEmojiIcon);
    default:
      return page.elements.find((e) => e.tag === 'body');
  }
}

function slopChecks(ctx: CheckContext): Violation[] {
  return ctx.dna.antiSlop.flatMap((c) => {
    const actual = readMetric(ctx.measured, c.metric);
    if (satisfies(actual, c.op, c.value)) return [];
    return [
      mk({
        check: c.id,
        severity: c.severity,
        el: slopRepresentative(ctx.page, c.id, ctx.dna),
        property: c.metric,
        actual: String(actual),
        expected: `${c.op} ${c.value}`,
        fix: c.description,
      }),
    ];
  });
}

const SEVERITY_RANK: Record<Severity, number> = { error: 0, warn: 1 };

/** All checks; stable order: severity, then document order, then id. Duplicate ids are dropped. */
export function runChecks(ctx: CheckContext): Violation[] {
  const all = [
    ...pageChecks(ctx),
    ...slopChecks(ctx),
    ...offPalette(ctx),
    ...offScale(ctx),
    ...offGrid(ctx),
    ...radiusSet(ctx),
    ...contrast(ctx),
  ].map((v) => (ctx.mobile && MOBILE_RELAXED.has(v.check) ? { ...v, severity: 'warn' as const } : v));
  const seen = new Set<string>();
  return all
    .filter((v) => {
      if (seen.has(v.id)) return false;
      seen.add(v.id);
      return true;
    })
    .sort(
      (a, b) =>
        SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
        a.order - b.order ||
        a.id.localeCompare(b.id),
    );
}

export function score(violations: Violation[]): number {
  const e = violations.filter((v) => v.severity === 'error').length;
  const w = violations.length - e;
  return Math.max(0, 100 - e * 5 - w);
}
