// Axis-wise DNA blending (SPEC §Phase 4). Pure: DesignDna[] + picks → blended DesignDna + contrast audit.
import { type DesignDna, type PaletteColor, SCHEMA_VERSION } from '../core/schema.js';
import { deriveAntiSlop } from '../extract/analyze/slop.js';
import { auditContrast } from './contrast.js';
import type { BlendAxis, ContrastAudit, ContrastMode } from './schema.js';

export interface BlendPicks {
  palette: number;
  typography: number;
  spacing: number;
  surface: number;
  accent: number;
}

export const PALETTE_MAX = 12;
export const ALLOWED_MAX = 24;

/** Base palette (non-accent roles) from one DNA, accents from another; capped at PALETTE_MAX. */
export function mixPalette(base: DesignDna, accent: DesignDna): PaletteColor[] {
  if (base === accent) return base.color.palette.map((p) => ({ ...p }));
  const neutrals = base.color.palette.filter((p) => p.role !== 'accent');
  const accents = [...accent.color.palette.filter((p) => p.role === 'accent')]
    .sort((a, b) => b.areaRatio - a.areaRatio)
    .slice(0, Math.max(0, PALETTE_MAX - neutrals.length));
  return [...neutrals, ...accents].map((p) => ({ ...p }));
}

/**
 * allowedColors (low-usage, never tokenized) follow the color axes: the palette source's own list, plus, with an
 * accent override, the accent source's low-usage accents and any accents cut by the palette cap. Not contrast-audited
 * (they are not tokens). Deduplicated by hex, palette colors excluded, capped at ALLOWED_MAX.
 */
export function mixAllowedColors(
  base: DesignDna,
  accent: DesignDna,
  palette: PaletteColor[],
): PaletteColor[] {
  const pool =
    base === accent
      ? base.color.allowedColors
      : [
          ...base.color.allowedColors.filter((p) => p.role !== 'accent'),
          ...accent.color.palette.filter((p) => p.role === 'accent'),
          ...accent.color.allowedColors.filter((p) => p.role === 'accent'),
        ];
  const seen = new Set(palette.map((p) => p.hex));
  const out: PaletteColor[] = [];
  for (const p of pool) {
    if (seen.has(p.hex)) continue;
    seen.add(p.hex);
    out.push({ ...p });
  }
  return out.slice(0, ALLOWED_MAX);
}

export function blendDna(
  dnas: { id: string; dna: DesignDna }[],
  picks: BlendPicks,
  mode: ContrastMode,
): { dna: DesignDna; audit: ContrastAudit } {
  const get = (i: number) => {
    const s = dnas[i];
    if (!s) throw new Error(`source index ${i} out of range (have ${dnas.length})`);
    return s;
  };
  const P = get(picks.palette);
  const A = get(picks.accent);
  const T = get(picks.typography);
  const S = get(picks.spacing);
  const U = get(picks.surface);

  const mixed = mixPalette(P.dna, A.dna);
  const allowedColors = mixAllowedColors(P.dna, A.dna, mixed);
  const { palette, audit } = auditContrast(mixed, mode);
  const measured = {
    color: {
      palette,
      allowedColors,
      neutralAreaRatio: P.dna.color.neutralAreaRatio,
      accentAreaRatio: A.dna.color.accentAreaRatio,
      accentHueCount: A.dna.color.accentHueCount,
    },
    typography: structuredClone(T.dna.typography),
    spacing: structuredClone(S.dna.spacing),
    shape: structuredClone(U.dna.shape),
    layout: {
      contentMaxWidth: U.dna.layout.contentMaxWidth,
      measureChars: T.dna.layout.measureChars,
      measureScript: T.dna.layout.measureScript,
    },
    slop: {
      purpleGradientAreaRatio: P.dna.slop.purpleGradientAreaRatio,
      uniformRadiusRatio: U.dna.slop.uniformRadiusRatio,
      centeredTextRatio: U.dna.slop.centeredTextRatio,
      emojiIconCount: U.dna.slop.emojiIconCount,
      defaultFontPrimary: T.dna.slop.defaultFontPrimary,
    },
  };
  const { antiSlop, notes } = deriveAntiSlop(measured);
  const from: Record<BlendAxis, string> = {
    palette: P.id,
    typography: T.id,
    spacing: S.id,
    surface: U.id,
  };
  const blendNotes = [
    `blend: ${Object.entries(from)
      .map(([k, v]) => `${k} ← ${v}`)
      .join(', ')}${A !== P ? `, accent ← ${A.id}` : ''}; reference screenshots from ${U.id}.`,
    ...audit.adjustments.map(
      (a) =>
        `contrast fix: ${a.token} ${a.from} → ${a.to} (${a.pair} ${a.ratioBefore} → ${a.ratioAfter}:1${a.fallback ? ', fallback' : ''}).`,
    ),
    ...audit.pairs
      .filter((p) => p.id.startsWith('on-accent/'))
      .map(
        (p) =>
          `on-accent label: text on --color-${p.bg} (${p.bgHex}) uses ${p.fg.startsWith('#') ? p.fg : `--color-${p.fg}`} (${p.fgHex}, ${p.ratio}:1).`,
      ),
    ...audit.warnings.map((w) => `contrast warning: ${w}`),
  ];
  const dna: DesignDna = {
    schemaVersion: SCHEMA_VERSION,
    source: structuredClone(U.dna.source),
    ...measured,
    antiSlop,
    notes: [...blendNotes, ...notes],
  };
  return { dna, audit };
}

/** True when every checked pair passes (the only state in which a blend is written). */
export const auditPasses = (a: ContrastAudit) => a.pairs.every((p) => p.ok);
