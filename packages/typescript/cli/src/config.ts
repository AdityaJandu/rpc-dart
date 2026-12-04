import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createJiti } from 'jiti';

export interface RpcDartTarget {
  name?: string;
  /** Path to tsconfig.json, relative to the config file's directory. */
  tsconfig?: string;
  entry: string;
  exportName: string;
  /** Extraction adapter; 'auto' (default) probes the export's router shape. */
  adapter?: 'trpc' | 'orpc' | 'auto';
  transformer?: 'superjson' | 'json';
  dart?: { outDir: string; packagePath?: string };
  /** Path to the IR baseline snapshot for `rpc-dart diff`, relative to the config file's directory. */
  baseline?: string;
  policies?: { unserializablePolicy?: 'error' | 'warn-dynamic' | 'skip-procedure' };
}

export interface ResolvedRpcDartTarget extends RpcDartTarget {
  tsconfigPath: string;
  outDir: string;
  dartPackagePath?: string;
  baselinePath: string;
}

export interface RpcDartConfig extends RpcDartTarget {
  /** Multiple generation targets; each gets its own outDir. */
  projects?: RpcDartTarget[];
}

export type RpcDartConfigFile = 'rpc-dart.config.json' | 'rpc-dart.config.ts';

export function defineConfig(config: RpcDartConfig): RpcDartConfig {
  return config;
}

/** Raised when no usable configuration can be discovered. Exit code 2. */
export class ConfigNotFoundError extends Error {
  constructor(readonly searchDir: string) {
    super(
      `no rpc-dart.config.json found in ${searchDir} (or any flags provided).\n` +
        '  Run `npx rpc-dart init` to create one, or pass --config / --tsconfig / --entry / --export / --out.',
    );
    this.name = 'ConfigNotFoundError';
  }
}

