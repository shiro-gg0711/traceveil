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
  measureMin: 45,
  measureMax: 90,
  measureFactor: 1.2,
  /** Accent area below this share of the page is noise (anti-aliasing) and never fails. */
  accentAreaFloor: 0.005,
} as const;

export const SCORE_PENALTY = { error: 5, warn: 1 } as const;
/** Max violations listed in report.md; the rest are summarized per check. */
export const REPORT_LIST_LIMIT = 50;
/** Violations that get a crop image. */
export const CROP_LIMIT = 10;
