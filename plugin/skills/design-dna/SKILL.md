---
name: design-dna
description: Use when building or restyling UI that should follow a reference site's design, or when the user mentions Design DNA, design tokens from a URL, Anti-Slop rules, or critiquing a page against a reference. Explains the design-dna MCP tools and the critique fix loop.
---

# Design DNA Studio

The `design-dna` MCP server measures reference sites with Playwright and turns the result into numbers:
palette with area ratios, type scale (`h1/body` jump ratio), spacing grid, radii, measure, plus an Anti-Slop
never-list. Data is stored in `<project>/.dna/` (add `.dna/` to `.gitignore`).

## Tools

| Tool | Use it to |
|------|-----------|
| `extract_dna` | Measure 1-5 public URLs → one DNA id per URL (10-40 s each). |
| `blend_dna` | Mix 2-3 DNAs axis by axis (palette / typography / spacing / surface) with WCAG contrast repair. |
| `get_design_rules` | Read `tokensCss` + `designMd` of a DNA before writing UI code. |
| `apply_design_rules` | Write `tokens.css` and `.claude/rules/design.md` into this project. |
| `run_critic` | Critique a running page (dev server or `file://`) against a DNA: verdict, score, delta, violations with token fixes, screenshots. |

## Rules while writing UI

- Use only `var(--…)` from the applied `tokens.css`. Never raw px or hex values, never adjectives as rules.
- Follow every "Never" item in `.claude/rules/design.md`.
- After a page renders, always run the fix loop below before saying the UI is done.

## Fix loop

1. `run_critic` with the page URL and DNA id.
2. Open the returned `images[].absPath` (side-by-side first, then violation crops) with the Read tool.
3. Fix each violation using the token in its `fix` line. Change CSS/markup only where the violation points.
4. Call `run_critic` again. Stop when `exitCode` is 0, or when `delta.remaining` has not decreased for 3 runs;
   then report score, remaining violations and the `reportMd` path to the user.

## Errors

- "Chromium for Playwright … is not installed": tell the user to run the command in the message once
  (`npx -y playwright@<version> install chromium`), then retry.
- A URL that fails to load returns `ok: false` for that URL only; report it and continue with the others.
