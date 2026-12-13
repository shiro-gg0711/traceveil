# Design DNA Studio — SPEC (Phase 1)

> Status: v0.5 (2026-12-13). Phase 1 = spec, Phase 2 = MVP (CLI/API/viewer), Phase 3 = MCP server, Design Arena,
> contrast check (§3.9–3.11), Phase 4 = DNA blending (§3.12), Phase 5 = agent distribution (§3.13); desktop app (§3.14).

## 1. Goal

Extract **quantitative** design rules ("Design DNA") from professional reference websites with Playwright,
compile them into Anti-Slop design tokens and `.claude/rules/` files, and critique generated pages against
them. The critique output (screenshots + diff report) is designed to be **read directly by Claude Code**
so it can run a fix loop on its own: `critique → read report & images → edit code → critique again`.

Principle: no aesthetic adjectives ("modern", "clean"). Every rule is a number with a tolerance, or an
explicit negative constraint that a script can check.

## 2. Decisions (from Q&A, 2026-12-12)

| # | Topic | Decision | Rationale / trade-off |
|---|-------|----------|----------------------|
| 1 | Reference input | **Public URLs only** | Real DOM + computed styles give exact px values. Local HTML is a cheap later add (`file://`). Screenshots alone cannot yield exact px. |
| 2 | Visual critique | **Deterministic diff report + screenshots + VLM prompt file. No API calls.** | Zero cost, reproducible, testable. Claude Code itself is the "eye" in the loop. Claude API auto-critique is Phase 2+. |
| 3 | Outputs | **`design-dna.json`, `tokens.css`, `.claude/rules/design.md`** | Minimal surface. Tailwind preset is out of scope; MCP server added in Phase 3 (§3.9). |
| 4 | MVP priority | **Thin vertical slice: extract → compile → critique (localhost)** | Every DoD item is runnable end-to-end. |
| 5 | Entry point | **CLI + HTTP API are the core; React UI is a thin read-only viewer** | CLI exit codes make it usable from scripts, hooks, and Claude Code. |

## 3. MVP scope

### 3.1 CLI (`npm run dna -- <command>`)

| Command | Input | Output | Exit code |
|---------|-------|--------|-----------|
| `extract <url> --name <ref>` | public URL | `.dna/refs/<ref>/design-dna.json`, `.dna/refs/<ref>/shots/*.png` | 0 ok / 2 error |
| `compile <dna.json> --out <dir>` | DNA file | `<dir>/tokens.css`, `<dir>/.claude/rules/design.md` | 0 ok / 2 error |
| `critique <url> --dna <dna.json>` | localhost (or any) URL | `.dna/runs/<runId>/` (see 3.3) and `.dna/runs/latest.json` | 0 pass / 1 error-severity violations / 2 tool error |

Common flags: `--viewport 1440x900` (default), `--json` (print machine-readable summary to stdout).
Extraction runs at one viewport in MVP (desktop 1440×900); mobile viewport is out of scope.

### 3.2 Extraction (ruler)

Collected from all **visible** elements (`display != none`, `visibility != hidden`, non-zero rect, in page
after scrolling once to bottom to trigger lazy content). Fonts are awaited (`document.fonts.ready`) and
animations are disabled before measuring.

| Dimension | Metric | How |
|-----------|--------|-----|
| Color | palette (≤ 12 clusters), per-color **area ratio**, role (`background/surface/text-primary/text-muted/accent/border`); `allowedColors` (next ≤ 24 low-usage clusters plus noise accents, not tokenized) | Pixel histogram of full-page screenshot, clustered in OKLab (ΔE2000 ≤ 5 merged); role from computed-style usage |
| Color | neutral vs accent area ratio, accent hue count | Accent = chroma > 0.08 in OKLCH |
| Typography | font families + usage ratio, size scale (distinct px), body size, h1 size, **jump ratio `h1/body`**, fitted scale ratio, weights, line-heights (body/heading), heading letter-spacing | Computed styles of text-bearing elements, weighted by text length |
| Spacing | base unit (GCD-like fit: 4 or 8 or detected), spacing scale, **on-grid ratio**, median section gap | margin/padding/gap values; section = direct children of `main`/`body` with height > 200px |
| Shape | radius set + usage ratio, border widths, border usage ratio, shadow distinct count | Computed styles |
| Layout | content max-width, median text measure (chars/line) | Widest text container; `width / avg char width` |

