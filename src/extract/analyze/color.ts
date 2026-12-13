import {
  ACCENT_CHROMA,
  contrastRatio,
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
/**
 * Accent clusters smaller than this page share are noise (icons, syntax highlighting, anti-aliasing)
 * unless controls, links or headings use them at least ACCENT_MIN_UI_USES times. Noise accents are
 * kept out of the palette (and the accent hue count) but still listed in allowedColors.
 */
export const ACCENT_MIN_AREA = 0.002;
export const ACCENT_MIN_UI_USES = 2;
/** Text clusters with at least this share of the top body-text weight compete for text-primary. */
const BODY_TEXT_SHARE = 0.2;
const BODY_TAGS = new Set(['p', 'li', 'dd', 'dt', 'blockquote', 'figcaption', 'td', 'th']);

interface Usage {
  hex: string;
  role: 'background' | 'surface' | 'text' | 'border';
  weight: number;
  /** Running body text (p, li, … or long non-heading text). */
  body?: boolean;
  /** Used by a control, link or heading. */
  ui?: boolean;
}

interface Cluster {
  hex: string;
  lab: Lab;
  weight: number;
  usageCount: number;
  uiCount: number;
  bodyWeight: number;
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
    const ui = el.interactive || el.heading > 0 || el.tag === 'a';
    if (el.textLength > 0) {
      const c = parseCssColor(el.color);
      const body = el.heading === 0 && !el.interactive && (BODY_TAGS.has(el.tag) || el.textLength >= 40);
      if (c && c.a > 0.1)
        out.push({ hex: rgbToHex(flatten(c, backdrop)), role: 'text', weight: el.textLength, body, ui });
    }
    const bg = parseCssColor(el.backgroundColor);
    if (bg && bg.a >= 0.5 && area > 0) {
      out.push({
        hex: rgbToHex(flatten(bg, backdrop)),
        role: area >= pageArea * 0.5 ? 'background' : 'surface',
        weight: area,
        ui: el.interactive,
      });
    }
    if (el.borderWidth.some((w) => w > 0)) {
      const bc = parseCssColor(el.borderColor.split(/\s(?![^(]*\))/)[0] ?? '');
      if (bc && bc.a > 0.1) {
        out.push({
          hex: rgbToHex(flatten(bc, backdrop)),
          role: 'border',
          weight: 2 * (el.rect.w + el.rect.h),
          ui: el.interactive,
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
        uiCount: 0,
        bodyWeight: 0,
        roleWeight: { background: 0, surface: 0, text: 0, border: 0 },
      };
      clusters.push(target);
    }
    target.weight += u.weight;
    target.usageCount += 1;
    if (u.ui) target.uiCount += 1;
    if (u.body) target.bodyWeight += u.weight;
    target.roleWeight[u.role] += u.weight;
  }
  return clusters;
}

type BaseRole = 'background' | 'surface' | 'text' | 'accent' | 'border';

function baseRoleOf(c: Cluster): BaseRole {
  if (rgbToOklch(hexToRgb(c.hex)).C > ACCENT_CHROMA) return 'accent';
  // Text and border weights are lengths, background/surface are areas: compare usage shares instead.
  const rw = c.roleWeight;
  if (rw.background > 0) return 'background';
  if (rw.text > 0 && rw.text * 50 >= rw.surface) return 'text';
  if (rw.surface > 0) return 'surface';
  return rw.text > 0 ? 'text' : 'border';
}

/**
 * Final roles. Among neutral clusters used for running body text, the highest-contrast one (vs the
 * page backdrop) is `text-primary` even if it is also a large surface (e.g. dark buttons); other text
 * colors with lower contrast are `text-muted`.
 */
function assignRoles(clusters: Cluster[], backdrop: Rgb): Map<Cluster, ColorRole> {
  const base = new Map(clusters.map((c) => [c, baseRoleOf(c)] as const));
  const contrast = new Map(clusters.map((c) => [c, contrastRatio(hexToRgb(c.hex), backdrop)] as const));
  const neutralText = clusters.filter(
    (c) => base.get(c) !== 'accent' && base.get(c) !== 'background' && c.roleWeight.text > 0,
  );
  const maxBody = Math.max(0, ...neutralText.map((c) => c.bodyWeight));
  const contenders = maxBody > 0 ? neutralText.filter((c) => c.bodyWeight >= maxBody * BODY_TEXT_SHARE) : [];
  const primary = [...contenders].sort(
    (a, b) => (contrast.get(b) ?? 0) - (contrast.get(a) ?? 0) || a.hex.localeCompare(b.hex),
  )[0];
  const primaryContrast = primary ? (contrast.get(primary) ?? 0) : Number.POSITIVE_INFINITY;
  const roles = new Map<Cluster, ColorRole>();
  for (const c of clusters) {
    const b = base.get(c) ?? 'border';
    if (c === primary) roles.set(c, 'text-primary');
    else if (b === 'text')
      roles.set(c, (contrast.get(c) ?? 0) >= primaryContrast ? 'text-primary' : 'text-muted');
    else roles.set(c, b);
  }
  return roles;
}

export function analyzeColor(page: CollectedPage) {
  const clusters = clusterUsages(colorUsages(page));
  const roles = assignRoles(clusters, pageBackdrop(page));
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
  const ranked = clusters
    .map((c) => ({
      hex: c.hex,
      role: roles.get(c) ?? 'border',
      areaRatio: round((area.get(c) ?? 0) / totalPixels, 4),
      usageCount: c.usageCount,
      uiCount: c.uiCount,
    }))
    .sort(
      (a, b) =>
        b.areaRatio + b.usageCount / totalUsage - (a.areaRatio + a.usageCount / totalUsage) ||
        a.hex.localeCompare(b.hex),
    );
  // Tiny chromatic specks (icons, syntax highlighting, one-off links) are not accents of the system.
  const isNoiseAccent = (p: (typeof ranked)[number]) =>
    p.role === 'accent' && p.areaRatio < ACCENT_MIN_AREA && p.uiCount < ACCENT_MIN_UI_USES;
  const strip = ({ uiCount: _ui, ...p }: (typeof ranked)[number]): PaletteColor => p;
  const core = ranked.filter((p) => !isNoiseAccent(p)).slice(0, MAX_PALETTE);
  const palette = core.map(strip);
  const allowedColors = ranked
    .filter((p) => !core.includes(p))
    .slice(0, MAX_ALLOWED)
    .map(strip);
  const accentHues = palette.filter((p) => p.role === 'accent').map((p) => rgbToOklch(hexToRgb(p.hex)).h);
  return {
    palette,
    allowedColors,
    neutralAreaRatio: round(neutralPx / totalPixels, 4),
    accentAreaRatio: round(accentPx / totalPixels, 4),
    accentHueCount: countHueGroups(accentHues),
  };
}
