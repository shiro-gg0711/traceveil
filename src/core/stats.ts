// Pure numeric helpers used by analyzers and checks.

export const round = (v: number, digits = 2) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

/** Weighted median: the smallest value whose cumulative weight reaches half of the total. */
export function weightedMedian(items: { value: number; weight: number }[]): number {
  const s = items.filter((i) => i.weight > 0).sort((a, b) => a.value - b.value);
  const total = s.reduce((acc, i) => acc + i.weight, 0);
  let acc = 0;
  for (const i of s) {
    acc += i.weight;
    if (acc >= total / 2) return i.value;
  }
  return 0;
}

/** Value with the largest accumulated weight (ties → smaller value). */
export function weightedMode(items: { value: number; weight: number }[]): number {
  const m = new Map<number, number>();
  for (const i of items) m.set(i.value, (m.get(i.value) ?? 0) + i.weight);
  let best = 0;
  let bestW = -1;
  for (const [v, w] of [...m.entries()].sort((a, b) => a[0] - b[0])) {
    if (w > bestW) {
      best = v;
      bestW = w;
    }
  }
  return best;
}

export function isOnGrid(value: number, base: number, tolerance = 0.5): boolean {
  if (base <= 0) return false;
  const r = Math.abs(value) % base;
  return r <= tolerance || base - r <= tolerance;
}

export function onGridRatio(values: number[], base: number): number {
  if (values.length === 0) return 1;
  return values.filter((v) => isOnGrid(v, base)).length / values.length;
}

/** Candidate base units in order of preference. */
export const BASE_UNIT_CANDIDATES = [8, 4, 6, 5] as const;

/**
 * Fit the spacing base unit: first candidate (8, 4, 6, 5) reaching 80% on-grid wins;
 * otherwise the candidate with the best ratio.
 */
export function fitBaseUnit(values: number[]): number {
  const vs = values.filter((v) => Math.abs(v) > 2).map(Math.abs);
  if (vs.length === 0) return 8;
  for (const c of BASE_UNIT_CANDIDATES) if (onGridRatio(vs, c) >= 0.8) return c;
  let best: number = BASE_UNIT_CANDIDATES[0];
  let bestR = -1;
  for (const c of BASE_UNIT_CANDIDATES) {
    const r = onGridRatio(vs, c);
    if (r > bestR) {
      best = c;
      bestR = r;
    }
  }
  return best;
}

/** Geometric mean of consecutive ratios of an ascending scale. */
export function fitScaleRatio(scale: number[]): number {
  const s = [...new Set(scale)].filter((v) => v > 0).sort((a, b) => a - b);
  if (s.length < 2) return 1;
  let logSum = 0;
  for (let i = 1; i < s.length; i++) logSum += Math.log((s[i] ?? 1) / (s[i - 1] ?? 1));
  return Math.exp(logSum / (s.length - 1));
}

/** Snap to the nearest 0.5 px (computed px values can carry sub-pixel noise). */
export const snapHalf = (v: number) => Math.round(v * 2) / 2;

/** Stable descending sort by weight, then ascending by value. */
export function rankByWeight(m: Map<number, number>): { value: number; weight: number }[] {
  return [...m.entries()]
    .map(([value, weight]) => ({ value, weight }))
    .sort((a, b) => b.weight - a.weight || a.value - b.value);
}
