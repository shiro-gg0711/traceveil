import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTool, spec } from '../agent/tools.mjs';

function workspace(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'traceveil-agent-'));
  return async () => { try { await fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); } };
}

test('every declared tool has an implementation', async () => {
  for (const { function: { name } } of spec.tools) assert.doesNotMatch(await runTool(name, {}, '.'), /unknown tool/);
});
test('list and read stay inside the working directory', workspace(async dir => {
  const root = join(dir, 'root');
  mkdirSync(join(root, 'logs'), { recursive: true });
  writeFileSync(join(root, 'logs', 'app.log'), 'ERROR boom');
  writeFileSync(join(dir, 'outside.txt'), 'private');
  assert.equal(await runTool('list_files', {}, root), 'logs/');
  assert.equal(await runTool('read_file', '{"path":"logs/app.log"}', root), 'ERROR boom');
  for (const path of ['../outside.txt', join(dir, 'outside.txt')]) {
    const result = await runTool('read_file', { path }, root);
    assert.equal(result, 'Error: Path is outside the working directory.');
  }
}));
test('symlinks that leave the working directory are refused', workspace(async dir => {
  const root = join(dir, 'root');
  mkdirSync(root);
  writeFileSync(join(dir, 'secret.txt'), 'private');
  try { symlinkSync(join(dir, 'secret.txt'), join(root, 'link.txt')); }
  catch { return; } // Windows without symlink permission.
  assert.equal(await runTool('read_file', { path: 'link.txt' }, root), 'Error: Path is outside the working directory.');
}));
test('errors are short and do not echo paths or contents', workspace(async dir => {
  writeFileSync(join(dir, 'big.log'), 'a'.repeat(256 * 1024 + 1));
  writeFileSync(join(dir, 'bin.dat'), Buffer.from([0xff, 0xfe]));
  assert.equal(await runTool('read_file', { path: 'missing-name.log' }, dir), 'Error: Not found.');
  assert.equal(await runTool('read_file', { path: 'big.log' }, dir), 'Error: File exceeds 256 KiB.');
  assert.equal(await runTool('read_file', { path: 'bin.dat' }, dir), 'Error: File is not UTF-8 text.');
  assert.equal(await runTool('read_file', {}, dir), 'Error: Invalid path.');
  assert.equal(await runTool('read_file', '{bad', dir), 'Error: Arguments are not valid JSON.');
  assert.equal(await runTool('delete_all', {}, dir), 'Error: unknown tool "delete_all".');
}));
test('redact_text reuses the TraceVeil engine', async () => {
  assert.equal(await runTool('redact_text', { text: 'token=abc alice@example.test' }, '.'), 'token=[SECRET_1] [EMAIL_1]');
});
