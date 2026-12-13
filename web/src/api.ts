import type { ArenaResult, ArenaSpec } from '../../src/arena/schema';
import type { BlendInput, BlendRecipe } from '../../src/blend/schema';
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

export interface ArenaSummary {
  id: string;
  dnaId: string;
  variants: number;
  createdAt: string | null;
  best: string | null;
  selected: string | null;
}
export interface ArenaDetail {
  spec: ArenaSpec;
  result: ArenaResult | null;
}

export interface BlendPreview {
  ok: boolean;
  written: boolean;
  dnaId: string;
  dna: DesignDna;
  recipe: BlendRecipe;
  tokensCss: string;
  designMd: string;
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
  blend: (input: BlendInput) => call<BlendPreview>('/api/blend', post(input)),
  arenas: () => call<ArenaSummary[]>('/api/arenas'),
  arena: (id: string) => call<ArenaDetail>(`/api/arenas/${encodeURIComponent(id)}`),
  createArena: (id: string, ref: string) => call<ArenaResult>('/api/arenas', post({ id, ref })),
  rerunArena: (id: string) => call<ArenaResult>(`/api/arenas/${encodeURIComponent(id)}/run`, post({})),
  selectVariant: (id: string, variantId: string | null) =>
    call<ArenaResult>(`/api/arenas/${encodeURIComponent(id)}/select`, post({ variantId })),
};

/** Repo-relative artifact path → URL served by the API. */
export const fileUrl = (path: string) => `/files/${path.split('/').map(encodeURIComponent).join('/')}`;
