import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { MANIFEST_NAME, resolveOwnedPath } from './generate.js';

export interface CleanResult {
  removed: string[];
}

/** Deletes exactly the files owned by the generator (manifest-listed). */
export function cleanGenerated(outDir: string): CleanResult {
  const manifestPath = path.join(outDir, MANIFEST_NAME);
  if (!existsSync(manifestPath)) {
    throw new Error(`no generated manifest at ${manifestPath} - nothing owned by rpc-dart to clean`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as {
    files: Array<{ path: string }>;
  };
  // Validate every path BEFORE deleting anything so a tampered manifest never deletes outside outDir.
  const targets = manifest.files.map((file) => ({
    rel: file.path,
    abs: resolveOwnedPath(outDir, file.path),
  }));

  const removed: string[] = [];
  for (const { rel, abs } of targets) {
    if (existsSync(abs)) {
      rmSync(abs);
      removed.push(rel);
    }
  }
  rmSync(manifestPath);
  removed.push(MANIFEST_NAME);
  return { removed };
}
