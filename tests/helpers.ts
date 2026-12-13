import type { CollectedElement, CollectedPage } from '../src/core/schema.js';
import { cjkRatio, emojiCount } from '../src/core/text.js';

let counter = 0;

export function el(p: Partial<CollectedElement> = {}): CollectedElement {
  const i = p.i ?? ++counter;
  return {
    i,
    selector: `body > div:nth-of-type(${i})`,
    tag: 'div',
    text: '',
    textLength: 0,
    heading: 0,
    interactive: false,
    section: false,
    rect: { x: 0, y: i * 10, w: 600, h: 40 },
    color: 'rgb(26, 26, 26)',
    backgroundColor: 'rgba(0, 0, 0, 0)',
    backgroundImage: 'none',
    fontFamily: '"Source Serif Pro", Georgia, serif',
    fontSize: 16,
    fontWeight: 400,
    lineHeight: 24,
    letterSpacing: null,
    textAlign: 'left',
    margin: [0, 0, 0, 0],
    padding: [0, 0, 0, 0],
    gap: [0, 0],
    borderWidth: [0, 0, 0, 0],
    borderColor: 'rgb(0, 0, 0)',
    borderRadius: 0,
    boxShadow: 'none',
    measure: null,
    cjkRatio: 0,
    emojiCount: 0,
    bgChain: [],
    bgImage: false,
    ...p,
  };
}

export const text = (t: string, p: Partial<CollectedElement> = {}) =>
  el({
    tag: 'p',
    text: t.slice(0, 40),
    textLength: t.length,
    cjkRatio: cjkRatio(t),
    emojiCount: emojiCount(t),
    // Own opaque background is the backdrop; otherwise the white canvas (override via bgChain).
    bgChain: p.backgroundColor && !p.backgroundColor.endsWith(', 0)') ? [p.backgroundColor] : [],
    ...p,
  });

export function page(elements: CollectedElement[], p: Partial<CollectedPage> = {}): CollectedPage {
  return {
    url: 'https://fixture.test/',
    viewport: { width: 1440, height: 900 },
    pageHeight: 2000,
    pageBackground: 'rgb(251, 250, 247)',
    elements: elements.map((e, i) => ({ ...e, i })),
    pixels: [
      { hex: '#fcfcf4', count: 9000 },
      { hex: '#1c1c1c', count: 600 },
      { hex: '#c4440c', count: 40 },
    ],
    ...p,
  };
}

const LONG = 'Every transaction is matched against the rules you already use in your books today.';

/** A "professional" reference page: 16px body, 64px h1, 8px grid, 0/4px radii, one accent. */
export function referencePage(): CollectedPage {
  return page([
    el({
      tag: 'html',
      selector: 'html',
      backgroundColor: 'rgb(251, 250, 247)',
      rect: { x: 0, y: 0, w: 1440, h: 2000 },
    }),
    text('Bookkeeping that closes the month', {
      tag: 'h1',
      heading: 1,
      fontSize: 64,
      lineHeight: 72,
      letterSpacing: -1.28,
      margin: [0, 0, 24, 0],
    }),
    text('How the close works', {
      tag: 'h2',
      heading: 2,
      fontSize: 40,
      lineHeight: 48,
      margin: [0, 0, 24, 0],
    }),
    text(LONG, { margin: [0, 0, 16, 0], measure: 62 }),
    text('Small print under the paragraph.', {
      margin: [0, 0, 16, 0],
      color: 'rgb(74, 74, 72)',
      fontSize: 14,
    }),
    el({ tag: 'section', section: true, padding: [96, 0, 96, 0], rect: { x: 0, y: 100, w: 1104, h: 600 } }),
    el({
      padding: [24, 24, 24, 24],
      borderWidth: [1, 1, 1, 1],
      borderColor: 'rgb(217, 214, 207)',
      borderRadius: 4,
      backgroundColor: 'rgb(255, 255, 255)',
    }),
    el({
      padding: [24, 24, 24, 24],
      borderWidth: [1, 1, 1, 1],
      borderColor: 'rgb(217, 214, 207)',
      borderRadius: 4,
      backgroundColor: 'rgb(255, 255, 255)',
    }),
    el({ tag: 'div', gap: [32, 32], borderWidth: [0, 0, 1, 0], borderColor: 'rgb(217, 214, 207)' }),
    text('Start a free month', {
      tag: 'a',
      interactive: true,
      backgroundColor: 'rgb(194, 65, 12)',
      color: 'rgb(255, 255, 255)',
      padding: [16, 24, 16, 24],
      borderRadius: 4,
      rect: { x: 0, y: 300, w: 180, h: 56 },
    }),
  ]);
}
