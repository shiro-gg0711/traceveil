import type { CritiqueReport, DesignDna } from '../../src/core/schema';

export interface RefSummary {
  name: string;
  url: string;
  capturedAt: string;
}
export interface RefDetail {
  name: string;
  dnaPath: string;
  dna: DesignDna;
  tokensCss: string;
  designMd: string;
  tiles: string[];
}
export interface RunSummary {
  runId: string;
  targetUrl: string;
  dnaPath: string;
  verdict: 'pass' | 'fail';
  score: number;
  counts: { error: number; warn: number };
}
export interface RunDetail {
  report: CritiqueReport;
  reportMd: string;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error ?? `HTTP ${res.status}`);
  return body as T;
}

const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export const api = {
  refs: () => call<RefSummary[]>('/api/refs'),
  ref: (name: string) => call<RefDetail>(`/api/refs/${encodeURIComponent(name)}`),
  runs: () => call<RunSummary[]>('/api/runs'),
  run: (id: string) => call<RunDetail>(`/api/runs/${encodeURIComponent(id)}`),
  extract: (url: string, name: string) => call<{ name: string }>('/api/extract', post({ url, name })),
  critique: (url: string, ref: string) => call<{ runId: string }>('/api/critique', post({ url, ref })),
};

/** Repo-relative artifact path → URL served by the API. */
export const fileUrl = (path: string) => `/files/${path.split('/').map(encodeURIComponent).join('/')}`;
