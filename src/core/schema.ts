// Zod schemas: the source of truth for design-dna.json, report.json and collected page data.
import { z } from 'zod';

export const SCHEMA_VERSION = 3;

const hex = z.string().regex(/^#[0-9a-f]{6}$/);
const ratio = z.number().min(0).max(1);
const px = z.number().min(0);

export const Viewport = z.object({ width: z.number().int().positive(), height: z.number().int().positive() });
export type Viewport = z.infer<typeof Viewport>;

// ---------------------------------------------------------------------------------------------
// Collected page (output of the in-page collector + pixel histogram). Input of all pure analyzers.

export const Rect = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
export type Rect = z.infer<typeof Rect>;

export const CollectedElement = z.object({
  i: z.number().int(), // document order
  selector: z.string(),
  tag: z.string(),
  text: z.string(), // own text, trimmed, ≤ 40 chars
  textLength: z.number().int(), // length of own (direct) text
  heading: z.number().int().min(0).max(6), // 1-6 for h1-h6, else 0
  interactive: z.boolean(), // button / link styled as a control
  section: z.boolean(), // direct child of main/body with height > 200
  rect: Rect,
  color: z.string(),
  backgroundColor: z.string(),
  backgroundImage: z.string(),
  fontFamily: z.string(),
  fontSize: z.number(),
  fontWeight: z.number(),
  lineHeight: z.number().nullable(), // px; null when `normal`
  letterSpacing: z.number().nullable(), // px; null when `normal`
  textAlign: z.string(),
  margin: z.array(z.number()).length(4),
  padding: z.array(z.number()).length(4),
  gap: z.array(z.number()).length(2), // row, column (0 when normal / not flex-grid)
  borderWidth: z.array(z.number()).length(4),
  borderColor: z.string(),
  borderRadius: z.number(), // largest corner, px; 9999 for percentage (pill/circle)
  boxShadow: z.string(),
  measure: z.number().nullable(), // chars per line for multi-line text blocks (p, li, …), else null
  cjkRatio: ratio, // share of CJK characters in the measured text (full text for measured blocks, else own text)
  emojiCount: z.number().int().nonnegative(), // emoji glyphs in the full own text (not truncated)
  // Text elements only: background colors from the element up to the first opaque one (top-down);
  // bgImage when a background-image is hit first (then the screenshot decides the backdrop).
  bgChain: z.array(z.string()),
  bgImage: z.boolean(),
});
export type CollectedElement = z.infer<typeof CollectedElement>;

export const PixelBin = z.object({ hex, count: z.number().int().nonnegative() });
export type PixelBin = z.infer<typeof PixelBin>;

export const CollectedPage = z.object({
  url: z.string(),
  viewport: Viewport,
  pageHeight: z.number(),
  pageBackground: z.string(),
  elements: z.array(CollectedElement),
  pixels: z.array(PixelBin), // quantized histogram of the full-page screenshot
});
export type CollectedPage = z.infer<typeof CollectedPage>;

// ---------------------------------------------------------------------------------------------
// Measured metrics (shared by the DNA and by critique reports).

export const ColorRole = z.enum(['background', 'surface', 'text-primary', 'text-muted', 'accent', 'border']);
export type ColorRole = z.infer<typeof ColorRole>;

export const PaletteColor = z.object({
  hex,
  role: ColorRole,
  areaRatio: ratio,
  usageCount: z.number().int().nonnegative(),
});
export type PaletteColor = z.infer<typeof PaletteColor>;

export const ColorMetrics = z.object({
  palette: z.array(PaletteColor).max(12),
  // Low-usage colors beyond the 12-color palette (badges, code highlighting, …): accepted by
  // color.off-palette but never compiled into tokens.
  allowedColors: z.array(PaletteColor).max(24),
  neutralAreaRatio: ratio,
  accentAreaRatio: ratio,
  accentHueCount: z.number().int().nonnegative(),
});

export const TypographyMetrics = z.object({
  families: z.array(
    z.object({ family: z.string(), role: z.enum(['body', 'heading', 'other']), usageRatio: ratio }),
  ),
  scale: z.array(px),
  bodySize: px,
  h1Size: px,
  jumpRatio: z.number().nonnegative(),
  scaleRatio: z.number().nonnegative(),
  weights: z.array(z.number()),
  lineHeight: z.object({ body: z.number().nonnegative(), heading: z.number().nonnegative() }),
  headingLetterSpacingEm: z.number(),
});

export const SpacingMetrics = z.object({
  baseUnit: z.number().positive(),
  scale: z.array(px),
  onGridRatio: ratio,
  sectionGapMedian: px,
});

export const ShapeMetrics = z.object({
  radii: z.array(z.object({ px, usageRatio: ratio })),
  borderWidths: z.array(px),
  borderUsageRatio: ratio,
  shadowCount: z.number().int().nonnegative(),
  shadows: z.array(z.string()), // most used distinct box-shadow values (≤ 4), for tokens
});

export const LayoutMetrics = z.object({
  contentMaxWidth: px,
  measureChars: z.number().nonnegative(),
  measureScript: z.enum(['latin', 'cjk']), // cjk: measure counts full-width characters (1 char ≈ 1em)
});

/** Page-level metrics that only Anti-Slop constraints read. */
export const SlopMetrics = z.object({
  purpleGradientAreaRatio: ratio,
  uniformRadiusRatio: ratio, // share of rounded elements on the single most common radius ≥ 12px (0 if n < 3)
  centeredTextRatio: ratio,
  emojiIconCount: z.number().int().nonnegative(),
  defaultFontPrimary: z.number().int().min(0).max(1),
});

export const Measured = z.object({
  color: ColorMetrics,
  typography: TypographyMetrics,
  spacing: SpacingMetrics,
  shape: ShapeMetrics,
  layout: LayoutMetrics,
  slop: SlopMetrics,
});
export type Measured = z.infer<typeof Measured>;

export const Severity = z.enum(['error', 'warn']);
export type Severity = z.infer<typeof Severity>;

export const AntiSlopConstraint = z.object({
  id: z.string().regex(/^slop\.[a-z-]+$/),
  description: z.string(),
  metric: z.string(), // dotted path into Measured, e.g. "typography.jumpRatio"
  op: z.enum(['<=', '>=', '<', '>', '==']),
  value: z.number(),
  severity: Severity,
  origin: z.enum(['default', 'derived']),
});
export type AntiSlopConstraint = z.infer<typeof AntiSlopConstraint>;

// ---------------------------------------------------------------------------------------------
// design-dna.json

export const DesignDna = Measured.extend({
  schemaVersion: z.literal(SCHEMA_VERSION),
  source: z.object({
    url: z.string().url(),
    capturedAt: z.string(),
    viewport: Viewport,
    pageHeight: z.number().nonnegative(),
    screenshotTiles: z.array(z.string()),
  }),
  antiSlop: z.array(AntiSlopConstraint),
  notes: z.array(z.string()),
});
export type DesignDna = z.infer<typeof DesignDna>;

// ---------------------------------------------------------------------------------------------
// report.json

export const Violation = z.object({
  id: z.string(),
  check: z.string(),
  severity: Severity,
  selector: z.string(),
  snippet: z.string().max(40),
  property: z.string(),
  actual: z.string(),
  expected: z.string(),
  token: z.string().nullable(),
  fix: z.string(),
  order: z.number().int(), // document order of the element (-1 for page-level)
  rect: Rect.nullable(),
  crop: z.string().nullable(), // repo-relative path of the violation crop image
});
export type Violation = z.infer<typeof Violation>;

export const CritiqueReport = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  runId: z.string(),
  createdAt: z.string(),
  targetUrl: z.string(),
  dnaPath: z.string(),
  dnaHash: z.string(),
  verdict: z.enum(['pass', 'fail']),
  score: z.number().min(0).max(100),
  counts: z.object({ error: z.number().int(), warn: z.number().int() }),
  delta: z.object({
    previousRunId: z.string().nullable(),
    fixed: z.number().int(),
    new: z.number().int(),
    remaining: z.number().int(),
  }),
  measured: Measured,
  violations: z.array(Violation),
  images: z.array(
    z.object({ kind: z.enum(['target', 'ref', 'side-by-side', 'violation']), path: z.string() }),
  ),
});
export type CritiqueReport = z.infer<typeof CritiqueReport>;

export const LatestRun = z.object({
  runId: z.string(),
  dir: z.string(),
  report: z.string(),
  verdict: z.enum(['pass', 'fail']),
  exitCode: z.number().int(),
});
export type LatestRun = z.infer<typeof LatestRun>;