### 3.3 Critique output (designed for Claude Code)

`.dna/runs/<runId>/` (runId = `YYYYMMDD-HHmmss`):

```
report.md            # human/LLM-readable; first ~40 lines are enough to act on
report.json          # same content, Zod-validated (CritiqueReport)
critique-prompt.md   # VLM prompt: rules + which images to compare + what to look for
shots/
  target-01.png …    # full-page target, tiled, each tile ≤ 1440×1568 px
  ref-01.png …       # reference tiles at same viewport (copied from extract)
  side-by-side-01.png  # ref | target, same tile index
  v-<id>.png         # crop per violation (top 10 by severity), element outlined in red
```

Rules that make the loop work:

1. **`report.md` starts with the verdict**: `PASS` / `FAIL`, score (0–100), counts by severity, and a
   delta vs the previous run (`fixed / new / remaining`).
2. **Every violation is actionable**: stable `id` (hash of check + selector), `check`, `severity`,
   CSS `selector`, text snippet (≤ 40 chars), `property`, `actual`, `expected` (token name + value),
   and a one-line `fix` (e.g. `font-size: 15px → var(--font-size-base) (16px)`).
3. **Image paths are relative to the repo root** so Claude Code can open them with its Read tool.
   Tiles are capped at 1568 px on the long edge to avoid downscaling.
4. **Deterministic**: same page + same DNA → identical `report.json` except `runId`/timestamps.
   Violations sorted by severity, then document order.
5. **Bounded output**: at most 50 violations listed in `report.md` (rest summarized by check), so the
   report fits in context.
6. Exit code 1 only for `error` severity; `warn` never fails the run.

Loop protocol (documented in generated `.claude/rules/design.md`):
`npm run dna -- critique <url> --dna <file>` → read `report.md` → open `side-by-side-*.png` and `v-*.png`
→ fix → rerun. Stop when exit code is 0, or when `remaining` does not decrease for 3 consecutive runs
(then report to the user instead of looping).

### 3.4 Deterministic checks (MVP)

| Check id | Fails when (default tolerance) | Severity |
|----------|-------------------------------|----------|
| `color.off-palette` | element color/background ΔE2000 > 5 from every DNA palette and `allowedColors` color | error |
| `color.accent-area` | accent area ratio > DNA value × 1.5 | error |
| `color.accent-hues` | distinct accent hues > DNA count + 1 | warn |
| `type.off-scale` | font-size not in DNA scale (± 0.5px) | error |
| `type.jump-ratio` | `h1/body` < DNA ratio × 0.8 | error |
| `type.family-count` | distinct families > DNA count | error |
| `space.off-grid` | margin/padding/gap not a multiple of base unit (values ≤ 2px ignored) | warn |
| `space.on-grid-ratio` | page on-grid ratio < DNA ratio − 0.1 | error |
| `shape.radius-set` | radius not in DNA set (± 1px) | warn |
| `shape.shadow-variants` | distinct shadows > DNA count + 1 | warn |
| `a11y.contrast` | own text vs. backdrop below WCAG AA: 4.5:1, large text (≥ 24px, or ≥ 18.66px bold) 3:1 (see 3.11) | error for body text (≥ 30 chars, not heading/control), warn otherwise |
| `layout.measure` | median measure outside the script band (Latin 45–90 chars, CJK 20–45 full-width chars), narrowed to ≤ DNA × 1.2 and widened to ≥ DNA ÷ 1.2 when the DNA has the same script (always min ≤ max) | warn |
| `slop.*` | any Anti-Slop constraint in `antiSlop[]` violated | per constraint |

Score = `100 − Σ(error × 5) − Σ(warn × 1)`, floored at 0.

### 3.5 Anti-Slop defaults

Merged into every DNA unless the reference itself measurably uses the pattern (then dropped with a note):

- `slop.gradient-purple`: no gradient with any stop hue in 272–320° (OKLCH, indigo→purple; pure/royal blues at ~260–267° are not purple) on area > 5%. In critique, stops within ΔE2000 5 of a DNA palette color are exempt.
- `slop.radius-uniform`: not every rounded element has the same radius ≥ 12px.
- `slop.center-everything`: ≤ 60% of text blocks have `text-align: center`.
- `slop.shadow-soup`: ≤ 2 distinct `box-shadow` values.
- `slop.flat-hierarchy`: `h1/body` jump ratio ≥ 2.0.
- `slop.emoji-icons`: no emoji glyphs (`\p{Emoji_Presentation}` or pictograph + VS16) in any visible element's own text; ©/®/™ do not count.
- `slop.default-font`: primary family is not only a system default (`Inter`, `system-ui`, `Arial`) unless the reference uses it.

