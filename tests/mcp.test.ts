import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DesignDna, SCHEMA_VERSION } from '../src/core/schema.js';
import type { CritiqueOptions, CritiqueResult } from '../src/critique/index.js';
import type { ExtractOptions } from '../src/extract/index.js';
import { createMcpServer } from '../src/mcp/server.js';
import { CRITIC_VIOLATION_LIMIT, defaultDnaId, type ToolEnv } from '../src/mcp/tools.js';
import { callTool, handshake, type Rpc, rpcOver } from './mcp-client.js';

const fixtureRaw = await readFile(join(import.meta.dirname, 'fixtures', 'pro.design-dna.json'), 'utf8');
const fixture = DesignDna.parse(JSON.parse(fixtureRaw));
let root: string;

async function connect(env: ToolEnv): Promise<{ rpc: Rpc; close: () => Promise<void> }> {
  const server = createMcpServer(env);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const { rpc, receive } = rpcOver((m) => void clientSide.send(m as never));
  clientSide.onmessage = receive;
  await server.connect(serverSide);
  await clientSide.start();
  await handshake(rpc);
  return { rpc, close: () => server.close() };
}

/** Fake extract: writes the fixture DNA where runExtract would. */
const fakeExtract = async (o: ExtractOptions) => {
  if (o.url.includes('broken')) throw new Error('net::ERR_NAME_NOT_RESOLVED');
  const dnaPath = join(o.root ?? '.dna', 'refs', o.name, 'design-dna.json');
  await mkdir(join(o.root ?? '.dna', 'refs', o.name), { recursive: true });
  await writeFile(dnaPath, fixtureRaw);
  return { dna: fixture, dnaPath, ms: 1 };
};

/** Fake critique: a failing run with many violations and a prompt file. */
const fakeCritique = async (o: CritiqueOptions): Promise<CritiqueResult> => {
  const dir = join(root, 'runs', '20261213-000000');
  await mkdir(join(dir, 'shots'), { recursive: true });
  await writeFile(join(dir, 'critique-prompt.md'), '# Visual critique\n');
  const violations = Array.from({ length: 30 }, (_, i) => ({
    id: `v${i}`,
    check: 'type.off-scale',
    severity: 'error' as const,
    selector: `p:nth-of-type(${i + 1})`,
    snippet: '',
    property: 'font-size',
    actual: '15px',
    expected: '16px',
    token: '--font-size-base',
    fix: 'font-size: 15px → var(--font-size-base) (16px)',
    order: i,
    rect: null,
    crop: i === 0 ? join(dir, 'shots', 'v-v0.png') : null,
  }));
  const { schemaVersion: _s, source: _src, antiSlop: _a, notes: _n, ...measured } = fixture;
  return {
    exitCode: 1,
    dir,
    reportMdPath: join(dir, 'report.md'),
    report: {
      schemaVersion: SCHEMA_VERSION,
      runId: '20261213-000000',
      createdAt: '2026-12-13T00:00:00.000Z',
      targetUrl: o.url,
      dnaPath: o.dnaPath,
      dnaHash: 'x',
      verdict: 'fail',
      score: 0,
      counts: { error: 30, warn: 0 },
      delta: { previousRunId: null, fixed: 0, new: 30, remaining: 30 },
      measured,
      violations,
      images: [{ kind: 'side-by-side', path: join(dir, 'shots', 'side-by-side-01.png') }],
    },
  };
};

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'dna-mcp-'));
});

describe('mcp tools', () => {
  let rpc: Rpc;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ rpc, close } = await connect({ root, extract: fakeExtract, critique: fakeCritique }));
  });
  afterAll(() => close());

  it('derives DNA ids from URLs', () => {
    expect(defaultDnaId('https://www.digitalgrid.com/')).toBe('digitalgrid.com');
    expect(defaultDnaId('https://nodejs.org/en/about')).toBe('nodejs.org-en');
  });

  it('lists the three tools with JSON input schemas', async () => {
    const { tools } = await rpc.request('tools/list');
    expect(tools.map((t: { name: string }) => t.name).sort()).toEqual([
      'extract_dna',
      'get_design_rules',
      'run_critic',
    ]);
    const extract = tools.find((t: { name: string }) => t.name === 'extract_dna');
    expect(extract.inputSchema.required).toEqual(['urls']);
  });

  it('extract_dna writes dna + tokens.css + design.md per URL and isolates failures', async () => {
    const r = await callTool(rpc, 'extract_dna', {
      urls: ['https://example.com/', 'https://example.com/b', 'https://broken.test/'],
    });
    expect(r.isError).toBe(false);
    const [a, b, c] = r.json.results;
    expect(a.dnaId).toBe('example.com');
    expect(b.dnaId).toBe('example.com-b');
    expect(c).toMatchObject({ ok: false, error: 'net::ERR_NAME_NOT_RESOLVED' });
    expect(a.summary).toMatchObject({
      bodySize: fixture.typography.bodySize,
      jumpRatio: fixture.typography.jumpRatio,
    });
    for (const f of Object.values(a.files) as { path: string; absPath: string }[]) {
      expect(isAbsolute(f.absPath)).toBe(true);
      expect(f.path.startsWith('/')).toBe(false);
      await expect(readFile(f.absPath, 'utf8')).resolves.not.toHaveLength(0);
    }
    expect(r.structured).toEqual(r.json);
  });

  it('get_design_rules returns tokens.css and design.md for a DNA id or an Arena id', async () => {
    const byDna = await callTool(rpc, 'get_design_rules', { projectOrDnaId: 'example.com' });
    expect(byDna.json.tokensCss).toContain(':root {');
    expect(byDna.json.designMd).toContain('## Never (Anti-Slop)');
    expect(byDna.json.designMd).toContain('## Critique loop');
    await mkdir(join(root, 'arenas', 'landing'), { recursive: true });
    await writeFile(join(root, 'arenas', 'landing', 'arena.json'), JSON.stringify({ dnaId: 'example.com' }));
    const byArena = await callTool(rpc, 'get_design_rules', { projectOrDnaId: 'landing' });
    expect(byArena.json.dnaId).toBe('example.com');
    expect(byArena.json.tokensCss).toBe(byDna.json.tokensCss);
  });

  it('unknown ids and invalid input are tool errors, not crashes', async () => {
    const r = await callTool(rpc, 'get_design_rules', { projectOrDnaId: 'nope' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('unknown DNA');
    const bad = await callTool(rpc, 'run_critic', { targetUrl: 'not a url', dnaId: 'example.com' });
    expect(bad.isError).toBe(true);
  });

  it('run_critic returns verdict, delta, bounded violations, image paths and the prompt', async () => {
    const r = await callTool(rpc, 'run_critic', {
      targetUrl: 'http://localhost:5173/',
      dnaId: 'example.com',
    });
    expect(r.isError).toBe(false);
    expect(r.json).toMatchObject({ verdict: 'fail', exitCode: 1, score: 0, violationsTotal: 30 });
    expect(r.json.delta.remaining).toBe(30);
    expect(r.json.violations).toHaveLength(CRITIC_VIOLATION_LIMIT);
    expect(r.json.violations[0].fix).toContain('var(--font-size-base)');
    expect(isAbsolute(r.json.violations[0].crop.absPath)).toBe(true);
    expect(r.json.images[0]).toMatchObject({ kind: 'side-by-side' });
    expect(r.json.critiquePrompt).toBe('# Visual critique\n');
    expect(r.json.next).toContain('run_critic again');
  });
});
