import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { selectAdapter, type AdapterChoice, type AdapterExtractResult } from '../adapter.js';
import { emit } from '@rpc-dart/dart-generator';

export interface GenerateOptions {
  tsconfigPath: string;
  entryFile: string;
  exportName: string;
  /** Generated root, e.g. <consumer>/lib/src/api */
  outDir: string;
  adapter?: AdapterChoice;
  transformer?: 'superjson' | 'json';
  force?: boolean;
  policies?: { unserializablePolicy?: 'error' | 'warn-dynamic' | 'skip-procedure' };
  /** Internal: reuse an already-extracted result (used by WatchSession). */
  preExtracted?: AdapterExtractResult;
}

export interface GenerateResult {
  files: string[];
  hash: string;
  wrote: boolean;
  sourceFiles?: string[];
}

export const MANIFEST_NAME = 'generated.rpc-dart.json';

const cliPkg = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf-8'),
) as { version: string };
export const CURRENT_GENERATOR_VERSION = cliPkg.version;

interface ManifestShape {
  irHash: string;
  generatorVersion: string;
  protocol: { kind: string; version: string; transformer: string };
  files: Array<{ path: string; contentSha256: string }>;
  diagnostics?: Array<Record<string, unknown>> | import('@rpc-dart/core').RpcDartDiagnostic[];
  policies?: Record<string, unknown>;
}

/** Validates that a manifest-relative path stays strictly inside outDir. */
export function resolveOwnedPath(outDir: string, relPath: string): string {
  if (!relPath || path.isAbsolute(relPath)) {
    throw new Error(`invalid manifest path "${relPath}": must be relative to ${outDir}`);
  }
  const root = path.resolve(outDir);
  const resolved = path.resolve(root, relPath);
  const rel = path.relative(root, resolved);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`invalid manifest path "${relPath}": escapes output directory ${root}`);
  }
  return resolved;
}

/**
 * Full pipeline: extract -> hash gate -> emit -> atomic writes -> manifest ->
 * stale-file cleanup. Serialized per outDir with a lockfile so simultaneous
 * writers never corrupt output.
 */
export async function generate(options: GenerateOptions): Promise<GenerateResult> {
  let extracted: AdapterExtractResult;
  if (options.preExtracted) {
    extracted = options.preExtracted;
  } else {
    const adapter = await selectAdapter(options);
    extracted = await adapter.extract(options);
  }
  const { ir, diagnostics, sourceFiles } = extracted;

  mkdirSync(options.outDir, { recursive: true });
  return withOutDirLock(options.outDir, () => {
    const manifestPath = path.join(options.outDir, MANIFEST_NAME);
    const previous = existsSync(manifestPath)
      ? (JSON.parse(readFileSync(manifestPath, 'utf-8')) as ManifestShape)
      : null;

    const allPreviousPresent =
      previous !== null &&
      previous.files.every((f) => existsSync(resolveOwnedPath(options.outDir, f.path)));

    if (
      previous &&
      allPreviousPresent &&
      previous.irHash === ir.hash &&
      previous.generatorVersion === CURRENT_GENERATOR_VERSION &&
      !options.force
    ) {
      return {
        files: previous.files.map((f) => f.path),
        hash: ir.hash,
        wrote: false,
        sourceFiles,
      };
    }

    const emitted = emit(ir);
    // emit() lays out under lib/src/api/; the consumer's outDir IS that root.
    // Manifest paths are normalized too so stale cleanup addresses real files.
    const manifestRaw = JSON.parse(
      emitted.files['lib/src/api/generated.rpc-dart.json']!,
    ) as ManifestShape;
    manifestRaw.files = manifestRaw.files.map((f) => ({
      path: f.path.replace(/^lib\/src\/api\//, ''),
      contentSha256: f.contentSha256,
    }));
    manifestRaw.diagnostics = diagnostics;
    manifestRaw.policies = options.policies ?? { unserializablePolicy: 'error' };
    const files: Record<string, string> = {};
    for (const [rel, content] of Object.entries(emitted.files)) {
      const stripped = rel.replace(/^lib\/src\/api\//, '');
      files[stripped] =
        rel === 'lib/src/api/generated.rpc-dart.json'
          ? `${JSON.stringify(manifestRaw, null, 2)}\n`
          : content;
    }

    const written: string[] = [];
    const manifestRel = MANIFEST_NAME;
    const tempFiles: string[] = [];
    const token = `${process.pid}.${randomBytes(4).toString('hex')}`;

    try {
      // Manifest goes last: code files first, then post-format hashing, so the
      // recorded content hashes match what `check` will see on disk.
      for (const [rel, content] of Object.entries(files)) {
        if (rel === manifestRel) continue;
        const target = resolveOwnedPath(options.outDir, rel);
        mkdirSync(path.dirname(target), { recursive: true });
        const tmp = `${target}.${token}.tmp`;
        tempFiles.push(tmp);
        writeFileSync(tmp, content);
        renameSync(tmp, target);
        tempFiles.pop();
        written.push(rel);
      }

      // Best-effort `dart format` over emitted files so output stays clean under
      // `dart format --set-exit-if-changed`.
      if (dartFormat(written.map((rel) => resolveOwnedPath(options.outDir, rel)))) {
        for (const file of manifestRaw.files) {
          const target = resolveOwnedPath(options.outDir, file.path);
          file.contentSha256 = createHash('sha256')
            .update(readFileSync(target, 'utf-8'))
            .digest('hex');
        }
      }

      const manifestTarget = path.join(options.outDir, manifestRel);
      const manifestTmp = `${manifestTarget}.${token}.tmp`;
      tempFiles.push(manifestTmp);
      writeFileSync(manifestTmp, `${JSON.stringify(manifestRaw, null, 2)}\n`);
      renameSync(manifestTmp, manifestTarget);
      tempFiles.pop();
      written.push(manifestRel);
    } finally {
      for (const leftover of tempFiles) {
        if (existsSync(leftover)) rmSync(leftover, { force: true });
      }
    }

    // Stale cleanup: committed files from the previous manifest that the new
    // emission no longer contains (crash-safe: runs after manifest update).
    if (previous) {
      for (const prevFile of previous.files) {
        if (!(prevFile.path in files)) {
          const stalePath = resolveOwnedPath(options.outDir, prevFile.path);
          if (existsSync(stalePath)) {
            rmSync(stalePath);
          }
        }
      }
    }

    return { files: written, hash: ir.hash, wrote: true, sourceFiles };
  });
}

async function withOutDirLock<T>(outDir: string, fn: () => T): Promise<T> {
  const lockPath = path.join(outDir, '.rpc-dart.lock');
  const deadline = Date.now() + 15_000;
  let fd: number | null = null;

  while (fd === null) {
    try {
      fd = openSync(lockPath, 'wx');
      writeFileSync(fd, `${process.pid}\n`);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') throw error;
      // Clear stale lockfiles older than 30s (e.g., from a hard-killed process).
      try {
        const ageMs = Date.now() - statSync(lockPath).mtimeMs;
        if (ageMs > 30_000) {
          rmSync(lockPath, { force: true });
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() > deadline) {
        throw new Error(`timed out waiting for generation lock at ${lockPath}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  try {
    return fn();
  } finally {
    try {
      closeSync(fd);
    } finally {
      rmSync(lockPath, { force: true });
    }
  }
}

/** Best-effort `dart format` over the emitted files; true only when it ran and succeeded. */
function dartFormat(targets: string[]): boolean {
  if (targets.length === 0) return false;
  try {
    execFileSync('dart', ['format', ...targets], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
