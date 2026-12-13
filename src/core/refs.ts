// Locating extracted references (DNA id / Arena id / explicit path). Filesystem only.
import { access, readFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { DEFAULT_ROOT, isSafeName } from './fs.js';
import { DesignDna } from './schema.js';

export const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

export interface ResolvedDna {
  dnaId: string;
  dnaPath: string;
  raw: string;
  dna: DesignDna;
}

/** DNA id → `<root>/refs/<id>`; Arena id → its DNA; or an explicit design-dna.json path. */
export async function resolveDna(idOrPath: string, root = DEFAULT_ROOT): Promise<ResolvedDna> {
  let dnaId = idOrPath;
  let dnaPath: string | null = null;
  if (isSafeName(idOrPath)) {
    const ref = join(root, 'refs', idOrPath, 'design-dna.json');
    const arena = join(root, 'arenas', idOrPath, 'arena.json');
    if (await exists(ref)) dnaPath = ref;
    else if (await exists(arena)) {
      const spec = JSON.parse(await readFile(arena, 'utf8')) as { dnaId?: unknown };
      if (typeof spec.dnaId === 'string' && isSafeName(spec.dnaId)) {
        dnaId = spec.dnaId;
        dnaPath = join(root, 'refs', spec.dnaId, 'design-dna.json');
      }
    }
  }
  if (!dnaPath && idOrPath.endsWith('.json') && (await exists(idOrPath))) {
    dnaPath = idOrPath;
    dnaId = basename(dirname(resolve(idOrPath)));
  }
  if (!dnaPath || !(await exists(dnaPath))) {
    throw new Error(`unknown DNA "${idOrPath}". Run extract_dna first, or pass a design-dna.json path.`);
  }
  const raw = await readFile(dnaPath, 'utf8');
  return { dnaId, dnaPath, raw, dna: DesignDna.parse(JSON.parse(raw)) };
}
