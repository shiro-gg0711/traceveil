// Built-in Arena compositions. Pure: (layout, content, DNA) → standalone HTML that styles itself only
// with the DNA's tokens (var(--…) from tokens.css), so the variants differ in composition alone.
import { buildTokens, nearestToken, type Token } from '../compile/tokens.js';
import { contrastRatio, deltaEHex, hexToRgb } from '../core/color.js';
import type { DesignDna } from '../core/schema.js';
import { AA } from '../critique/contrast.js';
import type { ArenaContent, Layout } from './schema.js';

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );

/** Token vocabulary a layout may use, resolved against one DNA. */
export interface Vocab {
  fs: { small: string; base: string; h3: string; h2: string; h1: string; h1Sp: string };
  space: (px: number) => string;
  color: {
    bg: string;
    text: string;
    muted: string;
    accent: string;
    onAccent: string;
    border: string;
    panel: string;
  };
  font: { body: string; heading: string };
  radius: string;
}

const v = (t: Token | undefined, fallback: string) => (t ? `var(${t.name})` : fallback);

export function vocab(dna: DesignDna): Vocab {
  const tokens = buildTokens(dna);
  const named = (name: string) => tokens.find((t) => t.name === name);
  const colors = tokens.filter((t) => t.group === 'color');
  const firstColor = (prefix: string) => colors.find((t) => t.name.startsWith(prefix));
  const fsTok = (px: number) => nearestToken(tokens, 'font-size', px);
  const body = dna.typography.bodySize;
  const h1 = dna.typography.h1Size;
  const sizes = tokens.filter((t) => t.group === 'font-size').map((t) => t.num ?? 0);
  const below = sizes.filter((s) => s < body).sort((a, b) => b - a)[0] ?? body;

  const bg = firstColor('--color-background');
  const bgHex = bg?.value ?? '#ffffff';
  const text = firstColor('--color-text-primary') ?? firstColor('--color-text');
  const accent = firstColor('--color-accent');
  // Panel: the surface closest to the background that is still distinguishable (ΔE > 2).
  const panel = colors
    .filter((t) => t.name.startsWith('--color-surface') && deltaEHex(t.value, bgHex) > 2)
    .sort((a, b) => deltaEHex(a.value, bgHex) - deltaEHex(b.value, bgHex))[0];
  const cr = (a: string, b: string) => contrastRatio(hexToRgb(a), hexToRgb(b));
  // Text on accent: background or primary text, whichever contrasts more with the accent.
  const onAccent = accent && text && cr(text.value, accent.value) > cr(bgHex, accent.value) ? text : bg;
  // Muted text only where it still meets WCAG AA on the background.
  const mutedTok = firstColor('--color-text-muted');
  const muted = mutedTok && cr(mutedTok.value, bgHex) >= AA.normal ? mutedTok : text;

  return {
    fs: {
      small: v(fsTok(below), 'inherit'),
      base: v(named('--font-size-base') ?? fsTok(body), 'inherit'),
      h3: v(fsTok(body * 1.25), 'inherit'),
      h2: v(fsTok(Math.sqrt(body * h1)), 'inherit'),
      h1: v(fsTok(h1), 'inherit'),
      h1Sp: v(fsTok(Math.max(h1 * 0.6, body * 2.2)), 'inherit'),
    },
    space: (px) => v(nearestToken(tokens, 'space', px), '0'),
    color: {
      bg: v(bg, 'Canvas'),
      text: v(text, 'CanvasText'),
      muted: v(muted, 'CanvasText'),
      accent: v(accent ?? text, 'CanvasText'),
      onAccent: v(onAccent, 'Canvas'),
      border: v(firstColor('--color-border') ?? text, 'CanvasText'),
      panel: v(panel ?? bg, 'Canvas'),
    },
    font: {
      body: v(named('--font-family-body') ?? tokens.find((t) => t.group === 'font-family'), 'inherit'),
      heading: v(
        named('--font-family-heading') ??
          named('--font-family-body') ??
          tokens.find((t) => t.group === 'font-family'),
        'inherit',
      ),
    },
    radius: v(
      tokens.find((t) => t.group === 'radius' && (t.num ?? 0) > 0 && t.name !== '--radius-full'),
      '0',
    ),
  };
}

