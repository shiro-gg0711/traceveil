import type { CollectedElement, CollectedPage } from '../../core/schema.js';
import { fitBaseUnit, isOnGrid, median, onGridRatio, round, snapHalf } from '../../core/stats.js';

/** Values at or below this are hairlines, not spacing decisions. */
export const SPACING_IGNORE_PX = 2;
const MAX_SCALE_STEPS = 12;

export const SPACING_PROPS = [
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'row-gap',
  'column-gap',
] as const;

/** Every spacing value of an element with its CSS property name (values ≤ 2px dropped). */
export function spacingValues(el: CollectedElement): { property: string; value: number }[] {
  const raw = [...el.margin, ...el.padding, ...el.gap];
  const out: { property: string; value: number }[] = [];
  raw.forEach((v, idx) => {
    const value = snapHalf(Math.abs(v));
    if (value > SPACING_IGNORE_PX) out.push({ property: SPACING_PROPS[idx] ?? 'spacing', value });
  });
  return out;
}

export function allSpacingValues(page: CollectedPage): number[] {
  return page.elements.flatMap((e) => spacingValues(e).map((s) => s.value));
}

export function analyzeSpacing(page: CollectedPage) {
  const values = allSpacingValues(page);
  const baseUnit = fitBaseUnit(values);
  const counts = new Map<number, number>();
  for (const v of values) if (isOnGrid(v, baseUnit)) counts.set(v, (counts.get(v) ?? 0) + 1);
  const minCount = values.length > 40 ? 2 : 1;
  const scale = [...counts.entries()]
    .filter(([, c]) => c >= minCount)
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, MAX_SCALE_STEPS)
    .map(([v]) => v)
    .sort((a, b) => a - b);

  const sections = page.elements.filter((e) => e.section).sort((a, b) => a.rect.y - b.rect.y);
  const gaps: number[] = [];
  sections.forEach((s, idx) => {
    for (const p of [s.padding[0] ?? 0, s.padding[2] ?? 0]) if (p > SPACING_IGNORE_PX) gaps.push(p);
    const next = sections[idx + 1];
    if (next) {
      const between = next.rect.y - (s.rect.y + s.rect.h);
      if (between > SPACING_IGNORE_PX) gaps.push(between);
    }
  });

  return {
    baseUnit,
    scale,
    onGridRatio: round(onGridRatio(values, baseUnit), 3),
    sectionGapMedian: snapHalf(median(gaps)),
  };
}
