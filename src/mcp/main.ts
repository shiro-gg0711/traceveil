// stdio entry: `npm run mcp` or `node dist/server/mcp/main.js`. stdout carries the protocol only.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { createMcpServer } from './server.js';

console.log = console.error; // any stray log must not corrupt the JSON-RPC stream

/** Nearest ancestor of this file holding this package's package.json (works from src/ and dist/). */
function packageRoot(): string | null {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const pkg = join(dir, 'package.json');
    if (existsSync(pkg) && JSON.parse(readFileSync(pkg, 'utf8')).name === 'design-dna-studio') return dir;
    dir = dirname(dir);
  }
  return null;
}

const pkgRoot = packageRoot();
const version = pkgRoot
  ? (JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8')) as { version?: string }).version
  : undefined;
// Studio working directory: data lives in <dir>/.dna and report paths are relative to it.
const dir = process.env.DNA_STUDIO_DIR ?? pkgRoot ?? process.cwd();
process.chdir(dir);
const server = createMcpServer({}, version);
await server.connect(new StdioServerTransport());
console.error(`design-dna-studio MCP ready (stdio, dir ${dir})`);