### 3.6 Compile outputs

- `tokens.css`: `:root` custom properties: `--color-*` (role-named), `--font-family-*`, `--font-size-*`
  (scale steps), `--line-height-*`, `--space-*` (multiples of base), `--radius-*`, `--shadow-*`,
  `--measure`, `--content-max-width`. Header comment links the source DNA file and hash.
- `.claude/rules/design.md`: < 120 lines. Sections: hard rules (numbers + tolerances), Anti-Slop "never"
  list, token usage ("use `var(--…)`, never raw px/hex"), and the critique loop protocol from 3.3.

### 3.7 HTTP API + viewer

- Hono server on `127.0.0.1:4317` (localhost only). Endpoints: `GET /api/refs`, `GET /api/refs/:name`,
  `GET /api/runs`, `GET /api/runs/:runId`, `POST /api/extract`, `POST /api/critique`, static files under `.dna/`.
- React viewer (Vite): ref list, DNA summary (palette swatches with area %, type scale, spacing scale),
  run list, run detail (verdict, violations table, side-by-side images). Read-only except "Run" buttons
  that call the same core functions as the CLI.

### 3.8 Storage & secrets

- All data under `.dna/` (gitignored). JSON + PNG only; no database.
- No API keys are needed in MVP. `.env.local` is reserved for Phase 2 (Claude API); never committed,
  never logged. `.env.example` lists names only.

### 3.9 MCP server (Phase 3)

`npm run mcp` (dev), `node dist/server/mcp/main.js` (after `npm run build`), or the `design-dna-mcp` bin
(`npx -y --package=github:shiro-gg0711/traceveil design-dna-mcp`, §3.13): stdio MCP server built on
`@modelcontextprotocol/server`. It works in the calling project (its cwd, or `DNA_STUDIO_DIR` when set), so data lives
in `<project>/.dna`. Every returned file is `{ path, absPath }`: `path` relative to that directory (as in reports),
`absPath` for the caller's Read tool. stdout carries JSON-RPC only (logs → stderr).

| Tool | Input | Output |
|------|-------|--------|
| `extract_dna` | `urls: string[1..5]`, `names?: string[]`, `viewport?` | `results[]: { url, dnaId, ok, error?, files {dna, tokensCss, designMd}, summary, ms }`; one DNA per URL, written to `.dna/refs/<dnaId>/{design-dna.json,tokens.css,design.md}`. A failing URL does not fail the others. |
| `get_design_rules` | `projectOrDnaId` (DNA id, Arena id, or design-dna.json path) | `{ dnaId, files, summary, tokensCss, designMd }` (recompiled from the DNA) |
| `apply_design_rules` | `dnaId`, `outDir?` (relative, inside the project; default `.`) | `{ dnaId, files {tokensCss, rules}, next }`; writes `<outDir>/tokens.css` and `<outDir>/.claude/rules/design.md` (overwrites). Absolute or `..` paths are tool errors. |
| `run_critic` | `targetUrl` (http(s)/file), `dnaId`, `viewport?` | `{ runId, verdict, exitCode, score, counts, delta, violations (≤ 20), violationsTotal, images[], reportMd, critiquePrompt, next }` |
| `blend_dna` (Phase 4) | `name`, `sources: string[2..3]`, `axes {palette, typography, spacing, surface}`, `accent?`, `contrast?: fix\|strict`, `dryRun?` | `{ ok, written, dnaId, axes, accent, files {dna, tokensCss, designMd, blendJson} \| null, contrast, summary, tokensCss, designMd, next }` (§3.12) |

Errors (unknown DNA, bad URL, browser failure) are MCP tool errors (`isError`), never a crashed server.

### 3.10 Design Arena (Phase 3)

Same DNA + same content, different compositions, compared side by side. Data in `.dna/arenas/<id>/`:
`arena.json` (input, `ArenaSpec`), `tokens.css`, `variants/<variantId>/index.html` (built-in layouts),
`runs/<runId>/` (critique runs; `latest.json` is **not** updated), `result.json` (`ArenaResult`). Schemas:
`src/arena/schema.ts` (`schemaVersion` 1).

