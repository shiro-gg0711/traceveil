# CLAUDE.md — Design DNA Studio

Local-first tool: extract quantitative design rules ("Design DNA") from reference sites with Playwright,
compile them to `tokens.css` + `.claude/rules/design.md`, and critique pages against them.
Full spec: `SPEC.md` (read it before changing scope, schemas, or checks).

## Language

- **Always respond to the user in Japanese.** Lead with the conclusion; keep it concise. No filler or flattery.
- Give brief rationale and trade-offs for technical decisions.
- Code, identifiers, commit messages, and code comments are in English.

## Status

MVP implemented (CLI + API + viewer); Phase 3 adds the MCP server, Design Arena and `a11y.contrast`;
Phase 4 adds DNA blending (`blend`, `blend_dna`, viewer Blend page); Phase 5 ships it to agents (`plugin/`, npx bins, `apply_design_rules`); the Electron desktop app is SPEC §3.14. The scripts below are the contract; if one is missing, add it with
exactly this name — do not invent another. Real-site smoke results: `docs/smoke.md`.

## Setup

```bash
npm ci
npx playwright install chromium      # local machines only (see Gotchas for cloud)
```

## Verification commands (run before every commit)

| Purpose | Command |
|---------|---------|
| Format + lint (Biome) | `npm run lint` (auto-fix: `npm run lint:fix`) |
| Typecheck | `npm run typecheck` → `tsc --noEmit -p tsconfig.json` |
| Unit tests (no browser) | `npm test` → `vitest run` |
| Single unit test | `npx vitest run tests/<file>.test.ts -t "<name>"` |
| Playwright e2e (offline fixtures) | `npm run test:e2e` → `vitest run --config vitest.e2e.config.ts` |
| Single e2e test | `npx vitest run --config vitest.e2e.config.ts e2e/<file>.e2e.test.ts` |
| Build (server + viewer) | `npm run build` → `build:server` (`tsc -p tsconfig.build.json`) + `vite build` |
| Desktop app (dev run) | `npm run desktop` → build + `electron .` |
| Desktop installer (current OS) | `npm run dist:desktop` → `release/` (CI: `.github/workflows/desktop.yml` on `v*` tags) |
| Everything (CI gate) | `npm run verify` → lint + typecheck + test + test:e2e |

When a run fails, re-run only the failing test file while fixing; run `npm run verify` once at the end.

## Running the tool

```bash
npm run dna -- extract https://example.com/ --name example   # → .dna/refs/example/
npm run dna -- compile .dna/refs/example/design-dna.json --out .
npm run dna -- critique http://localhost:5173/ --dna .dna/refs/example/design-dna.json
npm run dna -- arena --id landing --dna example                # 3 compositions × PC/SP → .dna/arenas/landing/
npm run dna -- blend nodejs digitalgrid --name mix --palette digitalgrid --typography nodejs \
  --spacing nodejs --surface digitalgrid [--accent <dna>] [--strict] [--dry-run]   # → .dna/refs/mix/ (+ blend.json)
npm run dev        # Hono API on 127.0.0.1:4317 + Vite viewer
npm run mcp        # MCP server (stdio) for other projects; built: node dist/server/mcp/main.js
```

`critique` exit codes: `0` pass, `1` error-severity violations, `2` tool error.

## Critique fix loop (for pages you generate)

1. Run `critique`. Read `.dna/runs/latest.json` → open that run's `report.md`.
2. Open `shots/side-by-side-*.png` and `shots/v-*.png` with the Read tool (paths in report are repo-relative).
3. Fix using tokens (`var(--…)`), never raw px/hex. Rerun.
4. Stop when exit code is 0, or when `delta.remaining` has not decreased for 3 runs — then report to the user.

## Layout

