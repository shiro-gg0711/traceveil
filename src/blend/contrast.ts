// Contrast integrity for blended palettes (SPEC §Phase 4). Pure.
// Pairs: body text × same-polarity backgrounds 4.5:1, inverse surfaces × background-colored text 4.5:1,
// accents × background 3:1 (WCAG 1.4.11), primary accent × its best label color 4.5:1.
// `fix` moves only OKLCH lightness of the foreground token (hue kept, chroma tapered near the ends),
// the smallest step that passes after hex rounding; backgrounds dominate area and are never moved.
import {
  contrastRatio,
  hexToRgb,
  oklabToRgb,
  type Rgb,
  relativeLuminance,
  rgbToHex,
  rgbToOklab,
  rgbToOklch,
} from '../core/color.js';
import type { PaletteColor } from '../core/schema.js';
import { AA } from '../critique/contrast.js';
import type { ContrastAdjustment, ContrastAudit, ContrastMode, ContrastPair } from './schema.js';

/** WCAG 1.4.11 non-text (UI component) minimum. */
export const UI_MIN = 3;
/** Luminance where black and white text have equal contrast: above = light surface. */
const LIGHT_LUMINANCE = 0.179;

export const ratioOf = (a: string, b: string) => contrastRatio(hexToRgb(a), hexToRgb(b));
const round2 = (v: number) => Math.floor(v * 100) / 100;
const isLight = (h: string) => relativeLuminance(hexToRgb(h)) > LIGHT_LUMINANCE;

/** Token names as compiled into tokens.css (`text-primary`, `surface-2`, …). */
export function paletteTokenNames(palette: PaletteColor[]): string[] {
  const n = new Map<string, number>();
  return palette.map((p) => {
    const k = (n.get(p.role) ?? 0) + 1;
    n.set(p.role, k);
    return k > 1 ? `${p.role}-${k}` : p.role;
  });
}

/** OKLCH → sRGB, reducing chroma (not clipping channels) when out of gamut, so the hue is kept. */
export function oklchToRgbInGamut(L: number, C: number, hDeg: number): Rgb {
  const rad = (hDeg * Math.PI) / 180;
  const lab = (c: number) => ({ L, a: c * Math.cos(rad), b: c * Math.sin(rad) });
  const fits = (c: number) => {
    const want = lab(c);
    const got = rgbToOklab(oklabToRgb(want));
    return Math.hypot(got.L - want.L, got.a - want.a, got.b - want.b) < 1e-3;
  };
  if (fits(C)) return oklabToRgb(lab(C));
  let lo = 0;
  let hi = C;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return oklabToRgb(lab(lo));
}

/**
 * Smallest lightness change of `fg` (toward the side away from `bg`, else the other side) that reaches
 * `min`. Falls back to #000 / #fff (whichever contrasts more) when no lightness reaches it.
 */
export function adjustLightness(fg: string, bg: string, min: number): { hex: string; fallback: boolean } {
  if (ratioOf(fg, bg) >= min) return { hex: fg, fallback: false };
  const lch = rgbToOklch(hexToRgb(fg));
  const { L, h } = lch;
  const C = lch.C < 0.004 ? 0 : lch.C; // keep greys grey (hex rounding noise is not a hue)
  const at = (target: number, t: number) =>
    rgbToHex(oklchToRgbInGamut(L + (target - L) * t, C * (1 - t ** 3), h)); // chroma tapers to reach #000/#fff
  const darker = relativeLuminance(hexToRgb(fg)) <= relativeLuminance(hexToRgb(bg));
  const candidates: { hex: string; dist: number }[] = [];
  for (const target of darker ? [0, 1] : [1, 0]) {
    if (ratioOf(at(target, 1), bg) < min) continue;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (ratioOf(at(target, mid), bg) >= min) hi = mid;
      else lo = mid;
    }
    // Hex rounding can land just below the minimum: step forward until it passes.
    let t = hi;
    while (t < 1 && ratioOf(at(target, t), bg) < min) t = Math.min(1, t + 0.002);
    candidates.push({ hex: at(target, t), dist: Math.abs(target - L) * t });
  }
  candidates.sort((a, b) => a.dist - b.dist);
  const best = candidates[0];
  if (best) return { hex: best.hex, fallback: false };
  const black = '#000000';
  const white = '#ffffff';
  return { hex: ratioOf(black, bg) >= ratioOf(white, bg) ? black : white, fallback: true };
}