- Variants: built-in `editorial-2col`, `asymmetric-split`, `type-led` (rendered from the content using only the
  DNA's tokens: no raw colors/sizes/spacing, no centering, gradients or shadows; muted text only if it meets AA),
  or `{ id, url }` for any page built elsewhere.
- Each variant is critiqued at PC (default 1440×900) and SP (390×844). A run narrower than 768px against a ≥ 1024px
  DNA downgrades `type.jump-ratio` and `layout.measure` to warn (desktop-calibrated).
- Variant score = mean of PC and SP scores. `ranking`: score desc, errors asc, id. `selected` is set from the
  viewer ("Adopt") and kept across re-runs while the variant exists.
- Entry points: `npm run dna -- arena <arena.json>` or `-- arena --id <id> --dna <dnaId> [--content <json>]`
  (default content `examples/arena-content.json`); API `GET /api/arenas`, `GET /api/arenas/:id`,
  `POST /api/arenas {id, ref, content?}`, `POST /api/arenas/:id/run`, `POST /api/arenas/:id/select {variantId|null}`;
  viewer "Arena" section with PC/SP toggle, scores, violations and Adopt.

### 3.11 Contrast check (Phase 3)

The collector records, for each element with own text, the background colors from the element up to the first
opaque one (`bgChain`) and whether a `background-image` comes first (`bgImage`). The backdrop is that chain
composited over white. When the CSS verdict fails, or a background image is involved, the backdrop is re-measured
from the screenshot (most frequent color inside the text box), so text over positioned media (hero video/img
layers that are not ancestors) is not a false positive. The check is absolute (WCAG), not relative to the DNA, so a
reference that fails AA also fails its own critique.

### 3.12 DNA blending (Phase 4)

Combine 2–3 extracted DNAs axis by axis into a new DNA. Pure core: `src/blend/merge.ts`, `src/blend/contrast.ts`;
schemas `src/blend/schema.ts` (`BlendInput`, `blend.json` = `BlendRecipe`, `schemaVersion` 1). `design-dna.json` is
unchanged (schemaVersion 2): the blend is written to `.dna/refs/<name>/` as an ordinary DNA (usable by critique,
arena, `get_design_rules`) plus `blend.json` (sources with hashes, axis picks, contrast audit) and `notes`.

| Axis | Fields taken from the picked source |
|------|-------------------------------------|
| `palette` | `color.*` (roles, accents, area ratios), `slop.purpleGradientAreaRatio` |
| `allowedColors` (follows palette/accent) | palette source's list; with an accent override, its non-accent entries plus the accent source's accents not in the palette (dedup by hex, ≤ 24). Never tokenized or contrast-audited. |
| `accent` (optional, default = palette) | accent entries + `accentAreaRatio`/`accentHueCount`; neutrals stay from `palette` (≤ 12 colors) |
| `typography` | `typography.*`, `layout.measureChars`, `layout.measureScript`, `slop.defaultFontPrimary` |
| `spacing` | `spacing.*` |
| `surface` | `shape.*`, `layout.contentMaxWidth`, `source` (+ copied reference screenshots), other `slop.*` |

`antiSlop` is re-derived from the blended numbers (`deriveAntiSlop`). Output is deterministic (no new timestamps).

Contrast integrity (WCAG 2.x, after hex rounding). Light/dark = relative luminance above/below 0.179.

| Pair | Minimum | Token moved by `fix` |
|------|---------|----------------------|
| each `text-primary*` / `text-muted*` × background and same-polarity surfaces | 4.5:1 | text |
| background color as text × each inverse-polarity surface | 4.5:1 | surface |
| primary accent (largest area) × best label of `#fff` / background / text-primary | 4.5:1 | accent |
| each accent × background | 3:1 (WCAG 1.4.11) | accent |

- `fix` (default): change only OKLCH lightness (hue kept; chroma reduced only to stay in gamut and tapered toward
  the extremes), the smallest step that passes; backgrounds are never moved. Text pairs are fixed before accents.
  If no lightness passes, `#000`/`#fff` with a warning. One `adjustments[]` record per token; each fix and the
  accent label choice are written to `notes` (→ design.md).
- `strict`: no changes; any failing pair → nothing written. A blend is only written when every pair passes.
- Entry points: `npm run dna -- blend <dna> <dna> [<dna>] --name <ref> --palette … --typography … --spacing …
  --surface … [--accent …] [--strict] [--dry-run]` (exit 0 written / 1 contrast fail / 2 tool error); API
  `POST /api/blend` (`BlendInput`; `dryRun: true` previews); MCP `blend_dna` (same input; returns files, contrast
  audit, summary, tokensCss, designMd); viewer "Blend" page (source checkboxes, one select per axis, live preview of
  palette, contrast pairs, type scale and tokens.css, Save).

### 3.13 Agent distribution (Phase 5)

- Package: `bin` `design-dna` (CLI) and `design-dna-mcp`; `prepare` builds `dist/server`, so a git install
  (`npx -y --package=github:shiro-gg0711/traceveil …`) works without npm publishing. `files` = `dist/server`.
- Claude Code plugin in `plugin/` (marketplace `.claude-plugin/marketplace.json` at the repo root): `.mcp.json` runs the
  bin via npx (`DESIGN_DNA_PKG` overrides the package spec), skill `design-dna` (tools + fix loop, model-invoked),
  user skills `dna-extract`, `dna-apply`, `dna-critique` (fix loop, ≤ 6 runs).
- Chromium is not bundled: a missing browser is a tool error naming `npx -y playwright@<pinned> install chromium`.

### 3.14 Desktop app

A standalone Electron app for people without a Node/Playwright setup. It adds no new core logic: the main process
(`desktop/main.ts`) starts the same Hono app in-process on `127.0.0.1:<free port>` and opens the built viewer.

- Data: `<userData>/workspace/.dna` (the process chdirs to `<userData>/workspace`, so report paths stay relative).
- Browser (decided 2026-12-13): `launch()` tries, in order, Playwright's build (`PLAYWRIGHT_BROWSERS_PATH`, set to
  `<userData>/browsers` in the app), installed Google Chrome, installed Microsoft Edge, then the cloud fallback path.
  With none, the viewer offers "Download Chromium" (`playwright install --only-shell chromium`, ~100 MB, run with
  `ELECTRON_RUN_AS_NODE`).
