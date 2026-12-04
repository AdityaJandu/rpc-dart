import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { ExtractPolicies } from '@rpc-dart/trpc-adapter';
import { selectAdapter } from '../adapter.js';
import {
  CURRENT_GENERATOR_VERSION,
  MANIFEST_NAME,
  resolveOwnedPath,
  type GenerateOptions,
} from './generate.js';

export interface CheckResult {
  ok: boolean;
  problems: string[];
}

/**
 * CI gate: re-extracts the contract, verifies the committed manifest hash,
 * generator version, and every manifest file's content against disk. Non-destructive.
 */
export async function checkContract(
  options: Omit<GenerateOptions, 'force' | 'preExtracted'>,
  policies?: ExtractPolicies,
): Promise<CheckResult> {
  const problems: string[] = [];
  const effectivePolicies = policies ?? options.policies;
  const adapter = await selectAdapter(options);
  const { ir } = await adapter.extract({ ...options, policies: effectivePolicies });

  const manifestPath = path.join(options.outDir, MANIFEST_NAME);
  if (!existsSync(manifestPath)) {
    return { ok: false, problems: ['no generated manifest found - run `rpc-dart generate` first'] };
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as {
    irHash: string;
    generatorVersion?: string;
    files: Array<{ path: string; contentSha256: string }>;
  };

  if (manifest.irHash !== ir.hash) {
    problems.push(
      `contract hash mismatch: router changed since last generate (manifest ${manifest.irHash.slice(0, 15)}, current ${ir.hash.slice(0, 15)}) — run \`rpc-dart generate\``,
    );
  }

  if (
    manifest.generatorVersion &&
    manifest.generatorVersion !== CURRENT_GENERATOR_VERSION
  ) {
    problems.push(
      `generator version mismatch: committed bindings were emitted by rpc-dart ${manifest.generatorVersion}, current CLI is ${CURRENT_GENERATOR_VERSION} — run \`rpc-dart generate --force\``,
    );
  }

  for (const file of manifest.files) {
    let target: string;
    try {
      target = resolveOwnedPath(options.outDir, file.path);
    } catch (error) {
      problems.push((error as Error).message);
      continue;
    }
    if (!existsSync(target)) {
      problems.push(`missing generated file: ${file.path}`);
      continue;
    }
    const actual = createHash('sha256').update(readFileSync(target, 'utf-8')).digest('hex');
    if (actual !== file.contentSha256) {
      problems.push(`generated file modified on disk: ${file.path}`);
    }
  }

  return { ok: problems.length === 0, problems };
}
