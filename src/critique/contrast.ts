// WCAG 2.x text contrast (SPEC §3.4 a11y.contrast). Pure.
import { contrastRatio, flatten, parseCssColor, type Rgb } from '../core/color.js';
import type { CollectedElement, Rect } from '../core/schema.js';

/** WCAG AA minimums. */
export const AA = { normal: 4.5, large: 3 } as const;

/** WCAG "large text": ≥ 24px, or ≥ 18.66px (14pt) bold. */
export const isLargeText = (el: Pick<CollectedElement, 'fontSize' | 'fontWeight'>) =>
  el.fontSize >= 24 || (el.fontSize >= 18.66 && el.fontWeight >= 700);

/** Running body text (not headings or controls) fails as an error; short UI text only warns. */
export const isBodyText = (el: CollectedElement) =>
  el.heading === 0 && !el.interactive && el.textLength >= 30;

const WHITE: Rgb = { r: 255, g: 255, b: 255 };

/** Composite the element's background chain (top-down, ending opaque) over the white canvas. */
export function cssBackdrop(chain: string[]): Rgb {
  let rgb = WHITE;
  for (const css of [...chain].reverse()) {
    const c = parseCssColor(css);
    if (c) rgb = flatten(c, rgb);
  }
  return rgb;
}

export interface ContrastResult {
  fg: Rgb;
  bg: Rgb;
  ratio: number;
  min: number;
  source: 'css' | 'screenshot';
}

/**
 * Contrast of an element's own text against what is behind it. CSS backgrounds are used when known;
 * the screenshot sample (if available) decides when a background image is involved or when the CSS
 * result fails — positioned overlays (hero text over <img>/<video>) are not ancestors, so the CSS
 * chain alone would report false failures. Null when the element has no measurable own text.
 */
export function textContrast(
  el: CollectedElement,
  sampleBg?: (rect: Rect) => Rgb | null,
): ContrastResult | null {
  if (el.textLength === 0 || el.rect.w < 2 || el.rect.h < 2) return null;
  const color = parseCssColor(el.color);
  if (!color || color.a < 0.1) return null;
  const min = isLargeText(el) ? AA.large : AA.normal;
  const measure = (bg: Rgb, source: ContrastResult['source']): ContrastResult => {
    const fg = flatten(color, bg);
    return { fg, bg, ratio: Math.round(contrastRatio(fg, bg) * 100) / 100, min, source };
  };
  const css = el.bgImage ? null : measure(cssBackdrop(el.bgChain), 'css');
  if (css && css.ratio >= min) return css;
  const sampled = sampleBg?.(el.rect);
  if (sampled) return measure(sampled, 'screenshot');
  return css; // no screenshot: CSS verdict, or null for background images
}
