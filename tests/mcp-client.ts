// biome-ignore-all lint/suspicious/noExplicitAny: loosely typed JSON-RPC test client
// Minimal JSON-RPC client for MCP tests (no client SDK dependency).
export interface Rpc {
  request(method: string, params?: unknown): Promise<any>;
  notify(method: string, params?: unknown): void;
}

export function rpcOver(send: (msg: object) => void): { rpc: Rpc; receive: (msg: any) => void } {
  let id = 0;
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  return {
    rpc: {
      request(method, params) {
        const n = ++id;
        return new Promise((resolve, reject) => {
          pending.set(n, { resolve, reject });
          send({ jsonrpc: '2.0', id: n, method, params });
        });
      },
      notify(method, params) {
        send({ jsonrpc: '2.0', method, params });
      },
    },
    receive(msg) {
      const p = typeof msg?.id === 'number' ? pending.get(msg.id) : undefined;
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    },
  };
}

export async function handshake(rpc: Rpc) {
  const init = await rpc.request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'dna-test', version: '0' },
  });
  rpc.notify('notifications/initialized');
  return init;
}

/** tools/call → parsed JSON of the first text block (plus isError). */
export async function callTool(rpc: Rpc, name: string, args: unknown) {
  const res = await rpc.request('tools/call', { name, arguments: args });
  const text = res.content?.[0]?.text ?? '';
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // error results are plain text
  }
  return { isError: Boolean(res.isError), text, json, structured: res.structuredContent };
}
