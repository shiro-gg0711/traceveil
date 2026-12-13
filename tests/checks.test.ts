import { describe, expect, it } from 'vitest';
import { buildTokens } from '../src/compile/tokens.js';
import { type CollectedPage, CritiqueReport } from '../src/core/schema.js';
import { runChecks, score } from '../src/critique/checks.js';
import { analyzePage, buildDna } from '../src/extract/analyze/index.js';
import { el, page, referencePage, text } from './helpers.js';

const dna = buildDna(referencePage(), { capturedAt: '2026-12-12T00:00:00.000Z', screenshotTiles: [] });
const tokens = buildTokens(dna);
const critique = (p: CollectedPage) => runChecks({ page: p, measured: analyzePage(p), dna, tokens });
const checksOf = (p: CollectedPage) => [...new Set(critique(p).map((v) => v.check))].sort();

/** Reference page with a mutation applied to a copy. */
function mutate(fn: (p: CollectedPage) => void): CollectedPage {
  const p = structuredClone(referencePage());
  fn(p);
  return p;
}

const LONG = 'Every transaction is matched against the rules you already use in your books today.';

describe('checks', () => {
  it('the reference page passes its own DNA', () => {
    expect(critique(referencePage())).toEqual([]);
  });

  it('color.off-palette flags an unknown text color with a token fix', () => {
    const vs = critique(mutate((p) => p.elements.push(text('Off palette', { color: 'rgb(17, 24, 39)' }))));
    const v = vs.find((x) => x.check === 'color.off-palette');
    expect(v?.severity).toBe('error');
    expect(v?.fix).toBe('color: #111827 → var(--color-text-primary) (#1a1a1a)');
  });

  it('color.off-palette accepts allowedColors but still flags other colors', () => {
    const withAllowed = {
      ...dna,
      color: {
        ...dna.color,
        allowedColors: [{ hex: '#111827', role: 'text-muted' as const, areaRatio: 0, usageCount: 1 }],
      },
    };
    const p = mutate((x) =>
      x.elements.push(
        text('Badge', { color: 'rgb(17, 24, 39)' }),
        text('Other', { color: 'rgb(0, 128, 255)' }),
      ),
    );
    const vs = runChecks({
      page: p,
      measured: analyzePage(p),
      dna: withAllowed,
      tokens: buildTokens(withAllowed),
    });
    const off = vs.filter((v) => v.check === 'color.off-palette').map((v) => v.actual);
    expect(off).toEqual(['#0080ff']);
  });

  it('color.accent-area and color.accent-hues', () => {
    const p = mutate((x) => {
      x.pixels.push(
        { hex: '#7c3aec', count: 3000 },
        { hex: '#14a44c', count: 1500 },
        { hex: '#e4c41c', count: 900 },
      );
      x.elements.push(
        el({ backgroundColor: 'rgb(124, 58, 237)' }),
        el({ backgroundColor: 'rgb(20, 164, 76)' }),
        el({ backgroundColor: 'rgb(228, 196, 28)' }),
      );
    });
    expect(checksOf(p)).toEqual(expect.arrayContaining(['color.accent-area', 'color.accent-hues']));
  });

  it('type.off-scale, type.jump-ratio, type.family-count', () => {
    const p = mutate((x) => {
      const h1 = x.elements.find((e) => e.heading === 1);
      if (h1) h1.fontSize = 24;
      x.elements.push(text('fifteen', { fontSize: 15, fontFamily: 'Inter, sans-serif' }));
    });
    const vs = critique(p);
    expect(vs.find((v) => v.check === 'type.off-scale' && v.actual === '15px')?.fix).toBe(
      'font-size: 15px → var(--font-size-sm) (14px)',
    );
    expect(checksOf(p)).toEqual(
      expect.arrayContaining(['type.jump-ratio', 'type.family-count', 'slop.flat-hierarchy']),
    );
  });

  it('space.off-grid (warn) and space.on-grid-ratio (error)', () => {
    const p = mutate((x) => {
      for (let i = 0; i < 12; i++) x.elements.push(el({ padding: [20, 20, 20, 20] }));
    });
    const vs = critique(p);
    expect(vs.find((v) => v.check === 'space.off-grid')?.severity).toBe('warn');
    expect(vs.find((v) => v.check === 'space.on-grid-ratio')?.severity).toBe('error');
  });

  it('shape.radius-set, shape.shadow-variants, slop.radius-uniform, slop.shadow-soup', () => {
    const p = mutate((x) => {
      for (const e of x.elements) if (e.borderRadius > 0) e.borderRadius = 16;
      for (const [i, s] of [
        '0 1px 2px #000',
        '0 2px 4px #000',
        '0 4px 8px #000',
        '0 8px 16px #000',
      ].entries()) {
        x.elements.push(
          el({ backgroundColor: 'rgb(255, 255, 255)', borderRadius: 16, boxShadow: s, i: 100 + i }),
        );
      }
    });
    expect(checksOf(p)).toEqual(
      expect.arrayContaining([
        'shape.radius-set',
        'shape.shadow-variants',
        'slop.radius-uniform',
        'slop.shadow-soup',
      ]),
    );
  });

  it('layout.measure and slop.center-everything', () => {
    const p = mutate((x) => {
      for (const e of x.elements) {
        if (e.measure !== null) e.measure = 120;
        if (e.textLength > 0) e.textAlign = 'center';
      }
      x.elements.push(text(LONG, { measure: 130, textAlign: 'center' }));
    });
    expect(checksOf(p)).toEqual(expect.arrayContaining(['layout.measure', 'slop.center-everything']));
  });

  it('slop.gradient-purple, slop.emoji-icons, slop.default-font', () => {
    const p = mutate((x) => {
      x.elements.push(
        el({
          backgroundImage: 'linear-gradient(135deg, rgb(124, 58, 237) 0%, rgb(99, 102, 241) 100%)',
          rect: { x: 0, y: 0, w: 1440, h: 600 },
        }),
        text('Launch 🚀', { tag: 'button', interactive: true }),
      );
      for (const e of x.elements) if (e.textLength > 0) e.fontFamily = 'Inter, sans-serif';
    });
    expect(checksOf(p)).toEqual(
      expect.arrayContaining(['slop.gradient-purple', 'slop.emoji-icons', 'slop.default-font']),
    );
  });

  it('is deterministic: stable ids and order (severity, then document order)', () => {
    const p = mutate((x) => {
      x.elements.push(
        text('a', { fontSize: 15 }),
        el({ padding: [20, 0, 0, 0] }),
        text('b', { color: 'rgb(255, 0, 0)' }),
      );
    });
    const a = critique(p);
    const b = critique(structuredClone(p));
    expect(a).toEqual(b);
    const rank = (s: string) => (s === 'error' ? 0 : 1);
    for (let i = 1; i < a.length; i++) {
      const [prev, cur] = [a[i - 1], a[i]];
      if (!prev || !cur) continue;
      expect(rank(prev.severity) * 1e6 + prev.order).toBeLessThanOrEqual(
        rank(cur.severity) * 1e6 + cur.order,
      );
    }
    expect(new Set(a.map((v) => v.id)).size).toBe(a.length);
  });

  it('score = 100 − 5·errors − 1·warns, floored at 0', () => {
    const base = critique(
      mutate((x) => x.elements.push(text('a', { fontSize: 15 }), el({ padding: [20, 0, 0, 0] }))),
    );
    const e = base.filter((v) => v.severity === 'error').length;
    expect(score(base)).toBe(100 - 5 * e - (base.length - e));
    expect(score(Array.from({ length: 30 }, () => base[0]).filter((v) => v !== undefined))).toBe(0);
  });

  it('report.json schema rejects malformed reports', () => {
    expect(CritiqueReport.safeParse({ verdict: 'maybe' }).success).toBe(false);
  });
});

describe('page without h1', () => {
  it('falls back to the largest size for h1', () => {
    const m = analyzePage(page([text('x'.repeat(50)), text('Title', { fontSize: 40, heading: 2 })]));
    expect(m.typography.h1Size).toBe(40);
  });
});
