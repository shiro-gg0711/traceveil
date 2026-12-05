import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../agent/cli.mjs', import.meta.url));
const run = args => new Promise(resolve => execFile(process.execPath, [cli, ...args], { encoding: 'utf8' },
  (error, stdout, stderr) => resolve({ status: error ? error.code : 0, stdout, stderr })));

/** A fake OpenAI-compatible server answering with scripted messages, or raw responses. */
async function fakeLlm(answers) {
  const requests = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      requests.push({ url: req.url, body: JSON.parse(body) });
      const next = answers.shift();
      if (typeof next === 'function') return next(res);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ choices: [{ message: next }] }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => server.close() };
}

test('the agent reads a file through a tool and writes a redacted transcript', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'traceveil-cli-'));
  const llm = await fakeLlm([
    { role: 'assistant', content: '<tool_call>\n{"name": "read_file", "arguments": {"path": "app.log"}}\n</tool_call>' },
    { role: 'assistant', content: 'ログインに失敗しています。' },
  ]);
  try {
    writeFileSync(join(dir, 'app.log'), 'ERROR login failed password=fake-test-value');
    const log = join(dir, 'run.json');
    const result = await run(['--base-url', llm.url, '--model', 'm', '--root', dir, '--log', log, 'app.log を要約']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'ログインに失敗しています。\n');
    assert.equal(llm.requests[0].url, '/v1/chat/completions');
    assert.equal(llm.requests[0].body.model, 'm');
    assert.deepEqual(llm.requests[0].body.tools.map(tool => tool.function.name), ['list_files', 'read_file', 'redact_text']);
    assert.match(llm.requests[1].body.messages.at(-1).content, /fake-test-value/);
    const transcript = readFileSync(log, 'utf8');
    assert.doesNotMatch(transcript, /fake-test-value/);
    assert.match(transcript, /\[SECRET_1\]/);
    assert.equal((await run(['--base-url', llm.url, '--log', log, 'again'])).status, 2); // never overwrites
  } finally { llm.close(); rmSync(dir, { recursive: true, force: true }); }
});
test('server failures exit 2 with a short message', async () => {
  const llm = await fakeLlm([res => res.writeHead(404).end('model not found'), res => res.end('not json')]);
  try {
    const missing = await run(['--base-url', llm.url, 'task']);
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /HTTP 404/);
    assert.match((await run(['--base-url', llm.url, 'task'])).stderr, /unexpected response/);
  } finally { llm.close(); }
  const down = await run(['--base-url', 'http://127.0.0.1:9', 'task']);
  assert.equal(down.status, 2);
  assert.match(down.stderr, /Could not reach/);
});
test('remote servers, bad numbers, and missing tasks are refused', async () => {
  assert.match((await run(['--base-url', 'http://example.test', 'task'])).stderr, /--allow-remote/);
  for (const args of [[], ['--max-steps', '0', 't'], ['--max-steps', '1.5', 't'], ['--timeout', 'x', 't'], ['--unknown', 't']]) {
    assert.equal((await run(args)).status, 2);
  }
});
test('the step limit stops a looping model', async () => {
  const call = { role: 'assistant', content: '{"name": "list_files", "arguments": {}}' };
  const llm = await fakeLlm([call, call]);
  try {
    const result = await run(['--base-url', llm.url, '--max-steps', '2', 'loop']);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Stopped after 2 steps/);
  } finally { llm.close(); }
});
