// Zod schemas for DNA blending (Phase 4): blend_dna input and blend.json (recipe + contrast audit).
import { z } from 'zod';

export const BLEND_SCHEMA_VERSION = 1;

export const BLEND_AXES = ['palette', 'typography', 'spacing', 'surface'] as const;
export type BlendAxis = (typeof BLEND_AXES)[number];

/** A source pick: index into `sources` (0-based) or one of the source ids. */
const Pick = z.union([z.number().int().min(0).max(2), z.string().min(1)]);

export const ContrastMode = z.enum(['fix', 'strict']);
export type ContrastMode = z.infer<typeof ContrastMode>;

export const BlendInput = z.object({
  name: z.string().min(1).describe('DNA id for the blended result (letters, digits, . _ -).'),
  sources: z
    .array(z.string().min(1))
    .min(2)
    .max(3)
    .describe('2-3 DNA ids (from extract_dna) or design-dna.json paths.'),
  axes: z
    .object({ palette: Pick, typography: Pick, spacing: Pick, surface: Pick })
    .describe(
      'Which source each axis comes from (index into sources, or a source id). palette: color roles + accents; typography: families, scale, jump ratio, measure; spacing: base unit, scale, section gap; surface: radii, borders, shadows, content width, layout skeleton (reference screenshots).',
    ),
  accent: Pick.optional().describe(
    'Optional: take only the accent colors from another source (default: palette).',
  ),
  contrast: ContrastMode.default('fix').describe(
    'fix: nudge OKLCH lightness of text/accent tokens until WCAG pairs pass. strict: fail without writing.',
  ),
  dryRun: z.boolean().default(false).describe('true: return the preview without writing files.'),
});
export type BlendInput = z.input<typeof BlendInput>;
export type BlendInputParsed = z.output<typeof BlendInput>;

const hex = z.string().regex(/^#[0-9a-f]{6}$/);

export const ContrastPair = z.object({
  id: z.string(), // stable, e.g. "text-primary/background"
  fg: z.string(), // token name (without --color-)
  bg: z.string(),
  fgHex: hex,
  bgHex: hex,
  min: z.number(),
  ratio: z.number(), // final ratio (after fixes)
  ok: z.boolean(),
});
export type ContrastPair = z.infer<typeof ContrastPair>;

export const ContrastAdjustment = z.object({
  token: z.string(),
  pair: z.string(),
  from: hex,
  to: hex,
  ratioBefore: z.number(),
  ratioAfter: z.number(),
  fallback: z.boolean(), // true when lightness alone could not reach the minimum (#000/#fff used)
});
export type ContrastAdjustment = z.infer<typeof ContrastAdjustment>;

export const ContrastAudit = z.object({
  mode: ContrastMode,
  pairs: z.array(ContrastPair),
  adjustments: z.array(ContrastAdjustment),
  warnings: z.array(z.string()),
});
export type ContrastAudit = z.infer<typeof ContrastAudit>;

export const BlendRecipe = z.object({
  schemaVersion: z.literal(BLEND_SCHEMA_VERSION),
  name: z.string(),
  sources: z.array(z.object({ id: z.string(), url: z.string(), dnaHash: z.string() })),
  axes: z.object({ palette: z.string(), typography: z.string(), spacing: z.string(), surface: z.string() }),
  accent: z.string(),
  contrast: ContrastAudit,
});
export type BlendRecipe = z.infer<typeof BlendRecipe>;
