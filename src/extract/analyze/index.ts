import { type CollectedPage, DesignDna, type Measured, SCHEMA_VERSION } from '../../core/schema.js';
import { analyzeColor } from './color.js';
import { analyzeLayout } from './layout.js';
import { analyzeShape } from './shape.js';
import { analyzeSlop, bodyFamilyOf, deriveAntiSlop, paletteLabs } from './slop.js';
import { analyzeSpacing } from './spacing.js';
import { analyzeTypography } from './typography.js';

/**
 * Pure: collected page → every measured metric. Used for both references and critique targets.
 * `allowColors` (a DNA palette, for critique targets) exempts the reference's own colors from
 * color-based Anti-Slop metrics.
 */
export function analyzePage(page: CollectedPage, opts: { allowColors?: string[] } = {}): Measured {
  return {
    color: analyzeColor(page),
    typography: analyzeTypography(page),
    spacing: analyzeSpacing(page),
    shape: analyzeShape(page),
    layout: analyzeLayout(page),
    slop: analyzeSlop(page, bodyFamilyOf(page), paletteLabs(opts.allowColors ?? [])),
  };
}

export function buildDna(
  page: CollectedPage,
  meta: { capturedAt: string; screenshotTiles: string[] },
): DesignDna {
  const measured = analyzePage(page);
  const { antiSlop, notes } = deriveAntiSlop(measured);
  return DesignDna.parse({
    schemaVersion: SCHEMA_VERSION,
    source: {
      url: page.url,
      capturedAt: meta.capturedAt,
      viewport: page.viewport,
      pageHeight: page.pageHeight,
      screenshotTiles: meta.screenshotTiles,
    },
    ...measured,
    antiSlop,
    notes,
  });
}
