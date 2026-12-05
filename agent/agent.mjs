/**
 * Returns the tool calls of an assistant message. Models without native tool calling
 * often answer with Qwen-style <tool_call>{...}</tool_call> text or one bare JSON object.
 */
export function toolCalls(message) {
  if (Array.isArray(message.tool_calls) && message.tool_calls.length) {
    return message.tool_calls.map(call => ({ name: call.function?.name, arguments: call.function?.arguments }));
  }
  const content = typeof message.content === 'string' ? message.content.trim() : '';
  const blocks = [...content.matchAll(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g)].map(match => match[1]);
  const candidates = blocks.length ? blocks : content.startsWith('{') && content.endsWith('}') ? [content] : [];
  const calls = [];
  for (const candidate of candidates) {
    try {
      const call = JSON.parse(candidate);
      if (typeof call?.name === 'string') calls.push({ name: call.name, arguments: call.arguments ?? {} });
    } catch { /* Not a tool call: treat the message as a final answer. */ }
  }
  return calls;
}

/** Runs the model/tool loop until the model answers without tool calls. */
export async function runAgent({ task, system, tools, chat, run, maxSteps = 8 }) {
  const messages = [{ role: 'system', content: system }, { role: 'user', content: task }];
  for (let step = 0; step < maxSteps; step++) {
    const message = await chat(messages, tools);
    const calls = toolCalls(message);
    if (!calls.length) {
      messages.push({ role: 'assistant', content: message.content ?? '' });
      return { answer: message.content ?? '', messages };
    }
    const ids = calls.map((_, index) => `call_${step}_${index}`);
    messages.push({ role: 'assistant', content: '', tool_calls: calls.map((call, index) => ({
      id: ids[index], type: 'function',
      function: { name: call.name, arguments: typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {}) },
    })) });
    for (const [index, call] of calls.entries()) {
      messages.push({ role: 'tool', tool_call_id: ids[index], name: call.name, content: await run(call.name, call.arguments) });
    }
  }
  const error = new Error(`Stopped after ${maxSteps} steps without a final answer.`);
  error.messages = messages;
  throw error;
}
