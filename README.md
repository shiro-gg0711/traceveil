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

## MCP server (use from other projects)

Claude Code in any project can call the studio directly. Build once (`npm run build`), then add this to the
other project's `.mcp.json` (replace the path with your clone):

```json
{
  "mcpServers": {
    "design-dna": {
      "command": "node",
      "args": ["/absolute/path/to/traceveil/dist/server/mcp/main.js"]
    }
  }
}
```

Without a build step, use `"command": "npx", "args": ["tsx", "/absolute/path/to/traceveil/src/mcp/main.ts"]`.
Data is always stored in the studio's own `.dna/` (override with `"env": { "DNA_STUDIO_DIR": "/some/dir" }`).

| Tool | Input | Returns |
|------|-------|---------|
| `extract_dna` | `{ urls: string[], names?: string[], viewport?: {width,height} }` | per URL: `dnaId`, `files.{dna,tokensCss,designMd}` (`path` + `absPath`), numeric `summary` |
| `get_design_rules` | `{ projectOrDnaId }` (DNA id, Arena id or design-dna.json path) | `tokensCss`, `designMd` (Anti-Slop rules + fix-loop protocol), `files`, `summary` |
| `run_critic` | `{ targetUrl, dnaId, viewport? }` | `verdict`, `exitCode`, `score`, `counts`, `delta` vs previous run, top 20 `violations` with token fixes, `images[]` (side-by-side, crops) with `absPath`, `reportMd`, `critiquePrompt`, `next` |

Typical loop in the other project: `get_design_rules` → copy `tokensCss` into the app and follow `designMd` → run
the dev server → `run_critic` → open the returned images with Read → fix → repeat until `exitCode` is 0 or
`delta.remaining` stops decreasing for 3 runs.

## Design Arena

Same DNA and content, three compositions (`editorial-2col`, `asymmetric-split`, `type-led`), each critiqued at
PC 1440 and SP 390. Results are in `.dna/arenas/<id>/result.json`; the viewer's **Arena** section shows them side by
side with scores and violations, and **Adopt this** records the chosen variant. Add your own pages as
`{ "id": "mine", "url": "http://localhost:5173/" }` variants in an `arena.json` (see `SPEC.md` §3.10).

## Verification

```bash
npm run lint && npm run typecheck && npm test && npm run test:e2e && npm run build
```
