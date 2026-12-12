import { parseCssColor } from '../../core/color.js';
import type { CollectedElement, CollectedPage } from '../../core/schema.js';
import { round, snapHalf } from '../../core/stats.js';

/** Radius value used for percentage radii (pills / circles). */
export const PILL_RADIUS = 9999;

export const hasShadow = (e: CollectedElement) => e.boxShadow !== '' && e.boxShadow !== 'none';
export const hasBorder = (e: CollectedElement) => e.borderWidth.some((w) => w > 0);

/** Elements with a visible box: a background, a border, or a shadow. */
export function boxedElements(page: CollectedPage): CollectedElement[] {
  return page.elements.filter((e) => {
    if (e.rect.w <= 0 || e.rect.h <= 0 || e.tag === 'html' || e.tag === 'body') return false;
    const bg = parseCssColor(e.backgroundColor);
    return (bg !== null && bg.a > 0) || e.backgroundImage !== 'none' || hasBorder(e) || hasShadow(e);
  });
}

export function analyzeShape(page: CollectedPage) {
  const boxed = boxedElements(page);
  const n = boxed.length || 1;
  const radiusCount = new Map<number, number>();
  for (const e of boxed) {
    const r = e.borderRadius >= PILL_RADIUS ? PILL_RADIUS : snapHalf(e.borderRadius);
    radiusCount.set(r, (radiusCount.get(r) ?? 0) + 1);
  }
  const radii = [...radiusCount.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, 8)
    .map(([px, c]) => ({ px, usageRatio: round(c / n, 4) }))
    .sort((a, b) => a.px - b.px);

  const borderWidths = [
    ...new Set(boxed.flatMap((e) => e.borderWidth.filter((w) => w > 0).map(snapHalf))),
  ].sort((a, b) => a - b);
  const shadowCount = new Map<string, number>();
  for (const e of boxed)
    if (hasShadow(e)) shadowCount.set(e.boxShadow, (shadowCount.get(e.boxShadow) ?? 0) + 1);
  const shadows = [...shadowCount.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([s]) => s);

  return {
    radii,
    borderWidths,
    borderUsageRatio: round(boxed.filter(hasBorder).length / n, 4),
    shadowCount: shadows.length,
    shadows: shadows.slice(0, 4),
  };
}
