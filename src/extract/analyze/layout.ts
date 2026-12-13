import type { CollectedPage } from '../../core/schema.js';
import { median, round } from '../../core/stats.js';
import { textElements } from './typography.js';

export function analyzeLayout(page: CollectedPage) {
  const texts = textElements(page).filter((e) => e.rect.w > 0 && e.rect.w < page.viewport.width - 1);
  const contentMaxWidth = Math.round(Math.max(0, ...texts.map((e) => e.rect.w)));
  const measures = page.elements.map((e) => e.measure).filter((m): m is number => m !== null && m > 0);
  return { contentMaxWidth, measureChars: round(median(measures), 1) };
}
