# Design DNA Studio

Local-first tool that measures quantitative design rules ("Design DNA") from reference sites with Playwright,
compiles them to `tokens.css` + `design.md`, and critiques pages against them (DOM ruler checks + screenshots).
Spec: [`SPEC.md`](SPEC.md) · agent guide: [`CLAUDE.md`](CLAUDE.md).

```bash
npm ci
npx playwright install chromium        # once per machine
npm run build                          # dist/server (incl. MCP server) + dist/web
```

## CLI

```bash
npm run dna -- extract https://example.com/ --name example
npm run dna -- critique http://localhost:5173/ --dna .dna/refs/example/design-dna.json   # exit 0 / 1 / 2
npm run dna -- arena --id landing --dna example                 # Design Arena with examples/arena-content.json
npm run dev                                                     # viewer: http://127.0.0.1:5173
```

## Use from AI agents (other projects)

### Claude Code plugin (recommended)

```text
/plugin marketplace add shiro-gg0711/traceveil
/plugin install design-dna-studio@design-dna
```

Then, once per machine: `npx -y playwright@1.63.0 install chromium`. In any project:

```text
/design-dna-studio:dna-extract https://nodejs.org/en         # → .dna/refs/<id>/ in this project
/design-dna-studio:dna-apply nodejs.org-en                   # → tokens.css + .claude/rules/design.md
/design-dna-studio:dna-critique http://localhost:5173/ nodejs.org-en   # critique → fix → rerun until pass
```

The plugin starts the MCP server with `npx -y --package=github:shiro-gg0711/traceveil design-dna-mcp` (first start
builds it, about 10-60 s; private repo needs git access). Set `DESIGN_DNA_PKG` to use another source, e.g. a local
clone: `DESIGN_DNA_PKG=/path/to/traceveil`. The `design-dna` skill tells Claude when to use the tools on its own.

### Any MCP client (Cursor, Codex, Claude Desktop, …)

```json
{
  "mcpServers": {
    "design-dna": {
      "command": "npx",
      "args": ["-y", "--package=github:shiro-gg0711/traceveil", "design-dna-mcp"]
    }
  }
}
```

The server works in the directory it is started in (data in `./.dna/`); set `"env": { "DNA_STUDIO_DIR": "/abs/project" }`
if your client starts servers elsewhere. CLI without cloning: `npx -y --package=github:shiro-gg0711/traceveil design-dna --help`.
Add `.dna/` to the project's `.gitignore`.

| Tool | Input | Returns |
|------|-------|---------|
| `extract_dna` | `{ urls: string[], names?: string[], viewport?: {width,height} }` | per URL: `dnaId`, `files.{dna,tokensCss,designMd}` (`path` + `absPath`), numeric `summary` |
| `get_design_rules` | `{ projectOrDnaId }` (DNA id, Arena id or design-dna.json path) | `tokensCss`, `designMd` (Anti-Slop rules + fix-loop protocol), `files`, `summary` |
| `apply_design_rules` | `{ dnaId, outDir? }` | writes `tokens.css` + `.claude/rules/design.md` into the project; `files`, `next` |
| `run_critic` | `{ targetUrl, dnaId, viewport? }` | `verdict`, `exitCode`, `score`, `counts`, `delta` vs previous run, top 20 `violations` with token fixes, `images[]` (side-by-side, crops) with `absPath`, `reportMd`, `critiquePrompt`, `next` |

Typical loop in the other project: `extract_dna` → `apply_design_rules` (or `get_design_rules` and copy `tokensCss`) and follow `designMd` → run
the dev server → `run_critic` → open the returned images with Read → fix → repeat until `exitCode` is 0 or
`delta.remaining` stops decreasing for 3 runs.

## Design Arena

Same DNA and content, three compositions (`editorial-2col`, `asymmetric-split`, `type-led`), each critiqued at
PC 1440 and SP 390. Results are in `.dna/arenas/<id>/result.json`; the viewer's **Arena** section shows them side by
side with scores and violations, and **Adopt this** records the chosen variant. Add your own pages as
`{ "id": "mine", "url": "http://localhost:5173/" }` variants in an `arena.json` (see `SPEC.md` §3.10).

## Desktop app

No Node setup needed: download the installer for your OS from GitHub Releases (built by
`.github/workflows/desktop.yml` on `v*` tags; unsigned, so macOS/Windows warn on first launch). Everything in the
viewer works from the window: extract, critique (including a local `.html` file), Blend, Arena, and exporting
`tokens.css` + `.claude/rules/design.md` into a project folder. The app uses your installed Chrome or Edge; if
neither exists it offers a one-click Chromium download (~100 MB). Data lives in the app's user-data folder
("Open data folder").

```bash
npm run desktop        # run from source
npm run dist:desktop   # installer for the current OS → release/
```

## Verification

```bash
npm run lint && npm run typecheck && npm test && npm run test:e2e && npm run build
```
