import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAgent, toolCalls } from '../agent/agent.mjs';

const reply = content => ({ role: 'assistant', content });
const native = (name, args) => ({ role: 'assistant', content: null,
  tool_calls: [{ id: 'x', type: 'function', function: { name, arguments: JSON.stringify(args) } }] });

test('native, tagged, and bare JSON tool calls are recognized', () => {
  assert.deepEqual(toolCalls(native('read_file', { path: 'a.log' })), [{ name: 'read_file', arguments: '{"path":"a.log"}' }]);
  assert.deepEqual(toolCalls(reply('<tool_call>\n{"name": "list_files", "arguments": {}}\n</tool_call>')),
    [{ name: 'list_files', arguments: {} }]);
  assert.deepEqual(toolCalls(reply('{"name":"redact_text","arguments":{"text":"x"}}')), [{ name: 'redact_text', arguments: { text: 'x' } }]);
});
test('ordinary answers and malformed JSON are final answers', () => {
  assert.deepEqual(toolCalls(reply('エラーは1件です。')), []);
  assert.deepEqual(toolCalls(reply('<tool_call>{broken</tool_call>')), []);
  assert.deepEqual(toolCalls(reply('{"answer": 1}')), []);
});
test('tool results are sent back and the final answer is returned', async () => {
  const seen = [], answers = [native('read_file', { path: 'a.log' }), reply('完了')];
  const result = await runAgent({ task: '読んで', system: 'sys', tools: [], maxSteps: 4,
    chat: async messages => { seen.push(structuredClone(messages)); return answers.shift(); },
    run: async (name, args) => `${name}:${args}` });
  assert.equal(result.answer, '完了');
  const last = seen[1].at(-1);
  assert.deepEqual(last, { role: 'tool', tool_call_id: 'call_0_0', name: 'read_file', content: 'read_file:{"path":"a.log"}' });
  assert.equal(seen[1].at(-2).tool_calls[0].function.arguments, '{"path":"a.log"}');
});
test('a model that never stops calling tools ends at the step limit', async () => {
  let calls = 0;
  await assert.rejects(runAgent({ task: 't', system: 's', tools: [], maxSteps: 3,
    chat: async () => native('list_files', {}), run: async () => { calls++; return ''; } }),
  error => /3 steps/.test(error.message) && error.messages.length === 8);
  assert.equal(calls, 3);
});
