import type { CollectedPage } from '../../core/schema.js';
import { median, round } from '../../core/stats.js';
import { textElements } from './typography.js';

/** Weighted CJK share at or above which a page's measure is counted in full-width characters. */
export const CJK_SCRIPT_THRESHOLD = 0.5;

/** Script of the page's running text: measured blocks if any, else all text, weighted by length. */
export function measureScriptOf(page: CollectedPage): 'latin' | 'cjk' {
  const measured = page.elements.filter((e) => e.measure !== null && e.measure > 0);
  const pool = measured.length ? measured : textElements(page);
  const total = pool.reduce((a, e) => a + e.textLength, 0);
  if (total === 0) return 'latin';
  const cjk = pool.reduce((a, e) => a + e.cjkRatio * e.textLength, 0) / total;
  return cjk >= CJK_SCRIPT_THRESHOLD ? 'cjk' : 'latin';
}

export function analyzeLayout(page: CollectedPage) {
  const texts = textElements(page).filter((e) => e.rect.w > 0 && e.rect.w < page.viewport.width - 1);
  const contentMaxWidth = Math.round(Math.max(0, ...texts.map((e) => e.rect.w)));
  const measures = page.elements.map((e) => e.measure).filter((m): m is number => m !== null && m > 0);
  return {
    contentMaxWidth,
    measureChars: round(median(measures), 1),
    measureScript: measureScriptOf(page),
  };
}
