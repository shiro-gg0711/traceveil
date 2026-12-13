/** Default tolerances of the deterministic checks (SPEC §3.4). */
export const TOL = {
  paletteDeltaE: 5,
  accentAreaFactor: 1.5,
  accentHueSlack: 1,
  fontSizePx: 0.5,
  jumpRatioFactor: 0.8,
  onGridSlack: 0.1,
  radiusPx: 1,
  shadowSlack: 1,
  /** Base median chars/line by script; CJK counts full-width characters. */
  measure: { latin: [45, 90], cjk: [20, 45] } as Record<'latin' | 'cjk', readonly [number, number]>,
  measureFactor: 1.2,
  /** Accent area below this share of the page is noise (anti-aliasing) and never fails. */
  accentAreaFloor: 0.005,
} as const;

/**
 * Allowed median measure for a target written in `script`. When the DNA was measured in the same
 * script its value narrows the band (≤ DNA × factor) and may lower the floor (DNA / factor), so the
 * result always satisfies min ≤ max.
 */
export function measureBounds(
  dna: { measureChars: number; measureScript: 'latin' | 'cjk' },
  script: 'latin' | 'cjk',
): { min: number; max: number } {
  const [baseMin, baseMax] = TOL.measure[script];
  if (dna.measureChars <= 0 || dna.measureScript !== script) return { min: baseMin, max: baseMax };
  const r = (n: number) => Math.round(n * 10) / 10;
  const max = r(Math.min(baseMax, dna.measureChars * TOL.measureFactor));
  const min = r(Math.min(baseMin, dna.measureChars / TOL.measureFactor, max));
  return { min, max };
}

export const SCORE_PENALTY = { error: 5, warn: 1 } as const;
/** Max violations listed in report.md; the rest are summarized per check. */
export const REPORT_LIST_LIMIT = 50;
/** Violations that get a crop image. */
export const CROP_LIMIT = 10;

/** Checks calibrated on the desktop reference; on a narrow viewport they only warn. */
export const MOBILE_RELAXED: ReadonlySet<string> = new Set(['type.jump-ratio', 'layout.measure']);
