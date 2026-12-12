import type { CollectedElement, CollectedPage } from '../../core/schema.js';
import {
  fitScaleRatio,
  median,
  rankByWeight,
  round,
  snapHalf,
  weightedMedian,
  weightedMode,
} from '../../core/stats.js';

/** Fallback for `line-height: normal` (font metrics vary; 1.2 is the common default). */
export const NORMAL_LINE_HEIGHT = 1.2;
const MAX_SCALE_STEPS = 16;

export const primaryFamily = (fontFamily: string) =>
  (fontFamily.split(',')[0] ?? '').trim().replace(/^["']|["']$/g, '');

export const textElements = (page: CollectedPage) =>
  page.elements.filter((e) => e.textLength > 0 && e.fontSize > 0);

const isBodyText = (e: CollectedElement) => e.heading === 0 && !e.interactive;
const lineHeightRatio = (e: CollectedElement) =>
  e.lineHeight === null ? NORMAL_LINE_HEIGHT : e.lineHeight / e.fontSize;

export function analyzeTypography(page: CollectedPage) {
  const texts = textElements(page);
  const total = texts.reduce((a, e) => a + e.textLength, 0) || 1;

  const famUsage = new Map<string, { all: number; heading: number; body: number }>();
  for (const e of texts) {
    const f = primaryFamily(e.fontFamily);
    const u = famUsage.get(f) ?? { all: 0, heading: 0, body: 0 };
    u.all += e.textLength;
    if (e.heading > 0) u.heading += e.textLength;
    else u.body += e.textLength;
    famUsage.set(f, u);
  }
  const famRanked = [...famUsage.entries()].sort((a, b) => b[1].all - a[1].all || a[0].localeCompare(b[0]));
  const bodyFamily = [...famRanked].sort((a, b) => b[1].body - a[1].body || a[0].localeCompare(b[0]))[0]?.[0];
  const headingFamily = [...famRanked].sort(
    (a, b) => b[1].heading - a[1].heading || a[0].localeCompare(b[0]),
  )[0];
  const families = famRanked.slice(0, 6).map(([family, u]) => ({
    family,
    role:
      family === bodyFamily
        ? ('body' as const)
        : headingFamily && family === headingFamily[0] && headingFamily[1].heading > 0
          ? ('heading' as const)
          : ('other' as const),
    usageRatio: round(u.all / total, 4),
  }));

  const sizeWeight = new Map<number, number>();
  for (const e of texts) {
    const s = snapHalf(e.fontSize);
    sizeWeight.set(s, (sizeWeight.get(s) ?? 0) + e.textLength);
  }
  const scale = rankByWeight(sizeWeight)
    .slice(0, MAX_SCALE_STEPS)
    .map((s) => s.value)
    .sort((a, b) => a - b);

  const bodyCandidates = texts.filter(isBodyText);
  const bodyPool = bodyCandidates.length > 0 ? bodyCandidates : texts;
  const bodySize = weightedMode(bodyPool.map((e) => ({ value: snapHalf(e.fontSize), weight: e.textLength })));
  const h1s = texts.filter((e) => e.heading === 1);
  const h1Size = h1s.length > 0 ? Math.max(...h1s.map((e) => snapHalf(e.fontSize))) : Math.max(0, ...scale);
  const jumpRatio = bodySize > 0 ? round(h1Size / bodySize, 2) : 0;
  const headings = texts.filter((e) => e.heading > 0 && e.heading <= 3);
  const display = headings.filter((e) => e.fontSize >= 2 * bodySize);

  return {
    families,
    scale,
    bodySize,
    h1Size,
    jumpRatio,
    scaleRatio: round(fitScaleRatio(scale), 3),
    weights: [...new Set(texts.map((e) => e.fontWeight))].sort((a, b) => a - b),
    lineHeight: {
      body: round(
        weightedMedian(bodyPool.map((e) => ({ value: lineHeightRatio(e), weight: e.textLength }))),
        2,
      ),
      heading: round(median(headings.map(lineHeightRatio)), 2),
    },
    // Letter spacing matters on display headings (≥ 2× body); smaller headings usually keep 0.
    headingLetterSpacingEm: round(
      median((display.length ? display : headings).map((e) => (e.letterSpacing ?? 0) / e.fontSize)),
      3,
    ),
  };
}