/**
 * Label color for text on the primary accent. Prefer a label that already passes 4.5:1 (highest ratio);
 * otherwise the label whose lightness fix also keeps the accent ≥ 3:1 on the background, with the smallest
 * change. (A dark label would lighten the accent and break accent/background on a light page.)
 */
export function pickLabel(accent: string, bg: string, labels: string[]): string {
  const byRatio = [...new Set(labels)].sort(
    (a, b) => ratioOf(b, accent) - ratioOf(a, accent) || a.localeCompare(b),
  );
  const best = byRatio[0] as string;
  if (ratioOf(best, accent) >= AA.normal) return best;
  const L0 = rgbToOklch(hexToRgb(accent)).L;
  const viable = byRatio
    .map((label) => ({ label, hex: adjustLightness(accent, label, AA.normal).hex }))
    .filter((c) => ratioOf(c.hex, bg) >= UI_MIN && ratioOf(c.hex, c.label) >= AA.normal)
    .sort(
      (a, b) => Math.abs(rgbToOklch(hexToRgb(a.hex)).L - L0) - Math.abs(rgbToOklch(hexToRgb(b.hex)).L - L0),
    );
  return viable[0]?.label ?? best;
}

interface PairSpec {
  id: string;
  fg: number | string; // palette index, or a fixed label hex
  bg: number;
  min: number;
  move: 'fg' | 'bg'; // which palette entry may be adjusted
}

