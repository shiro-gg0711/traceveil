import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compileRulesMd } from '../src/compile/rules-md.js';
import { buildTokens } from '../src/compile/tokens.js';
import { compileTokensCss } from '../src/compile/tokens-css.js';
import { DesignDna } from '../src/core/schema.js';

const dna = DesignDna.parse(JSON.parse(readFileSync('tests/fixtures/pro.design-dna.json', 'utf8')));
const meta = { dnaPath: 'tests/fixtures/pro.design-dna.json', dnaHash: 'a'.repeat(64) };

describe('compile', () => {
  it('tokens.css matches snapshot', () => {
    expect(compileTokensCss(dna, meta)).toMatchSnapshot();
  });

  it('design.md matches snapshot and stays under 120 lines', () => {
    const md = compileRulesMd(dna, { ...meta, tokensPath: 'tokens.css' });
    expect(md).toMatchSnapshot();
    expect(md.split('\n').length).toBeLessThan(120);
    expect(md).not.toMatch(/\b(modern|clean|sleek|beautiful)\b/i);
  });

  it('token names are unique and values non-empty', () => {
    const tokens = buildTokens(dna);
    expect(new Set(tokens.map((t) => t.name)).size).toBe(tokens.length);
    for (const t of tokens) expect(t.value.trim()).not.toBe('');
    expect(tokens.find((t) => t.name === '--font-size-base')?.value).toBe('16px');
  });
});
