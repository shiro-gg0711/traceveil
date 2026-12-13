// In-page collector. Kept as a plain JS string so bundlers/transpilers cannot inject helpers
// (e.g. esbuild's __name) that do not exist inside the page.
// Returns everything of CollectedPage except `url`, `viewport` and `pixels`.

import { CJK_SOURCE, EMOJI_SOURCE } from '../core/text.js';

export const MAX_ELEMENTS = 8000;

export const COLLECT_SCRIPT = String.raw`(() => {
  const MAX = ${MAX_ELEMENTS};
  const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
  const SKIP = new Set(['script','style','noscript','template','head','meta','link','title','br','wbr','option','source','track','param']);
  const ws = (s) => s.replace(/\s+/g, ' ').trim();
  const CJK = new RegExp(${JSON.stringify(CJK_SOURCE)}, 'gu');
  const EMOJI = new RegExp(${JSON.stringify(EMOJI_SOURCE)}, 'gu');
  const cjkRatio = (t) => {
    const chars = t.replace(/\s+/g, '');
    if (!chars) return 0;
    const n = (chars.match(CJK) || []).length;
    return Math.round((n / [...chars].length) * 1000) / 1000;
  };

  const selectorOf = (el) => {
    if (el === document.documentElement) return 'html';
    if (el === document.body) return 'body';
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement) {
      if (cur.id && /^[A-Za-z][\w-]*$/.test(cur.id) && document.querySelectorAll('#' + cur.id).length === 1) {
        parts.unshift('#' + cur.id);
        return parts.join(' > ');
      }
      const tag = cur.tagName.toLowerCase();
      const parent = cur.parentElement;
      let part = tag;
      if (parent) {
        const same = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
        if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(cur) + 1) + ')';
      }
      parts.unshift(part);
      cur = parent;
    }
    parts.unshift('body');
    return parts.join(' > ');
  };

  const ownText = (el) => {
    let t = '';
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.textContent;
    return ws(t);
  };

  const radiusPx = (cs, w, h) => {
    let max = 0;
    for (const v of [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius]) {
      const first = (v || '0').split(' ')[0];
      if (first.endsWith('%')) { if (num(first) > 0) return 9999; continue; }
      max = Math.max(max, num(first));
    }
    if (max >= 500 || (max > 0 && max >= Math.min(w, h) / 2 && Math.min(w, h) > 0 && max >= 100)) return 9999;
    return max;
  };

  const measureOf = (el, len) => {
    if (len < 60) return null;
    const range = document.createRange();
    range.selectNodeContents(el);
    const tops = [];
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue;
      if (!tops.some((t) => Math.abs(t - r.top) < 3)) tops.push(r.top);
    }
    return tops.length >= 2 ? Math.round((len / tops.length) * 10) / 10 : null;
  };

  // Section container: main, or body descended through single-child wrappers.
  let container = document.querySelector('main') || document.body;
  for (let d = 0; d < 4; d++) {
    const kids = Array.from(container.children).filter((c) => c.getBoundingClientRect().height > 0);
    if (kids.length === 1 && !document.querySelector('main')) container = kids[0]; else break;
  }

  const sy = window.scrollY;
  const out = [];
  const nodes = [document.documentElement, ...document.querySelectorAll('body, body *')];
  for (const el of nodes) {
    if (out.length >= MAX) break;
    const tag = el.tagName.toLowerCase();
    if (SKIP.has(tag)) continue;
    if (el instanceof SVGElement && tag !== 'svg') continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || num(cs.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    const isRoot = el === document.documentElement || el === document.body;
    if (!isRoot && (r.width < 2 || r.height < 2)) continue; // includes 1px "sr-only" helpers
    if (!isRoot && cs.clip && cs.clip !== 'auto' && /rect\(0(px)?,? 0(px)?/.test(cs.clip)) continue;

    const heading = /^h[1-6]$/.test(tag) ? Number(tag[1]) : 0;
    const bg = cs.backgroundColor;
    const boxedLink = tag === 'a' && ((bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') || num(cs.borderTopWidth) > 0);
    const interactive = tag === 'button' || el.getAttribute('role') === 'button' ||
      (tag === 'input' && /^(button|submit|reset)$/.test(el.type)) || boxedLink;
    let text = ownText(el);
    if (interactive && !text) text = ws(el.innerText || '');
    const textLength = ownText(el).length;

    let margin = [num(cs.marginTop), num(cs.marginRight), num(cs.marginBottom), num(cs.marginLeft)];
    const parent = el.parentElement;
    if (parent && margin[1] > 0 && Math.abs(margin[1] - margin[3]) < 1) {
      const pcs = getComputedStyle(parent);
      const inner = parent.clientWidth - num(pcs.paddingLeft) - num(pcs.paddingRight);
      if (Math.abs((inner - r.width) / 2 - margin[1]) < 1.5) { margin[1] = 0; margin[3] = 0; }
    }
    // Vertical auto margins (centering inside flex/grid parents) are layout, not spacing decisions.
    if (parent && margin[0] > 0 && Math.abs(margin[0] - margin[2]) < 1) {
      const pcs = getComputedStyle(parent);
      if (/flex|grid/.test(pcs.display)) {
        const inner = parent.clientHeight - num(pcs.paddingTop) - num(pcs.paddingBottom);
        if (Math.abs((inner - r.height) / 2 - margin[0]) < 1.5) { margin[0] = 0; margin[2] = 0; }
      }
    }
    const isFlexGrid = /flex|grid/.test(cs.display);
    const gap = isFlexGrid ? [num(cs.rowGap), num(cs.columnGap)] : [0, 0];
    const bw = [num(cs.borderTopWidth), num(cs.borderRightWidth), num(cs.borderBottomWidth), num(cs.borderLeftWidth)];
    const sides = [cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor];
    const bIdx = bw.findIndex((w) => w > 0);

    // Background layers behind own text, top-down, until an opaque color (composited in Node).
    const bgChain = [];
    let bgImage = false;
    if (textLength > 0) {
      for (let cur = el; cur && cur.nodeType === 1 && bgChain.length < 16; cur = cur.parentElement) {
        const ccs = cur === el ? cs : getComputedStyle(cur);
        if (ccs.backgroundImage && ccs.backgroundImage !== 'none') { bgImage = true; break; }
        const c = ccs.backgroundColor;
        if (!c || c === 'transparent' || /^rgba\(.*,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c)) continue;
        bgChain.push(c);
        if (/^rgb\(/.test(c) || (/^(oklab|oklch|lab|lch|color)\(/.test(c) && !c.includes('/'))) break;
      }
    }

    let measure = null;
    let cjkText = ownText(el);
    if (/^(p|li|blockquote|dd|figcaption)$/.test(tag) && textLength > 0) {
      const full = ws(el.textContent || '');
      measure = measureOf(el, full.length);
      if (measure !== null) cjkText = full;
    }

    out.push({
      i: out.length,
      selector: selectorOf(el),
      tag,
      text: text.slice(0, 40),
      textLength,
      heading,
      interactive,
      section: !isRoot && el.parentElement === container && r.height > 200,
      rect: { x: Math.round(r.left), y: Math.round(r.top + sy), w: Math.round(r.width), h: Math.round(r.height) },
      color: cs.color,
      backgroundColor: bg,
      backgroundImage: cs.backgroundImage,
      fontFamily: cs.fontFamily,
      fontSize: num(cs.fontSize),
      fontWeight: num(cs.fontWeight) || 400,
      lineHeight: cs.lineHeight === 'normal' ? null : num(cs.lineHeight),
      letterSpacing: cs.letterSpacing === 'normal' ? null : num(cs.letterSpacing),
      textAlign: cs.textAlign === 'start' || cs.textAlign === '-webkit-auto' ? 'left' : cs.textAlign,
      margin,
      padding: [num(cs.paddingTop), num(cs.paddingRight), num(cs.paddingBottom), num(cs.paddingLeft)],
      gap,
      borderWidth: bw,
      borderColor: bIdx >= 0 ? sides[bIdx] : cs.borderTopColor,
      borderRadius: radiusPx(cs, r.width, r.height),
      boxShadow: cs.boxShadow,
      measure,
      cjkRatio: cjkRatio(cjkText),
      emojiCount: (ownText(el).match(EMOJI) || []).length,
      bgChain,
      bgImage,
    });
  }

  const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
  const bodyBg = getComputedStyle(document.body).backgroundColor;
  const transparent = (c) => c === 'transparent' || /rgba\(.*,\s*0\)$/.test(c);
  return {
    pageHeight: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
    pageBackground: !transparent(htmlBg) ? htmlBg : !transparent(bodyBg) ? bodyBg : 'rgb(255, 255, 255)',
    elements: out,
  };
})()`;
