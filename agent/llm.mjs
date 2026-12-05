const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Calls an OpenAI-compatible chat endpoint (Ollama, llama-server) and returns the assistant message. */
export async function chat({ baseUrl, model, messages, tools, timeoutMs = 120_000, allowRemote = false }) {
  let url;
  try { url = new URL('v1/chat/completions', baseUrl.endsWith('/') ? baseUrl : baseUrl + '/'); }
  catch { throw new Error('Invalid --base-url.'); }
  if (!allowRemote && !loopback.has(url.hostname)) throw new Error('Refusing a non-local LLM server; pass --allow-remote.');
  let response;
  try {
    response = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ model, messages, tools, stream: false, temperature: 0.2 }),
    });
  } catch (error) {
    throw new Error(error.name === 'TimeoutError' ? 'LLM server timed out.' : 'Could not reach the LLM server. Is Ollama running?');
  }
  if (!response.ok) throw new Error(`LLM server returned HTTP ${response.status}. Check the model name.`);
  const message = await response.json().then(body => body?.choices?.[0]?.message, () => undefined);
  if (!message || typeof message !== 'object') throw new Error('LLM server returned an unexpected response.');
  return message;
}
