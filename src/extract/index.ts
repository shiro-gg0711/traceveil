import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_ROOT, isSafeName, writeJson, writeOut } from '../core/fs.js';
import { encodePng, fitWidth, tiles } from '../core/image.js';
import { DesignDna, type Viewport } from '../core/schema.js';
import { buildDna } from './analyze/index.js';
import { capture } from './browser.js';

export interface ExtractOptions {
  url: string;
  name: string;
  viewport?: Viewport;
  root?: string;
}

export interface ExtractResult {
  dna: DesignDna;
  dnaPath: string;
  ms: number;
}

export async function runExtract(opts: ExtractOptions): Promise<ExtractResult> {
  const t0 = Date.now();
  if (!isSafeName(opts.name)) throw new Error(`invalid ref name "${opts.name}" (use letters, digits, . _ -)`);
  const url = new URL(opts.url); // throws on invalid input
  if (!/^https?:$/.test(url.protocol)) throw new Error('only http(s) URLs are supported');
  const viewport = opts.viewport ?? { width: 1440, height: 900 };
  const dir = join(opts.root ?? DEFAULT_ROOT, 'refs', opts.name);

  const { page, screenshot } = await capture(url.href, viewport);
  await rm(join(dir, 'shots'), { recursive: true, force: true });
  const tileNames: string[] = [];
  for (const [i, tile] of tiles(fitWidth(screenshot)).entries()) {
    const name = `shots/ref-${String(i + 1).padStart(2, '0')}.png`;
    await writeOut(join(dir, name), encodePng(tile));
    tileNames.push(name);
  }
  const dna = buildDna(page, { capturedAt: new Date().toISOString(), screenshotTiles: tileNames });
  const dnaPath = join(dir, 'design-dna.json');
  await writeJson(dnaPath, DesignDna, dna);
  return { dna, dnaPath, ms: Date.now() - t0 };
}
