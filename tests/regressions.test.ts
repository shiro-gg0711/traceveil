// Regression tests for the weaknesses found in the digitalgrid.com field test (2026-12-13).
import { describe, expect, it } from 'vitest';
import { buildTokens } from '../src/compile/tokens.js';
import type { CollectedPage } from '../src/core/schema.js';
import { cjkRatio, emojiCount } from '../src/core/text.js';
import { runChecks } from '../src/critique/checks.js';
import { measureBounds } from '../src/critique/thresholds.js';
import { analyzeColor } from '../src/extract/analyze/color.js';
import { analyzePage, buildDna } from '../src/extract/analyze/index.js';
import { measureScriptOf } from '../src/extract/analyze/layout.js';
import { analyzeSlop, isPurpleGradient, paletteLabs } from '../src/extract/analyze/slop.js';
import { el, page, referencePage, text } from './helpers.js';

const meta = { capturedAt: '2026-12-13T00:00:00.000Z', screenshotTiles: [] };
const JA =
  'エネルギーの自給率や安定供給などの課題を抱える日本。再生可能エネルギーをより役立てることで自給率を向上させます。';

function critique(target: CollectedPage, reference: CollectedPage = referencePage()) {
  const dna = buildDna(reference, meta);
  const measured = analyzePage(target, { allowColors: dna.color.palette.map((p) => p.hex) });
  return runChecks({ page: target, measured, dna, tokens: buildTokens(dna) });
}

/** A Japanese page whose paragraphs wrap at `measure` full-width characters per line. */
const jaPage = (measure: number) =>
  page([
    text('再エネの価値を、伝わるかたちに。', { tag: 'h1', heading: 1, fontSize: 50, lineHeight: 65 }),
    text(JA, { measure }),
    text(JA, { measure }),
    text(JA, { measure }),
  ]);

describe('1. CJK text measure', () => {
  it('detects the script from the measured text', () => {
    expect(cjkRatio(JA)).toBeGreaterThan(0.9);
    expect(measureScriptOf(jaPage(28))).toBe('cjk');
    expect(measureScriptOf(referencePage())).toBe('latin');
  });

  it('bounds always satisfy min <= max (the old band was 45–34.1)', () => {
    for (const script of ['latin', 'cjk'] as const) {
      for (const dnaScript of ['latin', 'cjk'] as const) {
        for (let m = 0; m <= 150; m += 0.7) {
          const b = measureBounds({ measureChars: m, measureScript: dnaScript }, script);
          expect(b.min).toBeLessThanOrEqual(b.max);
        }
      }
    }
    expect(measureBounds({ measureChars: 28.4, measureScript: 'cjk' }, 'cjk')).toEqual({
      min: 20,
      max: 34.1,
    });
    expect(measureBounds({ measureChars: 0, measureScript: 'latin' }, 'cjk')).toEqual({ min: 20, max: 45 });
  });

  it('a Japanese page at the reference measure passes; a too-wide one still fails', () => {
    const ref = jaPage(28.4);
    const ok = critique(jaPage(24.7), ref).filter((v) => v.check === 'layout.measure');
    expect(ok).toEqual([]);
    const wide = critique(jaPage(60), ref).find((v) => v.check === 'layout.measure');
    expect(wide?.expected).toBe('20–34.1 full-width chars');
  });

  it('--measure uses em for CJK references and ch for Latin ones', () => {
    const cjk = buildTokens(buildDna(jaPage(28.4), meta)).find((t) => t.name === '--measure');
    expect(cjk?.value).toBe('28em');
    const latin = buildTokens(buildDna(referencePage(), meta)).find((t) => t.name === '--measure');
    expect(latin?.value).toBe('62ch');
  });
});

describe('2. purple gradient false positives', () => {
  const grad = (css: string) => el({ backgroundImage: css, rect: { x: 0, y: 0, w: 1440, h: 400 } });

  it('pure and royal blues are not purple; indigo/violet/purple are', () => {
    expect(isPurpleGradient(grad('linear-gradient(120deg, rgb(58, 101, 237), rgb(0, 156, 234))'))).toBe(
      false,
    );
    expect(isPurpleGradient(grad('linear-gradient(rgb(0, 0, 255), rgb(37, 99, 235))'))).toBe(false);
    expect(isPurpleGradient(grad('linear-gradient(rgb(99, 102, 241), rgb(168, 85, 247))'))).toBe(true);
    expect(isPurpleGradient(grad('linear-gradient(rgb(139, 92, 246), white)'))).toBe(true);
  });

  it("the reference palette's own colors are exempt", () => {
    const violet = grad('linear-gradient(rgb(139, 92, 246), rgb(255, 255, 255))');
    expect(isPurpleGradient(violet, paletteLabs(['#8b5cf6']))).toBe(false);
    const p = page([violet]);
    expect(analyzeSlop(p, 'x', paletteLabs(['#8b5cf6'])).purpleGradientAreaRatio).toBe(0);
    expect(analyzeSlop(p, 'x').purpleGradientAreaRatio).toBeGreaterThan(0.05);
  });
});