export function findConfigFile(searchDir: string, explicit?: string): string | null {
  if (explicit) {
    const resolved = path.resolve(searchDir, explicit);
    return existsSync(resolved) ? resolved : null;
  }
  for (const name of ['rpc-dart.config.json', 'rpc-dart.config.ts']) {
    const candidate = path.join(searchDir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export async function loadConfigFileAsync(configPath: string): Promise<RpcDartConfig> {
  if (configPath.endsWith('.json')) {
    return JSON.parse(readFileSync(configPath, 'utf-8')) as RpcDartConfig;
  }
  const jiti = createJiti(configPath, { fsCache: false, moduleCache: false });
  const mod = (await jiti.import(configPath)) as { default?: RpcDartConfig };
  if (!mod.default) {
    throw new Error(`${configPath} must default-export a defineConfig() value`);
  }
  return mod.default;
}

function suffixBaselinePath(basePath: string, suffix: string): string {
  const safe = suffix.replace(/[^A-Za-z0-9_-]/g, '_');
  if (basePath.endsWith('.json')) {
    return `${basePath.slice(0, -'.json'.length)}.${safe}.json`;
  }
  return `${basePath}.${safe}`;
}

function pathsOverlap(a: string, b: string): boolean {
  const relAB = path.relative(a, b);
  const relBA = path.relative(b, a);
  return (
    relAB === '' ||
    (!relAB.startsWith('..') && !path.isAbsolute(relAB)) ||
    (!relBA.startsWith('..') && !path.isAbsolute(relBA))
  );
}

/**
 * Resolves concrete generation targets from CLI flags + config file.
 * Config-declared paths resolve against the config file's directory;
 * explicit CLI flags resolve against `searchDir` (the caller's cwd).
 */
export async function resolveTargets(
  searchDir: string,
  flags: {
    config?: string;
    tsconfig?: string;
    entry?: string;
    exportName?: string;
    out?: string;
    transformer?: string;
    adapter?: string;
    baseline?: string;
    dartPackage?: string;
  },
): Promise<ResolvedRpcDartTarget[]> {
  // Explicit flags-only mode when all single-target flags are supplied without --config
  // (even if an ambient rpc-dart.config.* sits in searchDir). Entry resolves against
  // the tsconfig's directory (matching extraction semantics).
  if (!flags.config && flags.tsconfig && flags.entry && flags.exportName && flags.out) {
    const tsconfigPath = path.resolve(searchDir, flags.tsconfig);
    const outDir = path.resolve(searchDir, flags.out);
    const dartPackagePath = flags.dartPackage
      ? path.resolve(searchDir, flags.dartPackage)
      : undefined;
    const baselinePath = path.resolve(searchDir, flags.baseline ?? 'ir.snapshot.json');
    return [
      {
        entry: path.resolve(path.dirname(tsconfigPath), flags.entry),
        exportName: flags.exportName,
        adapter: (flags.adapter as 'trpc' | 'orpc' | 'auto' | undefined) ?? 'auto',
        transformer: (flags.transformer as 'superjson' | 'json' | undefined) ?? 'superjson',
        dart: { outDir, packagePath: dartPackagePath },
        tsconfigPath,
        outDir,
        dartPackagePath,
        baselinePath,
      },
    ];
  }

  const configPath = findConfigFile(searchDir, flags.config);
  if (flags.config && !configPath) {
    throw new ConfigNotFoundError(path.resolve(searchDir, flags.config));
  }
  let config: RpcDartConfig | null = null;
  if (configPath) {
    config = await loadConfigFileAsync(configPath);
  }

  if (!config) {
    throw new ConfigNotFoundError(searchDir);
  }

  const configDir = path.dirname(configPath!);
  const projects = config.projects && config.projects.length > 0 ? config.projects : [config];
  const isMulti = projects.length > 1;

  const resolved = projects.map((project, index): ResolvedRpcDartTarget => {
    const tsconfigPath = flags.tsconfig
      ? path.resolve(searchDir, flags.tsconfig)
      : path.resolve(configDir, project.tsconfig ?? 'tsconfig.json');
    const entry = flags.entry
      ? path.resolve(searchDir, flags.entry)
      : path.resolve(configDir, project.entry);
    const outDir = flags.out
      ? path.resolve(searchDir, flags.out)
      : path.resolve(configDir, project.dart?.outDir ?? 'lib/src/api');
    const dartPackagePath = flags.dartPackage
      ? path.resolve(searchDir, flags.dartPackage)
      : project.dart?.packagePath
        ? path.resolve(configDir, project.dart.packagePath)
        : undefined;

    let baselinePath: string;
    if (flags.baseline) {
      const flagBase = path.resolve(searchDir, flags.baseline);
      baselinePath = isMulti
        ? suffixBaselinePath(flagBase, project.name ?? `target-${index + 1}`)
        : flagBase;
    } else if (project.baseline) {
      baselinePath = path.resolve(configDir, project.baseline);
    } else {
      const defaultBase = path.resolve(configDir, 'ir.snapshot.json');
      baselinePath = isMulti
        ? suffixBaselinePath(defaultBase, project.name ?? `target-${index + 1}`)
        : defaultBase;
    }

    return {
      ...project,
      entry,
      exportName: flags.exportName ?? project.exportName,
      adapter:
        (flags.adapter as 'trpc' | 'orpc' | 'auto' | undefined) ?? project.adapter ?? 'auto',
      transformer:
        (flags.transformer as 'superjson' | 'json' | undefined) ?? project.transformer,
      dart: {
        ...project.dart,
        outDir,
        packagePath: dartPackagePath,
      },
      policies: project.policies,
      tsconfigPath,
      outDir,
      dartPackagePath,
      baselinePath,
    };
  });

  // Reject conflicting / overlapping target output directories and duplicate baselines.
  for (let i = 0; i < resolved.length; i++) {
    for (let j = i + 1; j < resolved.length; j++) {
      const a = resolved[i]!;
      const b = resolved[j]!;
      if (pathsOverlap(a.outDir, b.outDir)) {
        throw new Error(
          `conflicting dart.outDir targets: "${a.name ?? i + 1}" (${a.outDir}) overlaps with "${b.name ?? j + 1}" (${b.outDir})`,
        );
      }
      if (a.baselinePath === b.baselinePath) {
        throw new Error(
          `conflicting baseline snapshot paths: "${a.name ?? i + 1}" and "${b.name ?? j + 1}" both resolve to ${a.baselinePath}`,
        );
      }
    }
  }

  return resolved;
}
