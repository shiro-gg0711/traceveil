import { readFileSync } from 'node:fs';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { redact } from './redact.mjs';

/** Shared with the Python training and evaluation scripts. */
export const spec = JSON.parse(readFileSync(new URL('agent.json', import.meta.url), 'utf8'));
const fileLimit = 256 * 1024, listLimit = 200;

const inside = (root, target) => {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};
/** Resolves a model-supplied path; symlinks are followed before the check. */
async function confine(root, path = '.') {
  if (typeof path !== 'string' || path.includes('\0')) throw new Error('Invalid path.');
  const base = await realpath(root);
  const target = resolve(base, path);
  if (!inside(base, target) || !inside(base, await realpath(target))) throw new Error('Path is outside the working directory.');
  return target;
}

const handlers = {
  async list_files({ path }, root) {
    const entries = await readdir(await confine(root, path), { withFileTypes: true });
    const names = entries.map(entry => entry.name + (entry.isDirectory() ? '/' : '')).sort();
    return names.slice(0, listLimit).join('\n') + (names.length > listLimit ? `\n… ${names.length - listLimit} more` : '');
  },
  async read_file({ path }, root) {
    const target = await confine(root, path ?? null);
    if ((await stat(target)).size > fileLimit) throw new Error('File exceeds 256 KiB.');
    try { return new TextDecoder('utf-8', { fatal: true }).decode(await readFile(target)); }
    catch { throw new Error('File is not UTF-8 text.'); }
  },
  async redact_text({ text }) {
    if (typeof text !== 'string') throw new Error('text must be a string.');
    return redact(text).text;
  },
};

/** Runs one tool call and always returns text for the model; errors never echo paths. */
export async function runTool(name, args, root) {
  if (!Object.hasOwn(handlers, name)) return `Error: unknown tool ${JSON.stringify(String(name))}.`;
  try {
    const parsed = typeof args === 'string' ? JSON.parse(args || '{}') : args ?? {};
    if (typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Arguments must be a JSON object.');
    return await handlers[name](parsed, root);
  } catch (error) {
    const message = error.code === 'ENOENT' ? 'Not found.' : error.code === 'ENOTDIR' ? 'Not a directory.'
      : error.code === 'EISDIR' ? 'Is a directory.' : error instanceof SyntaxError ? 'Arguments are not valid JSON.'
      : error.code ? 'Could not access the path.' : error.message;
    return `Error: ${message}`;
  }
}
