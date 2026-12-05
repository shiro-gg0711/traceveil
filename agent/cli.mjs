#!/usr/bin/env node
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { runAgent } from './agent.mjs';
import { chat } from './llm.mjs';
import { redact } from './redact.mjs';
import { runTool, spec } from './tools.mjs';

const help = `TraceVeil Agent — a local LLM agent with read-only file tools

  node agent/cli.mjs "app.log のエラーを要約して"
  node agent/cli.mjs --model qwen2.5:3b --root ./logs "一覧を見せて"
  node agent/cli.mjs --log run.json "…"     Save a redacted transcript (new file)

Options: --model NAME (default: traceveil-agent), --base-url URL (default: http://127.0.0.1:11434),
  --root DIR (default: current directory), --max-steps N (1–32, default: 8),
  --timeout SECONDS (default: 120), --log PATH, --allow-remote, --help/-h, --version
Tools: list_files, read_file, redact_text. Files outside --root are refused.
`;

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    model: { type: 'string', default: 'traceveil-agent' }, 'base-url': { type: 'string', default: 'http://127.0.0.1:11434' },
    root: { type: 'string', default: '.' }, 'max-steps': { type: 'string', default: '8' },
    timeout: { type: 'string', default: '120' }, log: { type: 'string' }, 'allow-remote': { type: 'boolean' },
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' },
  } });
  if (values.help) { console.log(help); return; }
  if (values.version) { console.log('0.1.0'); return; }
  const maxSteps = Number(values['max-steps']), timeout = Number(values.timeout);
  const task = positionals.join(' ').trim();
  if (!task || !Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 32 || !(timeout > 0)) {
    throw new Error('Give one task and valid numbers. Run --help.');
  }
  const options = { baseUrl: values['base-url'], model: values.model, timeoutMs: timeout * 1000, allowRemote: values['allow-remote'] };
  let outcome;
  try {
    outcome = await runAgent({
      task, system: spec.system, tools: spec.tools, maxSteps,
      chat: (messages, tools) => chat({ ...options, messages, tools }),
      run: (name, args) => { console.error(`TraceVeil Agent: tool ${name}`); return runTool(name, args, values.root); },
    });
  } catch (error) {
    if (values.log && error.messages) await saveLog(values.log, error.messages);
    throw error;
  }
  if (values.log) await saveLog(values.log, outcome.messages);
  process.stdout.write(outcome.answer.endsWith('\n') ? outcome.answer : outcome.answer + '\n');
}

/** Transcripts may contain file contents, so they are redacted and never overwrite a file. */
async function saveLog(path, messages) {
  await writeFile(path, redact(JSON.stringify(messages, null, 2)).text + '\n', { flag: 'wx', mode: 0o600 });
}

main().catch(error => {
  // Same policy as the TraceVeil CLI: never echo paths or file contents from system errors.
  const message = error.code === 'EEXIST' ? 'Log file already exists; choose a new filename.'
    : error.code?.startsWith('ERR_PARSE_ARGS') ? 'Invalid arguments. Run --help.'
    : error.code ? 'Could not write the log file.' : error.message;
  console.error(`TraceVeil Agent: ${message}`);
  process.exitCode = 2;
});
