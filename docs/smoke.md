# Smoke runs (manual, 2026-12-12)

Environment: Claude Code cloud container, Node 22, Playwright 1.63 (Chromium 1243), viewport 1440×900.

## 1. Real public URL: `https://nodejs.org/en`

```bash
npm run dna -- extract https://nodejs.org/en --name nodejs   # 3.6–3.9 s, exit 0
npm run dna -- compile .dna/refs/nodejs/design-dna.json --out .dna/out/nodejs
```

DNA summary:

| Dimension | Value |
|---|---|
| Palette | 12 colors (cap reached) + 9 `allowedColors` (badges, code tokens); background `#ffffff` 81%, accent area 6.2%, 5 accent hues |
| Type | families `OPEN_SANS` (body, next/font variable name) + `SFMono-Regular`; scale 12/14/16/18/48 px; body 14, h1 48, jump 3.43 |
| Spacing | base 4 px, on-grid 0.84, scale 4–112 px |
| Shape | radii 0/4/6/8/12/full, 2 shadows (transparent utility layers dropped) |
| Layout | content max width 1344 px, measure 97.7 chars/line |
| Anti-Slop | 6 rules; `slop.emoji-icons` dropped (the page uses one emoji in a button) |

Self-critique of the same URL against its own DNA (schema v2, with `allowedColors`): `PASS`, 0 errors / 55 warns.
(Before `allowedColors`, the 12-color cap produced 8 `color.off-palette` errors here.)
- Warns are `space.off-grid` (6 px paddings etc.; the reference itself is only 84% on-grid) and `layout.measure`.

## 2. Fix loop dogfood: copy of `e2e/fixtures/slop.html` against the `pro.html` DNA

| Run | Exit | Score | Errors / warns | Delta |
|---|---|---|---|---|
| 1 | 1 | 0 | 20 / 39 | first run, remaining 59 |
| 2 | 0 | 99 | 0 / 1 | fixed 59, new 1, remaining 1 |

Fix applied from `report.md` only: linked the compiled `tokens.css`, replaced every raw px/hex with `var(--…)`,
removed the purple gradient, emoji, shadows and centered text, set h1 to `--font-size-2xl`.
The remaining warn is `layout.measure` (hero paragraph wraps at 38 chars/line).

## Known limits (need human judgment)

- `space.off-grid` warns are noisy on real sites (55 warns → score 45 even when the page is its own reference).
- Font family names come from computed styles; sites using `next/font` report variable names such as `OPEN_SANS`.
- Full-page screenshots are clipped at 16000 px; fixed headers render once at the top.
- Bot-protected pages or pages needing login are out of scope; the cloud container can only reach allowlisted hosts.