function baseCss(k: Vocab): string {
  return `
*,*::before,*::after{box-sizing:border-box}
html{background:${k.color.bg}}
body{margin:0;background:${k.color.bg};color:${k.color.text};font-family:${k.font.body};font-size:${k.fs.base};line-height:var(--line-height-body)}
h1,h2,h3{font-family:${k.font.heading};line-height:var(--line-height-heading);letter-spacing:var(--letter-spacing-heading);margin:0}
h1{font-size:${k.fs.h1}}
h2{font-size:${k.fs.h2}}
h3{font-size:${k.fs.h3}}
p,ul{margin:0}
p{max-width:var(--measure)}
ul{padding-left:${k.space(20)}}
li+li{margin-top:${k.space(8)}}
a{color:inherit}
.wrap{max-width:var(--content-max-width);margin:0 auto;padding:0 ${k.space(48)}}
.bar{display:flex;justify-content:space-between;align-items:center;padding-top:${k.space(24)};padding-bottom:${k.space(24)}}
.brand{font-weight:700;font-size:${k.fs.base}}
.btn{display:inline-block;background:${k.color.accent};color:${k.color.onAccent};padding:${k.space(16)} ${k.space(24)};border-radius:${k.radius};text-decoration:none;font-weight:700}
.muted{color:${k.color.muted}}
footer{padding-top:${k.space(48)};padding-bottom:${k.space(48)};font-size:${k.fs.small};color:${k.color.muted}}
@media (max-width:767px){
  h1{font-size:${k.fs.h1Sp}}
  .wrap{padding:0 ${k.space(20)}}
}`;
}

const items = (list?: string[]) =>
  list?.length ? `<ul>${list.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '';

const header = (c: ArenaContent) =>
  `<header class="wrap bar"><span class="brand">${esc(c.brand)}</span><a class="btn" href="#cta">${esc(c.cta.label)}</a></header>`;

const footer = (c: ArenaContent) => `<footer class="wrap">© ${esc(c.brand)}</footer>`;

/** Editorial two-column: wide headline, then sections as a narrow heading rail + reading column. */
function editorial(c: ArenaContent, k: Vocab) {
  const css = `
.hero{padding-top:${k.space(96)};padding-bottom:${k.space(64)};border-bottom:1px solid ${k.color.border}}
.hero h1{max-width:18ch}
.hero p{margin-top:${k.space(24)};font-size:${k.fs.h3}}
.row{display:grid;grid-template-columns:minmax(0,4fr) minmax(0,8fr);gap:${k.space(48)};padding-top:${k.space(64)};padding-bottom:${k.space(64)};border-bottom:1px solid ${k.color.border}}
.row .body{display:grid;gap:${k.space(16)}}
@media (max-width:767px){.row{grid-template-columns:minmax(0,1fr);gap:${k.space(16)}}.hero{padding-top:${k.space(48)}}}`;
  const body = `${header(c)}
<main class="wrap">
  <section class="hero"><h1>${esc(c.headline)}</h1><p class="muted">${esc(c.lede)}</p></section>
  ${c.sections
    .map(
      (s) =>
        `<section class="row"><h2>${esc(s.heading)}</h2><div class="body"><p>${esc(s.body)}</p>${items(s.items)}</div></section>`,
    )
    .join('\n  ')}
  <section class="row" id="cta"><h2>${esc(c.cta.label)}</h2><div class="body"><p><a class="btn" href="#cta">${esc(c.cta.label)}</a></p></div></section>
</main>
${footer(c)}`;
  return { css, body };
}

/** Asymmetric split: 7/5 hero with the lede pinned low on the right, sections alternate 5/7 and 7/5. */
function asymmetric(c: ArenaContent, k: Vocab) {
  const css = `
