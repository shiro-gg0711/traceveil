// Design Arena data model (arena.json input, result.json output). Source of truth; see SPEC §3.9.
import { z } from 'zod';
import { Severity, Viewport } from '../core/schema.js';

export const ARENA_SCHEMA_VERSION = 1;

export const LAYOUTS = ['editorial-2col', 'asymmetric-split', 'type-led'] as const;
export const Layout = z.enum(LAYOUTS);
export type Layout = z.infer<typeof Layout>;

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);

export const ArenaContent = z.object({
  brand: z.string().min(1),
  headline: z.string().min(1),
  lede: z.string().min(1),
  sections: z
    .array(
      z.object({
        heading: z.string().min(1),
        body: z.string().min(1),
        items: z.array(z.string()).optional(),
      }),
    )
    .min(1)
    .max(6),
  cta: z.object({ label: z.string().min(1) }),
});
export type ArenaContent = z.infer<typeof ArenaContent>;

/** A built-in composition rendered from the content, or any page you built yourself (url). */
export const ArenaVariantSpec = z.union([
  z.object({ id, label: z.string().optional(), layout: Layout }),
  z.object({ id, label: z.string().optional(), url: z.string().url() }),
]);
export type ArenaVariantSpec = z.infer<typeof ArenaVariantSpec>;

export const ArenaSpec = z.object({
  schemaVersion: z.literal(ARENA_SCHEMA_VERSION),
  id,
  dnaId: id,
  content: ArenaContent,
  variants: z
    .array(ArenaVariantSpec)
    .min(1)
    .max(6)
    .refine((v) => new Set(v.map((x) => x.id)).size === v.length, 'variant ids must be unique'),
  viewports: z
    .object({ pc: Viewport, sp: Viewport })
    .default({ pc: { width: 1440, height: 900 }, sp: { width: 390, height: 844 } }),
});
export type ArenaSpec = z.infer<typeof ArenaSpec>;
export type ArenaSpecInput = z.input<typeof ArenaSpec>;

export const ArenaViolation = z.object({
  id: z.string(),
  check: z.string(),
  severity: Severity,
  selector: z.string(),
  fix: z.string(),
});

export const ViewportResult = z.object({
  viewport: Viewport,
  runId: z.string(),
  verdict: z.enum(['pass', 'fail']),
  score: z.number().min(0).max(100),
  counts: z.object({ error: z.number().int(), warn: z.number().int() }),
  violations: z.array(ArenaViolation), // first ARENA_VIOLATION_LIMIT, severity-sorted
  violationsTotal: z.number().int().nonnegative(),
  thumb: z.string().nullable(), // repo-relative first target tile
  reportMd: z.string(), // repo-relative
});
export type ViewportResult = z.infer<typeof ViewportResult>;

export const ArenaVariantResult = z.object({
  id,
  label: z.string(),
  layout: Layout.nullable(),
  url: z.string(),
  htmlPath: z.string().nullable(), // repo-relative generated HTML (built-in layouts only)
  pc: ViewportResult,
  sp: ViewportResult,
  /** Mean of the PC and SP scores. */
  score: z.number(),
});
export type ArenaVariantResult = z.infer<typeof ArenaVariantResult>;

export const ArenaResult = z.object({
  schemaVersion: z.literal(ARENA_SCHEMA_VERSION),
  arenaId: id,
  dnaId: id,
  dnaHash: z.string(),
  createdAt: z.string(),
  variants: z.array(ArenaVariantResult),
  /** Variant ids, best first: score desc, then errors asc, then id. */
  ranking: z.array(id),
  selected: id.nullable(),
});
export type ArenaResult = z.infer<typeof ArenaResult>;
