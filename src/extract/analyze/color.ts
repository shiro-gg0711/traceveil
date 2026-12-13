import {
  ACCENT_CHROMA,
  countHueGroups,
  deltaE2000,
  flatten,
  hexToRgb,
  type Lab,
  NEUTRAL_CHROMA,
  parseCssColor,
  type Rgb,
  rgbToHex,
  rgbToLab,
  rgbToOklch,
} from '../../core/color.js';
import type { CollectedPage, ColorRole, PaletteColor } from '../../core/schema.js';
import { round } from '../../core/stats.js';

/** ΔE2000 below which two colors are the same palette entry. */
export const PALETTE_MERGE_DE = 5;
export const MAX_PALETTE = 12;
export const MAX_ALLOWED = 24;

interface Usage {
  hex: string;
  role: 'background' | 'surface' | 'text' | 'border';
  weight: number;
}

interface Cluster {
  hex: string;
  lab: Lab;
  weight: number;
  usageCount: number;
  roleWeight: Record<Usage['role'], number>;
}

export function pageBackdrop(page: CollectedPage): Rgb {
  const c = parseCssColor(page.pageBackground);
  return c && c.a > 0 ? flatten(c) : { r: 255, g: 255, b: 255 };
}

/** Every color the page uses in CSS, with a role and a weight (text length / area / perimeter). */
export function colorUsages(page: CollectedPage): Usage[] {
  const backdrop = pageBackdrop(page);
  const pageArea = page.viewport.width * Math.max(page.pageHeight, 1);
  const out: Usage[] = [{ hex: rgbToHex(backdrop), role: 'background', weight: pageArea }];
  for (const el of page.elements) {
    const area = el.rect.w * el.rect.h;
    if (el.textLength > 0) {
      const c = parseCssColor(el.color);
      if (c && c.a > 0.1)
        out.push({ hex: rgbToHex(flatten(c, backdrop)), role: 'text', weight: el.textLength });
    }
    const bg = parseCssColor(el.backgroundColor);
    if (bg && bg.a >= 0.5 && area > 0) {
      out.push({
        hex: rgbToHex(flatten(bg, backdrop)),
        role: area >= pageArea * 0.5 ? 'background' : 'surface',
        weight: area,
      });
    }
    if (el.borderWidth.some((w) => w > 0)) {
      const bc = parseCssColor(el.borderColor.split(/\s(?![^(]*\))/)[0] ?? '');
      if (bc && bc.a > 0.1) {
        out.push({
          hex: rgbToHex(flatten(bc, backdrop)),
          role: 'border',
          weight: 2 * (el.rect.w + el.rect.h),
        });
      }
    }
  }
  return out;
}

function clusterUsages(usages: Usage[]): Cluster[] {
  const sorted = [...usages].sort((a, b) => b.weight - a.weight || a.hex.localeCompare(b.hex));
  const clusters: Cluster[] = [];
  for (const u of sorted) {
    const lab = rgbToLab(hexToRgb(u.hex));
    let target = clusters.find((c) => deltaE2000(c.lab, lab) <= PALETTE_MERGE_DE);
    if (!target) {
      target = {
        hex: u.hex,
        lab,
        weight: 0,
        usageCount: 0,
        roleWeight: { background: 0, surface: 0, text: 0, border: 0 },
      };
      clusters.push(target);
    }
    target.weight += u.weight;
    target.usageCount += 1;
    target.roleWeight[u.role] += u.weight;
  }
  return clusters;
}

function roleOf(c: Cluster): ColorRole {
  if (rgbToOklch(hexToRgb(c.hex)).C > ACCENT_CHROMA) return 'accent';
  // Text and border weights are lengths, background/surface are areas: compare usage shares instead.
  const rw = c.roleWeight;
  if (rw.background > 0) return 'background';
  if (rw.text > 0 && rw.text * 50 >= rw.surface) return 'text';
  if (rw.surface > 0) return 'surface';
  return rw.text > 0 ? 'text' : 'border';
}

export function analyzeColor(page: CollectedPage) {
  const clusters = clusterUsages(colorUsages(page));
  const totalPixels = page.pixels.reduce((a, p) => a + p.count, 0) || 1;
  const area = new Map<Cluster, number>();
  let accentPx = 0;
  let neutralPx = 0;
  for (const bin of page.pixels) {
    const rgb = hexToRgb(bin.hex);
    const C = rgbToOklch(rgb).C;
    if (C > ACCENT_CHROMA) accentPx += bin.count;
    else if (C <= NEUTRAL_CHROMA) neutralPx += bin.count;
    const lab = rgbToLab(rgb);
    let best: Cluster | undefined;
    let bestDe = PALETTE_MERGE_DE;
    for (const c of clusters) {
      const de = deltaE2000(c.lab, lab);
      if (de <= bestDe) {
        best = c;
        bestDe = de;
      }
    }
    if (best) area.set(best, (area.get(best) ?? 0) + bin.count);
  }
  const totalUsage = clusters.reduce((a, c) => a + c.usageCount, 0) || 1;
  const ranked: PaletteColor[] = clusters
    .map((c) => ({
      hex: c.hex,
      role: roleOf(c),
      areaRatio: round((area.get(c) ?? 0) / totalPixels, 4),
      usageCount: c.usageCount,
    }))
    .sort(
      (a, b) =>
        b.areaRatio + b.usageCount / totalUsage - (a.areaRatio + a.usageCount / totalUsage) ||
        a.hex.localeCompare(b.hex),
    );
  const palette = ranked.slice(0, MAX_PALETTE);
  const accentHues = palette.filter((p) => p.role === 'accent').map((p) => rgbToOklch(hexToRgb(p.hex)).h);
  return {
    palette,
    allowedColors: ranked.slice(MAX_PALETTE, MAX_PALETTE + MAX_ALLOWED),
    neutralAreaRatio: round(neutralPx / totalPixels, 4),
    accentAreaRatio: round(accentPx / totalPixels, 4),
    accentHueCount: countHueGroups(accentHues),
  };
}