.hero{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);gap:${k.space(64)};align-items:end;padding-top:${k.space(96)};padding-bottom:${k.space(96)}}
.hero .side{display:grid;gap:${k.space(24)};justify-items:start}
.split{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:${k.space(64)};padding-top:${k.space(64)};padding-bottom:${k.space(64)}}
.split.flip{grid-template-columns:minmax(0,7fr) minmax(0,5fr)}
.split.flip h2{order:2}
.panel{background:${k.color.panel};border:1px solid ${k.color.border};padding:${k.space(48)};border-radius:${k.radius};display:grid;gap:${k.space(16)}}
@media (max-width:767px){.hero,.split,.split.flip{grid-template-columns:minmax(0,1fr);gap:${k.space(24)};padding-top:${k.space(48)};padding-bottom:${k.space(48)}}.split.flip h2{order:0}.panel{padding:${k.space(24)}}}`;
  const body = `${header(c)}
<main class="wrap">
  <section class="hero"><h1>${esc(c.headline)}</h1><div class="side"><p class="muted">${esc(c.lede)}</p><a class="btn" href="#cta" id="cta">${esc(c.cta.label)}</a></div></section>
  ${c.sections
    .map(
      (s, i) =>
        `<section class="split${i % 2 ? ' flip' : ''}"><h2>${esc(s.heading)}</h2><div class="panel"><p>${esc(s.body)}</p>${items(s.items)}</div></section>`,
    )
    .join('\n  ')}
</main>
${footer(c)}`;
  return { css, body };
}

/** Typography-led: oversized headline, one reading column, numbered sections, no panels. */
function typeLed(c: ArenaContent, k: Vocab) {
  const css = `
.hero{padding-top:${k.space(128)};padding-bottom:${k.space(96)}}
.hero p{margin-top:${k.space(32)};font-size:${k.fs.h3}}
.num{display:block;font-family:${k.font.heading};font-size:${k.fs.h2};color:${k.color.accent};line-height:var(--line-height-heading)}
.item{display:grid;gap:${k.space(16)};padding-top:${k.space(48)};padding-bottom:${k.space(48)};border-top:1px solid ${k.color.border};max-width:var(--measure)}
.item h2{font-size:${k.fs.h3}}
.cta{padding-top:${k.space(64)};padding-bottom:${k.space(64)}}
.cta a{font-family:${k.font.heading};font-size:${k.fs.h2};color:${k.color.accent}}
@media (max-width:767px){.hero{padding-top:${k.space(64)};padding-bottom:${k.space(48)}}}`;
  const body = `<header class="wrap bar"><span class="brand">${esc(c.brand)}</span></header>
<main class="wrap">
  <section class="hero"><h1>${esc(c.headline)}</h1><p class="muted">${esc(c.lede)}</p></section>
  ${c.sections
    .map(
      (s, i) =>
        `<section class="item"><span class="num">${String(i + 1).padStart(2, '0')}</span><h2>${esc(s.heading)}</h2><p>${esc(s.body)}</p>${items(s.items)}</section>`,
    )
    .join('\n  ')}
  <section class="cta" id="cta"><a href="#cta">${esc(c.cta.label)} →</a></section>
</main>
${footer(c)}`;
  return { css, body };
}

export const LAYOUT_LABELS: Record<Layout, string> = {
  'editorial-2col': 'Editorial 2-column',
  'asymmetric-split': 'Asymmetric split',
  'type-led': 'Typography-led',
};

/** Standalone HTML for one composition. `tokensHref` points at the DNA's compiled tokens.css. */
export function renderLayout(
  layout: Layout,
  content: ArenaContent,
  dna: DesignDna,
  tokensHref: string,
): string {
  const k = vocab(dna);
  const { css, body } =
    layout === 'editorial-2col'
      ? editorial(content, k)
      : layout === 'asymmetric-split'
        ? asymmetric(content, k)
        : typeLed(content, k);
  const lang = /[぀-ヿ一-鿿]/.test(content.headline + content.lede) ? 'ja' : 'en';
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(content.brand)} — ${LAYOUT_LABELS[layout]}</title>
<link rel="stylesheet" href="${esc(tokensHref)}">
<style>${baseCss(k)}${css}
</style>
</head>
<body>
${body}
</body>
</html>
`;
}
