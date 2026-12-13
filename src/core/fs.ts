// Filesystem helpers shared by extract / compile / critique (not used by pure analyzers).
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import type { z } from 'zod';

export const DEFAULT_ROOT = '.dna';

export async function writeJson<T extends z.ZodType>(
  path: string,
  schema: T,
  value: unknown,
): Promise<z.infer<T>> {
  const parsed = schema.parse(value); // never write an invalid document
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(parsed, null, 2)}\n`);
  return parsed;
}

export async function readJson<T extends z.ZodType>(path: string, schema: T): Promise<z.infer<T>> {
  return schema.parse(JSON.parse(await readFile(path, 'utf8')));
}

export async function writeOut(path: string, data: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
}

export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

/** Path relative to the current working directory (repo root), always with forward slashes. */
export const repoRelative = (path: string) => relative(process.cwd(), resolve(path)).split(sep).join('/');

export const isSafeName = (name: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name);

export const parseViewport = (s: string) => {
  const m = /^(\d{3,4})x(\d{3,4})$/.exec(s);
  if (!m) throw new Error(`invalid viewport "${s}" (expected e.g. 1440x900)`);
  return { width: Number(m[1]), height: Number(m[2]) };
};