- Bridge (`desktop/preload.cjs` → `window.desktop`, sandboxed, context-isolated): browser status/download, open data
  folder, pick an `.html` file to critique (as a `file://` URL), export `tokens.css` + `.claude/rules/design.md` for a
  ref into a chosen folder (= `dna compile`). The viewer shows these controls only when the bridge exists.
- Packaging: `electron-builder` (`electron-builder.yml`, `asar: false` so Playwright can spawn its CLI and browser).
  `npm run dist:desktop` builds for the current OS into `release/`; `.github/workflows/desktop.yml` builds Windows
  NSIS, macOS DMG and Linux AppImage on `v*` tags and attaches them to a draft Release. Builds are unsigned.

## 4. Out of scope (MVP)

- Screenshot input (local HTML files: desktop app only, as `file://`, §3.14); authenticated or bot-protected pages.
- Claude API (or any VLM) auto-critique; image similarity metrics (SSIM etc.).
- Tailwind preset, Figma. (MCP server: added in Phase 3, §3.9.)
- Multiple viewports / responsive DNA; dark mode; motion/animation DNA.
- Merging multiple references into one DNA.
- Mapping violations back to source files (selector + snippet only).
- Editing DNA in the UI; auth; multi-user; deployment.

## 5. Data model: `design-dna.json`

Source of truth is the Zod schema in `src/core/schema.ts`; this is its contract. Units: px for lengths,
ratios as 0–1 floats unless named `*Ratio` for a quotient (e.g. `jumpRatio = 3.2`). Colors as `#rrggbb`.

