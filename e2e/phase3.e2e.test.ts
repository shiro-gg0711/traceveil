// Phase 3: contrast check on a real page, Design Arena end-to-end, MCP server over stdio.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { runArena } from '../src/arena/index.js';
import { ArenaResult, LAYOUTS } from '../src/arena/schema.js';
import { decodePng, MAX_IMAGE_EDGE } from '../src/core/image.js';
import { runCritique } from '../src/critique/index.js';
import { runExtract } from '../src/extract/index.js';
import { callTool, handshake, type Rpc, rpcOver } from '../tests/mcp-client.js';

const baseUrl = inject('baseUrl');
let root: string;
let dnaPath: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'dna-p3-'));
  dnaPath = (await runExtract({ url: `${baseUrl}/pro.html`, name: 'pro', root })).dnaPath;
});

describe('a11y.contrast (real page)', () => {
  it('flags light body text, but not text over positioned media or background images', async () => {
    const r = await runCritique({ url: `${baseUrl}/contrast.html`, dnaPath, root });
    const c = r.report.violations.filter((v) => v.check === 'a11y.contrast');
    const bySel = new Map(c.map((v) => [v.selector, v]));
    expect(bySel.get('#faint')).toMatchObject({ severity: 'error' });
    expect(bySel.get('#faint')?.actual).toMatch(/^2\.85:1 \(#999999 on #ffffff, screenshot\)$/);
    expect(bySel.get('#chip')).toMatchObject({ severity: 'warn' });
    expect(bySel.has('#overlay')).toBe(false);
    expect(bySel.has('#onimage')).toBe(false);
    expect(c).toHaveLength(2);
  });
});

describe('Design Arena (real browser)', () => {
  it('renders three compositions, critiques PC and SP, and writes a valid result', async () => {
    const content = {
      brand: 'Ledger',
      headline: 'Bookkeeping that closes the month in one afternoon',
      lede: 'Ledger reconciles bank feeds, receipts and invoices against your chart of accounts, then shows only the entries that need a decision.',
      sections: [
        {
          heading: 'Match',
          body: 'Bank lines are matched to invoices by amount, date window and counterparty name, with every match explained in plain words.',
          items: ['Bank feeds', 'Receipts', 'Invoices'],
        },
        {
          heading: 'Review',
          body: 'Only unmatched or low-confidence entries reach your queue, sorted by the amount at stake this month and by due date.',
        },
      ],
      cta: { label: 'Start a free month' },
    };
    const r = await runArena({
      root,
      spec: {
        schemaVersion: 1,
        id: 'e2e',
        dnaId: 'pro',
        content,
        variants: LAYOUTS.map((l) => ({ id: l, layout: l })),
      },
    });
    expect(ArenaResult.parse(r).ranking).toHaveLength(3);
    for (const v of r.variants) {
      expect(v.pc.viewport.width).toBe(1440);
      expect(v.sp.viewport.width).toBe(390);
      for (const thumb of [v.pc.thumb, v.sp.thumb]) {
        const png = decodePng(await readFile(thumb ?? ''));
        expect(Math.max(png.width, png.height)).toBeLessThanOrEqual(MAX_IMAGE_EDGE);
      }
      expect(v.sp.counts.error, `${v.id} SP errors`).toBe(
        v.sp.violations.filter((x) => x.severity === 'error').length,
      );
      // Built-in compositions use only DNA tokens: no off-palette / off-scale / Anti-Slop errors.
      const errs = [...v.pc.violations, ...v.sp.violations].filter((x) => x.severity === 'error');
      expect(errs.filter((x) => /^(color\.off-palette|type\.off-scale|slop\.)/.test(x.check))).toEqual([]);
    }
    // Arena runs stay out of the main loop pointer.
    await expect(stat(join(root, 'runs', 'latest.json'))).resolves.toBeTruthy(); // written by the contrast test
    const latest = JSON.parse(await readFile(join(root, 'runs', 'latest.json'), 'utf8'));
    expect(latest.dir).not.toContain('arenas');
  });
});

describe('MCP server over stdio', () => {
  let rpc: Rpc;
  let stop: () => void;
  let studio: string;

  beforeAll(async () => {
    studio = await mkdtemp(join(tmpdir(), 'dna-mcp-studio-'));
    const child = spawn(
      join(process.cwd(), 'node_modules', '.bin', 'tsx'),
      [join(process.cwd(), 'src/mcp/main.ts')],
      {
        env: { ...process.env, DNA_STUDIO_DIR: studio },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    const { rpc: r, receive } = rpcOver((m) => child.stdin.write(`${JSON.stringify(m)}\n`));
    let buf = '';
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString('utf8');
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) receive(JSON.parse(line)); // any non-JSON stdout would throw here
      }
    });
    rpc = r;
    stop = () => child.kill();
    const init = await handshake(rpc);
    expect(init.serverInfo.name).toBe('design-dna-studio');
  });
  afterAll(() => stop());

  it('extract_dna → get_design_rules → run_critic', async () => {
    const ex = await callTool(rpc, 'extract_dna', { urls: [`${baseUrl}/pro.html`], names: ['pro'] });
    expect(ex.isError).toBe(false);
    const [res] = ex.json.results;
    expect(res).toMatchObject({ ok: true, dnaId: 'pro', summary: { bodySize: 16, h1Size: 64, baseUnit: 8 } });
    expect(res.files.dna.path).toBe('.dna/refs/pro/design-dna.json');
    expect(res.files.dna.absPath).toBe(join(studio, '.dna/refs/pro/design-dna.json'));

    const rules = await callTool(rpc, 'get_design_rules', { projectOrDnaId: 'pro' });
    expect(rules.json.tokensCss).toContain('--font-size-base: 16px;');
    expect(rules.json.designMd).toContain('Text contrast (WCAG AA)');

    const bad = await callTool(rpc, 'run_critic', { targetUrl: `${baseUrl}/slop.html`, dnaId: 'pro' });
    expect(bad.json).toMatchObject({ verdict: 'fail', exitCode: 1 });
    expect(bad.json.violations.map((v: { check: string }) => v.check)).toContain('slop.gradient-purple');
    expect(bad.json.critiquePrompt.length).toBeGreaterThan(100);
    for (const img of bad.json.images) await expect(stat(img.absPath)).resolves.toBeTruthy();
    const md = await readFile(bad.json.reportMd.absPath, 'utf8');
    expect(md.split('\n')[0]).toMatch(/^# FAIL/);

    const again = await callTool(rpc, 'run_critic', { targetUrl: `${baseUrl}/slop.html`, dnaId: 'pro' });
    expect(again.json.delta).toMatchObject({ previousRunId: bad.json.runId, fixed: 0, new: 0 });

    const good = await callTool(rpc, 'run_critic', { targetUrl: `${baseUrl}/pro.html`, dnaId: 'pro' });
    expect(good.json).toMatchObject({ verdict: 'pass', exitCode: 0 });
  });
});
