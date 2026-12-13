// Pure color math: sRGB parsing, OKLab/OKLCH, CIELAB and CIEDE2000.

export interface Rgb {
  r: number; // 0-255
  g: number;
  b: number;
}
export interface Rgba extends Rgb {
  a: number; // 0-1
}
export interface Lab {
  L: number;
  a: number;
  b: number;
}
export interface Oklch {
  L: number;
  C: number;
  h: number; // degrees 0-360
}

const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

export function hexToRgb(hex: string): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m?.[1]) throw new Error(`invalid hex color: ${hex}`);
  const n = Number.parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToHex({ r, g, b }: Rgb): string {
  return `#${[r, g, b].map((v) => clamp255(v).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Parse a computed CSS color (Chromium returns `rgb()`/`rgba()`, sometimes `color(srgb …)`).
 * Returns null for unsupported syntaxes or `transparent`.
 */
export function parseCssColor(input: string): Rgba | null {
  const s = input.trim().toLowerCase();
  if (s === 'transparent' || s === '' || s === 'none') return null;
  if (s.startsWith('#')) {
    if (s.length === 4) {
      const [r, g, b] = [s[1], s[2], s[3]].map((c) => Number.parseInt(`${c}${c}`, 16));
      return { r: r ?? 0, g: g ?? 0, b: b ?? 0, a: 1 };
    }
    if (s.length === 7) return { ...hexToRgb(s), a: 1 };
    return null;
  }
  let m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m?.[1]) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const ch = (p: string) => (p.endsWith('%') ? (Number.parseFloat(p) * 255) / 100 : Number.parseFloat(p));
    const alpha =
      parts[3] === undefined
        ? 1
        : parts[3].endsWith('%')
          ? Number.parseFloat(parts[3]) / 100
          : Number.parseFloat(parts[3]);
    const [r, g, b] = [ch(parts[0] ?? ''), ch(parts[1] ?? ''), ch(parts[2] ?? '')];
    if ([r, g, b, alpha].some((v) => Number.isNaN(v))) return null;
    return { r, g, b, a: alpha };
  }
  m = /^(oklab|oklch)\(([^)]+)\)$/.exec(s);
  if (m?.[1] && m[2]) {
    const parts = m[2].split(/[\s/]+/).filter(Boolean);
    const n = (p: string | undefined, pctScale = 1) =>
      p === undefined || p === 'none'
        ? 0
        : p.endsWith('%')
          ? (Number.parseFloat(p) / 100) * pctScale
          : Number.parseFloat(p);
    const L = n(parts[0]);
    let a: number;
    let b: number;
    if (m[1] === 'oklab') {
      a = n(parts[1], 0.4);
      b = n(parts[2], 0.4);
    } else {
      const C = n(parts[1], 0.4);
      const h = (n(parts[2]) * Math.PI) / 180;
      a = C * Math.cos(h);
      b = C * Math.sin(h);
    }
    const alpha = parts[3] === undefined ? 1 : n(parts[3]);
    if ([L, a, b, alpha].some((v) => Number.isNaN(v))) return null;
    return { ...oklabToRgb({ L, a, b }), a: alpha };
  }
  m = /^color\(srgb\s+([^)]+)\)$/.exec(s);
  if (m?.[1]) {
    const parts = m[1]
      .split(/[\s/]+/)
      .filter(Boolean)
      .map(Number.parseFloat);
    if (parts.length < 3 || parts.some((v) => Number.isNaN(v))) return null;
    return { r: (parts[0] ?? 0) * 255, g: (parts[1] ?? 0) * 255, b: (parts[2] ?? 0) * 255, a: parts[3] ?? 1 };
  }
  return null;
}

const fromLinear = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** OKLab → sRGB (clamped to the gamut). */
export function oklabToRgb({ L, a, b }: Lab): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const ch = (v: number) => Math.max(0, Math.min(255, fromLinear(v)));
  return {
    r: ch(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: ch(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: ch(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  };
}

/** Extract every color literal inside a CSS value (e.g. a computed `background-image` gradient). */
export function extractCssColors(value: string): Rgba[] {
  const out: Rgba[] = [];
  for (const m of value.matchAll(
    /rgba?\([^)]*\)|okl(?:ab|ch)\([^)]*\)|color\(srgb[^)]*\)|#[0-9a-f]{6}\b/gi,
  )) {
    const c = parseCssColor(m[0]);
    if (c) out.push(c);
  }
  return out;
}

const toLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

export function rgbToOklab({ r, g, b }: Rgb): Lab {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function rgbToOklch(rgb: Rgb): Oklch {
  const { L, a, b } = rgbToOklab(rgb);
  const C = Math.sqrt(a * a + b * b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { L, C, h };
}

/** sRGB (D65) → CIELAB (D65). */
export function rgbToLab({ r, g, b }: Rgb): Lab {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb;
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

/** CIEDE2000 color difference (Sharma, Wu, Dalal 2005). */
export function deltaE2000(lab1: Lab, lab2: Lab): number {
  const { L: L1, a: a1, b: b1 } = lab1;
  const { L: L2, a: a2, b: b2 } = lab2;
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cbar ** 7 / (Cbar ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hp = (a: number, b: number) => {
    if (a === 0 && b === 0) return 0;
    const h = Math.atan2(b, a) / rad;
    return h < 0 ? h + 360 : h;
  };
  const h1p = hp(a1p, b1);
  const h2p = hp(a2p, b2);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  const Lbarp = (L1 + L2) / 2;
  const Cbarp = (C1p + C2p) / 2;
  let hbarp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hbarp = (h1p + h2p) / 2;
    else if (h1p + h2p < 360) hbarp = (h1p + h2p + 360) / 2;
    else hbarp = (h1p + h2p - 360) / 2;
  }
  const T =
    1 -
    0.17 * Math.cos((hbarp - 30) * rad) +
    0.24 * Math.cos(2 * hbarp * rad) +
    0.32 * Math.cos((3 * hbarp + 6) * rad) -
    0.2 * Math.cos((4 * hbarp - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hbarp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cbarp ** 7 / (Cbarp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lbarp - 50) ** 2) / Math.sqrt(20 + (Lbarp - 50) ** 2);
  const Sc = 1 + 0.045 * Cbarp;
  const Sh = 1 + 0.015 * Cbarp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}

export function deltaEHex(hex1: string, hex2: string): number {
  return deltaE2000(rgbToLab(hexToRgb(hex1)), rgbToLab(hexToRgb(hex2)));
}

/** Chroma threshold (OKLCH) above which a color counts as an accent. */
export const ACCENT_CHROMA = 0.08;
/** Chroma at or below which a color counts as neutral. */
export const NEUTRAL_CHROMA = 0.03;

export function isAccentHex(hex: string): boolean {
  return rgbToOklch(hexToRgb(hex)).C > ACCENT_CHROMA;
}

/** Composite a translucent color over an opaque backdrop. */
export function flatten(c: Rgba, backdrop: Rgb = { r: 255, g: 255, b: 255 }): Rgb {
  return {
    r: c.r * c.a + backdrop.r * (1 - c.a),
    g: c.g * c.a + backdrop.g * (1 - c.a),
    b: c.b * c.a + backdrop.b * (1 - c.a),
  };
}

/** Number of distinct hue groups (hues within `tolerance` degrees are merged, circularly). */
export function countHueGroups(hues: number[], tolerance = 20): number {
  const sorted = [...hues].map((h) => ((h % 360) + 360) % 360).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  let groups = 1;
  for (let i = 1; i < sorted.length; i++) {
    if ((sorted[i] ?? 0) - (sorted[i - 1] ?? 0) > tolerance) groups++;
  }
  // wrap-around: first and last within tolerance across 360
  if (groups > 1 && (sorted[0] ?? 0) + 360 - (sorted[sorted.length - 1] ?? 0) <= tolerance) groups--;
  return groups;
}

/** WCAG 2.x relative luminance (0-1). */
export function relativeLuminance({ r, g, b }: Rgb): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG 2.x contrast ratio (1-21). */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