```jsonc
{
  "schemaVersion": 3,
  "source": {
    "url": "https://example.com/",
    "capturedAt": "2026-12-12T19:30:00Z",
    "viewport": { "width": 1440, "height": 900 },
    "pageHeight": 6120,
    "screenshotTiles": ["shots/ref-01.png", "shots/ref-02.png"]
  },
  "color": {
    "palette": [
      { "hex": "#0a0a0a", "role": "text-primary", "areaRatio": 0.06, "usageCount": 412 },
      { "hex": "#6b6b6b", "role": "text-muted",   "areaRatio": 0.01, "usageCount": 40 },
      { "hex": "#ffffff", "role": "background", "areaRatio": 0.78, "usageCount": 88 },
      { "hex": "#ff5a1f", "role": "accent",     "areaRatio": 0.02, "usageCount": 14 }
    ],
    "allowedColors": [             // clusters ranked after the palette (≤ 24): accepted by checks, never tokens
      { "hex": "#0550ae", "role": "accent",     "areaRatio": 0.0001, "usageCount": 2 }
    ],
    "neutralAreaRatio": 0.95,
    "accentAreaRatio": 0.02,
    "accentHueCount": 1
  },
  "typography": {
    "families": [{ "family": "Söhne", "role": "body", "usageRatio": 0.82 }],
    "scale": [13, 15, 18, 24, 40, 64],
    "bodySize": 15,
    "h1Size": 64,
    "jumpRatio": 4.27,
    "scaleRatio": 1.33,
    "weights": [400, 500, 700],
    "lineHeight": { "body": 1.55, "heading": 1.05 },
    "headingLetterSpacingEm": -0.02
  },
  "spacing": {
    "baseUnit": 8,
    "scale": [4, 8, 16, 24, 32, 48, 96],
    "onGridRatio": 0.91,
    "sectionGapMedian": 128
  },
  "shape": {
    "radii": [{ "px": 0, "usageRatio": 0.7 }, { "px": 6, "usageRatio": 0.3 }],
    "borderWidths": [1],
    "borderUsageRatio": 0.12,
    "shadowCount": 1,
    "shadows": ["rgba(0, 0, 0, 0.08) 0px 1px 2px 0px"]   // ≤ 4 most used, transparent layers dropped
  },
  "layout": {
    "contentMaxWidth": 1200,
    "measureChars": 68,
    "measureScript": "latin"       // "cjk" when ≥ 50% of measured text is CJK: measure counts full-width chars, --measure in em
  },
  "slop": {                        // page-level metrics read by antiSlop[].metric
    "purpleGradientAreaRatio": 0,
    "uniformRadiusRatio": 0,       // share of rounded elements on one radius >= 12px (0 if < 3 rounded)
    "centeredTextRatio": 0.1,
    "emojiIconCount": 0,
    "defaultFontPrimary": 0        // 1 if the body family is Inter/system-ui/Arial/…
  },
  "antiSlop": [
    {
      "id": "slop.flat-hierarchy",
      "description": "h1/body jump ratio must be >= 2.0",
      "metric": "typography.jumpRatio",
      "op": ">=",
      "value": 2.0,
      "severity": "error",
      "origin": "default"          // "default" | "derived" (from this reference)
    }
  ],
  "notes": ["slop.default-font dropped: reference uses Inter"]
}
```

`CritiqueReport` (`report.json`) — summary fields: `runId`, `targetUrl`, `dnaPath`, `dnaHash`, `verdict`
(`pass|fail`), `score`, `counts {error, warn}`, `delta {previousRunId, fixed, new, remaining}` (vs previous
run on the same URL+DNA; `remaining` = current violation count), `measured` (same shape as the DNA metrics, for
the target), `violations[]` (`id, check, severity, selector, snippet, property, actual, expected, token, fix,
order, rect, crop`), `images[]` (`kind: target|ref|side-by-side|violation`, `path`).

Color roles (schema v3): `background`, `surface`, `text-primary`, `text-muted`, `accent`, `border`. Among neutral
colors used for running body text (p/li/… or long non-heading text), the one with the highest WCAG contrast
against the page background is `text-primary` (even if also used as a large surface); other text colors with
lower contrast are `text-muted`. Accent clusters with area < 0.2% are moved from the palette to `allowedColors` unless controls, links or headings use them
≥ 2 times (icons, syntax highlighting and other specks must not become accents or count as hues).

Implementation notes (Phase 2): Anti-Slop severities are `error` for gradient-purple, flat-hierarchy and
emoji-icons, `warn` for the rest; radius-uniform fails at a ≥ 0.9 share. Accent area below 0.5% of the page never
fails `color.accent-area`. Colors in `oklab()/oklch()` (as Chromium reports them) are converted to sRGB.

## 6. Architecture

Single npm package, no monorepo.

```
src/
  core/      schema.ts (Zod), color.ts (OKLab/ΔE2000), stats.ts   ← pure, unit-tested
  extract/   browser.ts (Playwright session), collect.ts (in-page script), analyze/*.ts
  compile/   tokens-css.ts, rules-md.ts
  critique/  checks/*.ts, report-md.ts, images.ts
  cli.ts     command parsing → core functions
  server/    Hono app
web/         Vite + React viewer
tests/       unit (*.test.ts)
e2e/         fixtures/*.html + *.e2e.test.ts (Playwright against local static server)
```