/** Check (and in `fix` mode repair) the palette. Returns a new palette; input is not mutated. */
export function auditContrast(
  input: PaletteColor[],
  mode: ContrastMode,
): { palette: PaletteColor[]; audit: ContrastAudit } {
  const palette = input.map((p) => ({ ...p }));
  const names = paletteTokenNames(palette);
  const warnings: string[] = [];
  const adjustments: ContrastAdjustment[] = [];
  const byArea = (role: PaletteColor['role']) =>
    palette
      .map((p, i) => ({ p, i }))
      .filter((x) => x.p.role === role)
      .sort((a, b) => b.p.areaRatio - a.p.areaRatio || a.i - b.i);

  const bg = byArea('background')[0];
  if (!bg) {
    return {
      palette,
      audit: {
        mode,
        pairs: [],
        adjustments,
        warnings: ['no background color in palette: contrast not checked'],
      },
    };
  }
  const bgLight = isLight(bg.p.hex);
  const texts = [...byArea('text-primary'), ...byArea('text-muted')].sort((a, b) => a.i - b.i);
  if (!texts.length) warnings.push('no text color in palette: body text contrast not checked');
  const surfaces = byArea('surface').sort((a, b) => a.i - b.i);
  const sameSurfaces = surfaces.filter((s) => isLight(s.p.hex) === bgLight);
  const inverse = surfaces.filter((s) => isLight(s.p.hex) !== bgLight);
  const accents = byArea('accent');

  const specs: PairSpec[] = [];
  for (const t of texts) {
    for (const s of [bg, ...sameSurfaces]) {
      specs.push({ id: `${names[t.i]}/${names[s.i]}`, fg: t.i, bg: s.i, min: AA.normal, move: 'fg' });
    }
  }
  for (const s of inverse) {
    specs.push({ id: `${names[bg.i]}/${names[s.i]}`, fg: bg.i, bg: s.i, min: AA.normal, move: 'bg' });
  }
  const hexOf = (ref: number | string) => (typeof ref === 'number' ? (palette[ref]?.hex as string) : ref);

  const repair = (batch: PairSpec[]) => {
    if (mode !== 'fix') return;
    for (const s of batch) {
      const fgHex = hexOf(s.fg);
      const bgHex = hexOf(s.bg);
      const before = ratioOf(fgHex, bgHex);
      if (before >= s.min) continue;
      const moveIdx = s.move === 'fg' ? s.fg : s.bg;
      if (typeof moveIdx !== 'number') continue;
      const fixed =
        s.move === 'fg' ? adjustLightness(fgHex, bgHex, s.min) : adjustLightness(bgHex, fgHex, s.min);
      const entry = palette[moveIdx] as PaletteColor;
      const token = `--color-${names[moveIdx]}`;
      const after = round2(ratioOf(s.move === 'fg' ? fixed.hex : fgHex, s.move === 'fg' ? bgHex : fixed.hex));
      const prev = adjustments.find((a) => a.token === token);
      if (prev) {
        // One record per token: original → final color, every pair that forced a step.
        prev.to = fixed.hex;
        prev.pair = `${prev.pair}, ${s.id}`;
        prev.ratioAfter = after;
        prev.fallback ||= fixed.fallback;
      } else {
        adjustments.push({
          token,
          pair: s.id,
          from: entry.hex,
          to: fixed.hex,
          ratioBefore: round2(before),
          ratioAfter: after,
          fallback: fixed.fallback,
        });
      }
      entry.hex = fixed.hex;
      if (fixed.fallback) {
        warnings.push(
          `${s.id}: lightness alone cannot reach ${s.min}:1; --color-${names[moveIdx]} set to ${fixed.hex}`,
        );
      }
    }
  };
  repair(specs);

  // Accents second, so the button label sees the (possibly fixed) text color.
  const accentSpecs: PairSpec[] = [];
  const primary = accents[0];
  if (primary) {
    const textPrimary = byArea('text-primary')[0];
    const labels = ['#ffffff', bg.p.hex, ...(textPrimary ? [textPrimary.p.hex] : [])];
    const label = pickLabel(primary.p.hex, bg.p.hex, labels);
    accentSpecs.push({
      id: `on-accent/${names[primary.i]}`,
      fg: label,
      bg: primary.i,
      min: AA.normal,
      move: 'bg',
    });
  }
  for (const a of [...accents].sort((x, y) => x.i - y.i)) {
    accentSpecs.push({ id: `${names[a.i]}/${names[bg.i]}`, fg: a.i, bg: bg.i, min: UI_MIN, move: 'fg' });
  }
  repair(accentSpecs);
  specs.push(...accentSpecs);

  /** A fixed label hex → the palette token that has it (text-primary before background), else the hex. */
  const labelName = (h: string) => {
    const i = palette.findIndex((p) => p.hex === h && p.role.startsWith('text'));
    const j = i >= 0 ? i : palette.findIndex((p) => p.hex === h);
    return j >= 0 ? (names[j] as string) : h;
  };
  const pairs: ContrastPair[] = specs.map((s) => {
    const fgHex = hexOf(s.fg);
    const bgHex = hexOf(s.bg);
    const ratio = ratioOf(fgHex, bgHex);
    return {
      id: s.id,
      fg: typeof s.fg === 'number' ? (names[s.fg] as string) : labelName(s.fg),
      bg: names[s.bg] as string,
      fgHex,
      bgHex,
      min: s.min,
      ratio: round2(ratio),
      ok: ratio >= s.min,
    };
  });
  for (const p of pairs) {
    if (!p.ok) warnings.push(`${p.id}: ${p.ratio}:1 < ${p.min}:1 (${p.fgHex} on ${p.bgHex})`);
  }
  return { palette, audit: { mode, pairs, adjustments, warnings } };
}