describe('3. text-primary vs text-muted', () => {
  it('body ink is text-primary even when it is also a large dark surface; gray is text-muted', () => {
    const p = page(
      [
        el({
          tag: 'html',
          selector: 'html',
          backgroundColor: 'rgb(255, 255, 255)',
          rect: { x: 0, y: 0, w: 1440, h: 4000 },
        }),
        // #2b2b2b: paragraphs + big dark header/buttons (the case digitalgrid.com mislabeled "surface")
        text(JA, { color: 'rgb(43, 43, 43)' }),
        text(JA, { color: 'rgb(43, 43, 43)' }),
        el({ backgroundColor: 'rgb(43, 43, 43)', rect: { x: 0, y: 0, w: 1440, h: 600 } }),
        el({ backgroundColor: 'rgb(43, 43, 43)', rect: { x: 0, y: 800, w: 1440, h: 400 } }),
        // #838383: captions and dates
        text('2026.12.11', { tag: 'span', color: 'rgb(131, 131, 131)', fontSize: 12 }),
        text('プレスリリース', { tag: 'span', color: 'rgb(131, 131, 131)', fontSize: 12 }),
      ],
      { pageBackground: 'rgb(255, 255, 255)', pageHeight: 4000 },
    );
    const roles = Object.fromEntries(analyzeColor(p).palette.map((c) => [c.hex, c.role]));
    expect(roles['#2b2b2b']).toBe('text-primary');
    expect(roles['#838383']).toBe('text-muted');
    const names = buildTokens(buildDna(p, meta)).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['--color-text-primary', '--color-text-muted']));
  });

  it('a low-contrast color used for more body text still loses text-primary to the high-contrast one', () => {
    const p = page([
      text(JA, { color: 'rgb(150, 150, 150)' }),
      text(JA, { color: 'rgb(150, 150, 150)' }),
      text(JA, { color: 'rgb(20, 20, 20)' }),
    ]);
    const roles = Object.fromEntries(analyzeColor(p).palette.map((c) => [c.hex, c.role]));
    expect(roles['#141414']).toBe('text-primary');
    expect(roles['#969696']).toBe('text-muted');
  });
});

describe('4. emoji anywhere in visible text', () => {
  it('counts emoji glyphs but not text-presentation symbols', () => {
    expect(emojiCount('⚡🌱🔋')).toBe(3);
    expect(emojiCount('❤️ love')).toBe(1);
    expect(emojiCount('© 2026 Hikari Works™ →')).toBe(0);
  });

  it('flags an emoji icon inside a card div (not a heading or button)', () => {
    const p = referencePage();
    p.elements.push(text('⚡', { tag: 'div', fontSize: 48 }));
    const v = critique(p).find((x) => x.check === 'slop.emoji-icons');
    expect(v?.severity).toBe('error');
    expect(v?.snippet).toBe('⚡');
  });

  it('a footer © does not trip the rule', () => {
    const p = referencePage();
    p.elements.push(text('© 2026 Hikari Works', { tag: 'span', fontSize: 14 }));
    expect(critique(p).some((x) => x.check === 'slop.emoji-icons')).toBe(false);
  });
});

describe('5. accent minimum area', () => {
  const withAccent = (extra: Parameters<typeof el>[0][], pixels: { hex: string; count: number }[]) =>
    page([...referencePage().elements, ...extra.map((e) => el(e))], {
      pixels: [...referencePage().pixels, ...pixels],
    });

  it('drops a one-off chromatic speck from the palette and the hue count', () => {
    const p = withAccent(
      [{ backgroundColor: 'rgb(22, 163, 74)', rect: { x: 0, y: 0, w: 8, h: 8 } }],
      [{ hex: '#16a34a', count: 1 }],
    );
    const c = analyzeColor(p);
    expect(c.palette.map((x) => x.hex)).not.toContain('#16a34a');
    expect(c.allowedColors.map((x) => x.hex)).toContain('#16a34a'); // still accepted, never tokenized
    expect(c.accentHueCount).toBe(1);
  });

  it('keeps a small accent that UI controls use repeatedly', () => {
    const btn = {
      tag: 'a',
      interactive: true,
      backgroundColor: 'rgb(22, 163, 74)',
      rect: { x: 0, y: 0, w: 8, h: 8 },
    };
    const c = analyzeColor(withAccent([btn, btn], [{ hex: '#16a34a', count: 1 }]));
    expect(c.palette.find((x) => x.hex === '#16a34a')?.role).toBe('accent');
  });

  it('drops syntax-highlight colors even when used many times; keeps accent link text', () => {
    const span = { tag: 'span', text: 'const', textLength: 5, color: 'rgb(207, 34, 46)' };
    const link = { tag: 'a', text: 'Docs', textLength: 4, color: 'rgb(22, 163, 74)' };
    const c = analyzeColor(
      withAccent(
        [span, span, span, span, span, link, link],
        [
          { hex: '#cf222e', count: 1 },
          { hex: '#16a34a', count: 1 },
        ],
      ),
    );
    const hexes = c.palette.map((x) => x.hex);
    expect(hexes).not.toContain('#cf222e');
    expect(hexes).toContain('#16a34a');
  });

  it('keeps an accent above the area floor', () => {
    const c = analyzeColor(
      withAccent(
        [{ backgroundColor: 'rgb(22, 163, 74)', rect: { x: 0, y: 0, w: 400, h: 400 } }],
        [{ hex: '#16a34a', count: 200 }],
      ),
    );
    expect(c.palette.find((x) => x.hex === '#16a34a')?.role).toBe('accent');
  });
});