Analyzers and checks are **pure functions** over collected data (`CollectedPage` JSON), so they are
unit-tested without a browser. Only `extract/browser.ts` and `collect.ts` touch Playwright.

Dependencies (intended, keep to this list): `playwright`, `zod`, `hono`, `@hono/node-server`, `pngjs`,
`react`, `react-dom`, `vite`, `@vitejs/plugin-react`, `typescript`, `tsx`, `vitest`, `@biomejs/biome`,
`@modelcontextprotocol/server` (Phase 3, approved 2026-12-13),
type-only `@types/node`, `@types/pngjs`, `@types/react`, `@types/react-dom` (approved 2026-12-13), and
`electron` + `electron-builder` (dev, desktop app, approved 2026-12-13).

## 7. Definition of Done

### Phase 1 (this PR)
- [x] `SPEC.md` defines MVP scope, out of scope, `design-dna.json` model, and DoD.
- [x] `CLAUDE.md` (< 200 lines) defines exact build / typecheck / unit test / Playwright commands.

### MVP (Phase 2+)
1. `npm run verify` (lint + typecheck + unit + e2e) passes locally and in CI (GitHub Actions, ubuntu).
2. Zod: every written `design-dna.json` and `report.json` is parsed by its schema before write; tests
   assert invalid shapes are rejected.
3. Unit tests cover ΔE2000 (against published reference pairs), palette clustering, scale/base-unit
   fitting, every check in 3.4, and both compilers (snapshot of `tokens.css` / `design.md`).
4. E2E fixtures (offline, served from `e2e/fixtures/`):
   - `pro.html` → `extract` produces DNA with `jumpRatio` within ±0.05 and `baseUnit` = 8 (known values).
   - `critique pro.html --dna <pro DNA>` → exit 0, 0 errors.
   - `slop.html` (purple gradient, uniform 16px radii, centered text, 4 shadows, h1/body = 1.5) →
     exit 1 and reports at least `slop.gradient-purple`, `slop.radius-uniform`, `slop.shadow-soup`,
     `slop.flat-hierarchy`, `type.jump-ratio`.
   - Running `critique` twice on unchanged input gives identical `report.json` (ignoring run metadata).
   - Delta: fixing one violation in a copy of `slop.html` yields `fixed ≥ 1`.
5. Image outputs exist, are referenced by relative path in `report.md`, and no tile exceeds 1568 px.
6. One manual smoke run against a real public URL documented in `docs/smoke.md` (URL, DNA summary, timing).
7. Loop dogfood: Claude Code fixes `slop.html` copy to exit 0 using only `report.md` + images, ≤ 5 runs.
8. `compile` output: every `tokens.css` custom property resolves to a non-empty computed value when
   loaded in Chromium (e2e), and `design.md` < 120 lines.

### Phase 3
1. `npm run lint`, `typecheck`, `test`, `test:e2e`, `build` pass.
2. Unit tests: MCP tools over an in-memory transport (list, each tool, errors), Arena layouts (tokens only,
   escaping), spec/ranking/selection, API endpoints, contrast math and check.
3. E2E: contrast fixture (light body text → error; text over positioned media / background image → no violation);
   Arena with the three layouts at PC/SP in Chromium; MCP server spawned over stdio: `extract_dna` →
   `get_design_rules` → `run_critic` (fail on slop.html, delta on rerun, pass on pro.html).

### Phase 4
1. `npm run lint`, `typecheck`, `test`, `test:e2e`, `build` pass.
2. Unit tests: axis mapping, accent override, determinism, dry run / strict (nothing written), invalid picks;
   contrast math (minimal step, hue kept, greys stay grey, dark mode, fallback) and the pair audit; `blend_dna` over MCP.
3. E2E: blend two DNAs extracted from fixtures → valid DNA/tokens.css/design.md/blend.json, critique against it;
   Blend page in Chromium (select axes, preview, save).
4. Real sites: blend two extracted sites and report `tokens.css` + `design.md`.

### Desktop app
1. `npm run lint`, `typecheck`, `test`, `test:e2e`, `build:desktop` pass; `dist:desktop` produces an installer.
2. Unit test: browser-candidate fallback only skips "not installed" errors.
3. Packaged app launched for real: extract a public URL, export files, critique a local HTML file, run Arena;
   with no browser installed the viewer shows the download action.