```
src/core/      Zod schemas (schema.ts = source of truth for design-dna.json & report.json), color math, stats
src/extract/   Playwright session + in-page collector + pure analyzers
src/compile/   tokens.css and design.md generators
src/critique/  pure checks, report + image writers
src/blend/     DNA blending: merge.ts (axes), contrast.ts (WCAG pair audit + OKLCH lightness fix), index.ts (files)
src/arena/     Design Arena: schema, token-only layouts, runArena (critique at PC + SP)
src/mcp/       MCP server: tools.ts (handlers, unit-tested), server.ts (registration), main.ts (stdio)
plugin/        Claude Code plugin: .mcp.json (npx), skills/ (design-dna, dna-extract, dna-apply, dna-critique)
src/cli.ts     CLI entry      src/server/  Hono API      web/  React viewer (web/src/Arena.tsx)
desktop/       Electron main.ts (in-process API, IPC) + preload.cjs (window.desktop; types in web/src/desktop.ts)
tests/         unit tests     e2e/         fixtures/*.html + *.e2e.test.ts
.dna/          generated refs and runs (gitignored)
```

## Rules

- Design rules are numbers with tolerances. Never encode adjectives ("modern", "clean") as rules.
- Analyzers and checks are pure functions over `CollectedPage` data; only `src/extract/browser.ts` and
  `collect.ts` touch Playwright. Unit-test pure code without a browser.
- Parse every written JSON (`design-dna.json`, `report.json`) with its Zod schema before writing.
- Changing a schema: bump `schemaVersion`, update `SPEC.md` §5 and fixtures in the same commit.
- Critique output must stay deterministic: stable sort (severity, then document order), stable
  violation ids, no timestamps except run metadata. A test asserts this.
- Keep dependencies to the list in `SPEC.md` §6; ask before adding one.
- No network in tests: e2e uses `e2e/fixtures/` served by the local static server in global setup.
- Server binds to `127.0.0.1` only.

## Secrets

- API keys only in `.env.local` (gitignored). Never hardcode, log, commit, or echo them.
- MVP needs no keys. `.env.example` lists variable names with empty values.

## Gotchas

- Claude Code cloud containers ship Chromium + Playwright preinstalled: do **not** run
  `npx playwright install`; if the pinned version mismatches, launch with
  `executablePath: '/opt/pw-browsers/chromium'`.
- Measure only after `await document.fonts.ready`, animations disabled
  (`reducedMotion: 'reduce'` + injected `*{animation:none!important;transition:none!important}`),
  and one scroll to the bottom and back for lazy content.
- Computed `font-size`/`line-height` come back as px strings; `line-height: normal` must be resolved
  from the font metrics fallback (1.2) — don't parse it as NaN.
- Color area ratios come from screenshot pixels, not CSS: transparent backgrounds would otherwise be miscounted.
- Screenshot tiles must be ≤ 1568 px on the long edge so they are not downscaled when read as images.
- `deviceScaleFactor: 1` for all measurement screenshots (px values must match CSS px).
- MCP stdio: never write to stdout from server code (main.ts redirects console.log to stderr). Paths returned to
  other projects need `absPath`; the server works in the caller's cwd (`DNA_STUDIO_DIR` overrides), not this repo.
- Distribution: `plugin/` (Claude Code plugin) + `.claude-plugin/marketplace.json`; `prepare` builds `dist/server` so
  `npx --package=github:…` works. Validate with `claude plugin validate plugin && claude plugin validate .`. Keep
  `PLAYWRIGHT_VERSION` in `src/extract/browser.ts` equal to the pinned `playwright` (a test checks it).
- Arena critique runs pass `updateLatest: false` so they never move `.dna/runs/latest.json` (the fix-loop pointer).
- Blends are written only when every contrast pair passes (strict mode writes nothing on failure). A blend name may
  not equal a source id; the reference screenshots come from the `surface` source.
- `a11y.contrast` re-checks failing text against the screenshot backdrop; keep `sampleBg` wired in critique runs,
  or text over hero videos/images becomes false positives.
- Desktop: the main process chdirs to `<userData>/workspace` and sets `PLAYWRIGHT_BROWSERS_PATH` before importing
  any `src/` module (Playwright reads it at import) — keep those imports dynamic. `playwright/cli.js` is not in the
  package `exports`; resolve it via `playwright/package.json`. Viewer code must work without `window.desktop`.
