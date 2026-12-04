import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  checkContract,
  cleanGenerated,
  diffContract,
  diffIr,
  doctorChecks,
  generate,
  initWorkspace,
  resolveTargets,
  WatchSession,
} from 'rpc-dart';

type ContractIR = Parameters<typeof diffIr>[0];

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BIN = path.join(REPO_ROOT, 'packages/typescript/cli/bin/rpc-dart.js');
const TRPC_FIXTURE = path.join(REPO_ROOT, 'tests/e2e/src/fixture/trpc');
const ORPC_FIXTURE = path.join(REPO_ROOT, 'tests/e2e/src/fixture/orpc');
const SCRATCH_ROOT = path.join(REPO_ROOT, 'tests/e2e/.tmp');

const scratchDirs: string[] = [];
afterAll(() => {
  for (const dir of scratchDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeScratch(prefix: string): string {
  mkdirSync(SCRATCH_ROOT, { recursive: true });
  const dir = mkdtempSync(path.join(SCRATCH_ROOT, prefix));
  scratchDirs.push(dir);
  return dir;
}

function runCli(args: string[], cwd: string) {
  try {
    const output = execFileSync('node', [BIN, ...args], {
      cwd,
      stdio: 'pipe',
      encoding: 'utf-8',
    });
    return { status: 0, output };
  } catch (error) {
    const err = error as { status?: number; stdout?: string; stderr?: string };
    return {
      status: err.status ?? 1,
      output: `${err.stdout ?? ''}\n${err.stderr ?? ''}`,
    };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(60);
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

function baseIr(overrides: Partial<ContractIR> = {}): ContractIR {
  return {
    irVersion: 1,
    tree: { kind: 'router', name: '', children: {} },
    generator: { name: 'rpc-dart', version: '0.3.0' },
    protocol: { kind: 'trpc', version: '11', transformer: 'superjson' },
    source: {
      entryFile: 'router.ts',
      exportName: 'appRouter',
      tsconfigFile: 'tsconfig.json',
      adapterVersion: '0.3.0',
    },
    types: {
      T_User: {
        kind: 'object',
        name: 'User',
        fields: [
          { name: 'id', wireName: 'id', type: 'string', optional: false, nullable: false },
          { name: 'role', wireName: 'role', type: { $ref: 'T_Role' }, optional: false, nullable: false },
        ],
      },
      T_Role: {
        kind: 'enum',
        name: 'Role',
        values: ['admin', 'member'],
      },
      T_UpdateInput: {
        kind: 'object',
        name: 'UpdateInput',
        fields: [
          { name: 'id', wireName: 'id', type: 'string', optional: false, nullable: false },
          { name: 'nickname', wireName: 'nickname', type: 'string', optional: true, nullable: true },
        ],
      },
      T_UpdateOutput: {
        kind: 'object',
        name: 'UpdateOutput',
        fields: [
          { name: 'user', wireName: 'user', type: { $ref: 'T_User' }, optional: false, nullable: false },
          { name: 'tag', wireName: 'tag', type: 'string', optional: false, nullable: false },
        ],
      },
      T_ErrNotFound: {
        kind: 'object',
        name: 'UpdateErrorNotFound',
        fields: [
          { name: 'code', wireName: 'code', type: { kind: 'literal', value: 'NOT_FOUND' }, optional: false, nullable: false },
          { name: 'message', wireName: 'message', type: 'string', optional: false, nullable: false },
          { name: 'defined', wireName: 'defined', type: { kind: 'literal', value: true }, optional: false, nullable: false },
          { name: 'data', wireName: 'data', type: { $ref: 'T_ErrData' }, optional: true, nullable: false },
        ],
      },
      T_ErrData: {
        kind: 'object',
        name: 'UpdateErrorNotFoundData',
        fields: [
          { name: 'recordId', wireName: 'recordId', type: 'string', optional: false, nullable: false },
        ],
      },
      T_Error: {
        kind: 'discriminatedUnion',
        name: 'UpdateError',
        tagField: 'code',
        variants: [{ tag: 'NOT_FOUND', object: { $ref: 'T_ErrNotFound' } }],
      },
      T_Tick: {
        kind: 'object',
        name: 'Tick',
        fields: [
          { name: 'seq', wireName: 'seq', type: 'number', optional: false, nullable: false },
        ],
      },
    },
    procedurePaths: ['scalar', 'ticks', 'update'],
    procedures: {
      scalar: {
        path: 'scalar',
        kind: 'query',
        input: 'string',
        output: { $ref: 'T_User' },
        error: null,
        meta: { access: 'public', extra: {} },
        deprecated: null,
        docs: null,
      },
      update: {
        path: 'update',
        kind: 'mutation',
        input: { $ref: 'T_UpdateInput' },
        output: { $ref: 'T_UpdateOutput' },
        error: { $ref: 'T_Error' },
        meta: { access: 'authenticated', extra: {} },
        deprecated: null,
        docs: null,
      },
      ticks: {
        path: 'ticks',
        kind: 'subscription',
        input: null,
        output: { $ref: 'T_Tick' },
        error: null,
        meta: { access: 'public', extra: { supportsLastEventId: true } },
        deprecated: null,
        docs: null,
      },
    },
    hash: 'sha256:baseline',
    ...overrides,
  };
}

describe('Workstream 3.1: config-relative paths & target resolution', () => {
  it('resolves entry, tsconfig, dart.outDir, and dart.packagePath against configDir from any cwd', async () => {
    const ws = makeScratch('paths-');
    cpSync(TRPC_FIXTURE, path.join(ws, 'packages/api'), { recursive: true });
    mkdirSync(path.join(ws, 'apps/server'), { recursive: true });
    mkdirSync(path.join(ws, 'packages/api_client_dart'), { recursive: true });
    writeFileSync(
      path.join(ws, 'packages/api_client_dart/pubspec.yaml'),
      'name: api_client_dart\nversion: 0.3.0\n',
    );
    writeFileSync(
      path.join(ws, 'rpc-dart.config.json'),
      JSON.stringify({
        tsconfig: 'packages/api/tsconfig.json',
        entry: 'packages/api/router.ts',
        exportName: 'appRouter',
        dart: {
          outDir: 'packages/api_client_dart/lib/src/api',
          packagePath: 'packages/api_client_dart',
        },
      }),
    );

    // Run generate from nested apps/server with --config ../../rpc-dart.config.json
    const gen = runCli(['generate', '--config', '../../rpc-dart.config.json'], path.join(ws, 'apps/server'));
    expect(gen.status, gen.output).toBe(0);
    expect(existsSync(path.join(ws, 'packages/api_client_dart/lib/src/api/api.dart'))).toBe(true);
    // Must NOT write inside apps/server/packages/...
    expect(existsSync(path.join(ws, 'apps/server/packages'))).toBe(false);

    // Check passes from BOTH root and nested apps/server!
    const chkRoot = runCli(['check'], ws);
    expect(chkRoot.status, chkRoot.output).toBe(0);
    const chkNested = runCli(['check', '--config', '../../rpc-dart.config.json'], path.join(ws, 'apps/server'));
    expect(chkNested.status, chkNested.output).toBe(0);

    // Check also passes for the existing repo example when invoked from REPO_ROOT with --config
    const exampleChk = runCli(
      ['check', '--config', 'examples/trpc-fastify/rpc-dart.config.json'],
      REPO_ROOT,
    );
    expect(exampleChk.status, exampleChk.output).toBe(0);

    // Clean from nested dir cleans the config-relative outDir
    const cleaned = runCli(['clean', '--config', '../../rpc-dart.config.json'], path.join(ws, 'apps/server'));
    expect(cleaned.status, cleaned.output).toBe(0);
    expect(existsSync(path.join(ws, 'packages/api_client_dart/lib/src/api/api.dart'))).toBe(false);
  }, 60000);

  it('rejects conflicting targets with duplicate or overlapping outDir', async () => {
    const ws = makeScratch('conflict-');
    cpSync(TRPC_FIXTURE, path.join(ws, 'trpc'), { recursive: true });
    writeFileSync(
      path.join(ws, 'rpc-dart.config.json'),
      JSON.stringify({
        projects: [
          { name: 'a', tsconfig: 'trpc/tsconfig.json', entry: 'trpc/router.ts', exportName: 'appRouter', dart: { outDir: 'out/api' } },
          { name: 'b', tsconfig: 'trpc/tsconfig.json', entry: 'trpc/router.ts', exportName: 'appRouter', dart: { outDir: 'out/api/nested' } },
        ],
      }),
    );
    await expect(resolveTargets(ws, {})).rejects.toThrow(/conflict|overlap|duplicate/i);
  });

  it('init detects apps/mobile + packages/api monorepo layout and refuses to overwrite .json or .ts configs', async () => {
    const ws = makeScratch('init-mono-');
    mkdirSync(path.join(ws, 'packages/api/src'), { recursive: true });
    cpSync(path.join(TRPC_FIXTURE, 'router.ts'), path.join(ws, 'packages/api/src/router.ts'));
    cpSync(path.join(TRPC_FIXTURE, 'schemas.ts'), path.join(ws, 'packages/api/src/schemas.ts'));
    writeFileSync(path.join(ws, 'packages/api/tsconfig.json'), readFileSync(path.join(TRPC_FIXTURE, 'tsconfig.json'), 'utf-8'));
    mkdirSync(path.join(ws, 'apps/mobile'), { recursive: true });
    writeFileSync(path.join(ws, 'apps/mobile/pubspec.yaml'), 'name: mobile_app\n');

    const res = await initWorkspace(ws);
    expect(res.config.entry).toBe('packages/api/src/router.ts');
    expect(res.config.tsconfig).toBe('packages/api/tsconfig.json');
    expect(res.config.dart.outDir).toBe('apps/mobile/lib/src/api');
    expect(res.config.dart.packagePath).toBe('apps/mobile');

    // Refuses to overwrite existing rpc-dart.config.json too
    const wsJson = makeScratch('init-json-');
    writeFileSync(path.join(wsJson, 'rpc-dart.config.json'), '{}');
    await expect(initWorkspace(wsJson)).rejects.toThrow(/already exists/i);
  });
});

describe('Workstream 3.2: extraction policy consistency across generate/check/diff/doctor', () => {
  it('checkContract preserves options.policies when the second parameter is omitted', async () => {
    const ws = makeScratch('policy-');
    mkdirSync(path.join(ws, 'api'), { recursive: true });
    writeFileSync(
      path.join(ws, 'api/tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          strict: true,
          skipLibCheck: true,
        },
        include: ['./*.ts'],
      }),
    );
    writeFileSync(
      path.join(ws, 'api/router.ts'),
      `import { initTRPC } from '@trpc/server';
const t = initTRPC.create();
export const appRouter = t.router({
  ok: t.procedure.query(() => ({ value: 'hi' })),
  bad: t.procedure.query(() => ({ fn: () => 1 })),
});
`,
    );

    const outDir = path.join(ws, 'out');
    const opts = {
      tsconfigPath: path.join(ws, 'api/tsconfig.json'),
      entryFile: 'router.ts',
      exportName: 'appRouter',
      outDir,
      adapter: 'trpc' as const,
      transformer: 'json' as const,
      policies: { unserializablePolicy: 'skip-procedure' as const },
    };

    const gen = await generate(opts);
    expect(gen.wrote).toBe(true);

    // Must NOT fail by overwriting opts.policies with undefined!
    const chk = await checkContract(opts);
    expect(chk.ok, chk.problems.join('; ')).toBe(true);

    // diffContract and doctorChecks must also honor policies
    const diff = await diffContract({
      ...opts,
      baselinePath: path.join(ws, 'ir.snapshot.json'),
      updateBaseline: true,
    });
    expect(diff.hasBreaking).toBe(false);

    const doc = await doctorChecks({
      tsconfigPath: opts.tsconfigPath,
      entryFile: opts.entryFile,
      exportName: opts.exportName,
      adapter: opts.adapter,
      transformer: opts.transformer,
      policies: opts.policies,
    });
    expect(doc.find((c) => c.name === 'router-export')?.status).toBe('pass');
  }, 60000);
});

describe('Workstream 3.3: watch mode hardening', () => {
  it('watches imported workspace files outside the API directory, queues saves during runs, and recovers from TS errors', async () => {
    const ws = makeScratch('watch-mono-');
    mkdirSync(path.join(ws, 'packages/application/src'), { recursive: true });
    mkdirSync(path.join(ws, 'packages/api/src'), { recursive: true });

    const typesPath = path.join(ws, 'packages/application/src/types.ts');
    writeFileSync(
      typesPath,
      `export interface NoteRecord {\n  id: string;\n  title: string;\n}\n`,
    );
    writeFileSync(
      path.join(ws, 'packages/api/tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          strict: true,
          skipLibCheck: true,
        },
        include: ['src'],
      }),
    );
    const routerPath = path.join(ws, 'packages/api/src/router.ts');
    writeFileSync(
      routerPath,
      `import { initTRPC } from '@trpc/server';
import type { NoteRecord } from '../../application/src/types.js';
const t = initTRPC.create();
export const appRouter = t.router({
  get: t.procedure.query((): NoteRecord => ({ id: '1', title: 'v1' })),
});
`,
    );

    const outDir = path.join(ws, 'out');
    const cycles: Array<{ changed: boolean; hash: string }> = [];
    const errors: Error[] = [];

    const session = new WatchSession({
      tsconfigPath: path.join(ws, 'packages/api/tsconfig.json'),
      entryFile: 'src/router.ts',
      exportName: 'appRouter',
      outDir,
      adapter: 'trpc',
      transformer: 'json',
      debounceMs: 80,
      onCycle: (c) => cycles.push(c),
      onError: (e) => errors.push(e),
    });
    session.start();

    const readAllGeneratedDart = () => {
      const modelsDir = path.join(outDir, 'models');
      if (!existsSync(modelsDir)) return '';
      return readFileSync(path.join(outDir, 'api.dart'), 'utf-8') +
        '\n' +
        execFileSync('cat', [path.join(modelsDir, 'get_output.dart')], { encoding: 'utf-8' });
    };

    try {
      await waitFor(() => existsSync(path.join(outDir, 'models/get_output.dart')), 15000);
      expect(readAllGeneratedDart()).not.toContain('subtitle');

      // 1. Cross-package edit (router file untouched!): adding a field to packages/application/src/types.ts
      writeFileSync(
        typesPath,
        `export interface NoteRecord {\n  id: string;\n  title: string;\n  subtitle?: string;\n}\n`,
      );
      await waitFor(
        () => readFileSync(path.join(outDir, 'models/get_output.dart'), 'utf-8').includes('subtitle'),
        15000,
      );

      // 2. Rapid back-to-back saves (save while extraction is running must not be dropped)
      writeFileSync(
        typesPath,
        `export interface NoteRecord {\n  id: string;\n  title: string;\n  subtitle?: string;\n  intermediate?: number;\n}\n`,
      );
      await sleep(100);
      writeFileSync(
        typesPath,
        `export interface NoteRecord {\n  id: string;\n  title: string;\n  subtitle?: string;\n  finalField?: string;\n}\n`,
      );
      await waitFor(
        () => readFileSync(path.join(outDir, 'models/get_output.dart'), 'utf-8').includes('finalField'),
        15000,
      );

      // 3. Introduce a TS error -> must preserve last-good file & report error
      const lastGood = readFileSync(path.join(outDir, 'models/get_output.dart'), 'utf-8');
      const errCountBefore = errors.length;
      writeFileSync(typesPath, `export interface NoteRecord {\n  id: DoesNotExist;\n}\n`);
      await waitFor(() => errors.length > errCountBefore, 15000);
      expect(readFileSync(path.join(outDir, 'models/get_output.dart'), 'utf-8')).toBe(lastGood);

      // 4. Fix TS error with another field -> recovers without restart
      writeFileSync(
        typesPath,
        `export interface NoteRecord {\n  id: string;\n  title: string;\n  subtitle?: string;\n  recovered?: boolean;\n}\n`,
      );
      await waitFor(
        () => readFileSync(path.join(outDir, 'models/get_output.dart'), 'utf-8').includes('recovered'),
        15000,
      ).catch((err) => {
        throw new Error(
          `${(err as Error).message}\ncycles=${JSON.stringify(cycles)}\nerrors=${JSON.stringify(errors.map((e) => e.message))}\nfile=${readFileSync(path.join(outDir, 'models/get_output.dart'), 'utf-8')}`,
        );
      });
    } finally {
      session.stop();
    }
  }, 60000);

  it('reports when a watch directory fails to start', async () => {
    const errors: Error[] = [];
    const missing = path.join(SCRATCH_ROOT, 'definitely-does-not-exist-dir-xyz');
    const session = new WatchSession({
      tsconfigPath: path.join(missing, 'tsconfig.json'),
      entryFile: path.join(missing, 'router.ts'),
      exportName: 'appRouter',
      outDir: path.join(missing, 'out'),
      onError: (e) => errors.push(e),
    });
    session.start();
    session.stop();
    expect(errors.some((e) => /watch/i.test(e.message))).toBe(true);
  });
});

describe('Workstream 3.4: deterministic generation, version drift, manifest safety, concurrency', () => {
  it('detects generator version upgrades in checkContract and protects handwritten / traversal paths', async () => {
    const ws = makeScratch('drift-');
    cpSync(TRPC_FIXTURE, path.join(ws, 'trpc'), { recursive: true });
    const outDirA = path.join(ws, 'out-a');
    const outDirB = path.join(ws, 'out-b');
    const optsA = {
      tsconfigPath: path.join(ws, 'trpc/tsconfig.json'),
      entryFile: 'router.ts',
      exportName: 'appRouter',
      outDir: outDirA,
    };
    await generate(optsA);
    await generate({ ...optsA, outDir: outDirB });

    // Byte-identical across clean directories
    expect(readFileSync(path.join(outDirA, 'api.dart'), 'utf-8')).toBe(
      readFileSync(path.join(outDirB, 'api.dart'), 'utf-8'),
    );

    // Simulate an older generatorVersion in the manifest
    const manifestPath = path.join(outDirA, 'generated.rpc-dart.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as {
      generatorVersion: string;
      files: Array<{ path: string; contentSha256: string }>;
    };
    manifest.generatorVersion = '0.2.0';
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const versionCheck = await checkContract(optsA);
    expect(versionCheck.ok).toBe(false);
    expect(versionCheck.problems.some((p) => /generator version/i.test(p))).toBe(true);

    // Path traversal inside manifest must be rejected before deleting outside outDir
    const outsideFile = path.join(ws, 'HANDWRITTEN.dart');
    writeFileSync(outsideFile, '// must never be deleted');
    manifest.files.push({ path: '../HANDWRITTEN.dart', contentSha256: 'deadbeef' });
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    expect(() => cleanGenerated(outDirA)).toThrow(/outside|escape|invalid/i);
    expect(existsSync(outsideFile)).toBe(true);
  }, 60000);

  it('handles simultaneous generate calls to the same outDir cleanly', async () => {
    const ws = makeScratch('concurrent-');
    cpSync(TRPC_FIXTURE, path.join(ws, 'trpc'), { recursive: true });
    const outDir = path.join(ws, 'out');
    const opts = {
      tsconfigPath: path.join(ws, 'trpc/tsconfig.json'),
      entryFile: 'router.ts',
      exportName: 'appRouter',
      outDir,
      force: true,
    };
    const [r1, r2] = await Promise.all([generate(opts), generate(opts)]);
    expect(r1.hash).toBe(r2.hash);
    const chk = await checkContract(opts);
    expect(chk.ok, chk.problems.join('; ')).toBe(true);
  }, 60000);
});

describe('Workstream 3.5: multi-target diff & structural compatibility matrix', () => {
  it('gives each named target its own baseline snapshot in multi-target diff', async () => {
    const ws = makeScratch('multidiff-');
    cpSync(TRPC_FIXTURE, path.join(ws, 'trpc'), { recursive: true });
    cpSync(ORPC_FIXTURE, path.join(ws, 'orpc'), { recursive: true });
    writeFileSync(
      path.join(ws, 'rpc-dart.config.json'),
      JSON.stringify({
        projects: [
          { name: 'trpc', tsconfig: 'trpc/tsconfig.json', entry: 'trpc/router.ts', exportName: 'appRouter', adapter: 'trpc', dart: { outDir: 'out/trpc' } },
          { name: 'orpc', tsconfig: 'orpc/tsconfig.json', entry: 'orpc/router.ts', exportName: 'contractRouter', adapter: 'orpc', dart: { outDir: 'out/orpc' } },
        ],
      }),
    );

    const initDiff = runCli(['diff', '--update-baseline'], ws);
    expect(initDiff.status, initDiff.output).toBe(0);
    // Distinct snapshots exist and neither overwrote the other!
    const cleanDiff = runCli(['diff', '--fail-on-breaking'], ws);
    expect(cleanDiff.status, cleanDiff.output).toBe(0);
    expect(cleanDiff.output).toContain('0 breaking');

    // Negative CLI gates: stale check exits 3, breaking diff exits 4.
    const genRes = runCli(['generate'], ws);
    expect(genRes.status, genRes.output).toBe(0);
    const trpcRouterPath = path.join(ws, 'trpc/router.ts');
    const origTrpc = readFileSync(trpcRouterPath, 'utf-8');
    writeFileSync(trpcRouterPath, origTrpc.replace(/getById/g, 'fetchById'));
    try {
      const staleCheck = runCli(['check'], ws);
      expect(staleCheck.status, staleCheck.output).toBe(3);

      const breakingDiff = runCli(['diff', '--fail-on-breaking'], ws);
      expect(breakingDiff.status, breakingDiff.output).toBe(4);
      expect(breakingDiff.output).toContain('BREAKING');
    } finally {
      writeFileSync(trpcRouterPath, origTrpc);
    }
  }, 90000);

  it('correctly classifies optionality, nullability, nested refs, scalars, enums, errors, protocol, and streams', () => {
    const before = baseIr();

    // 1. Optional input made required -> BREAKING (both); required made optional -> non-breaking (source)
    const afterOpt = structuredClone(before);
    const inFields = (afterOpt.types.T_UpdateInput as Extract<ContractIR['types'][string], { kind: 'object' }>).fields;
    inFields[1]!.optional = false; // nickname: optional -> required (BREAKING!)
    inFields[0]!.optional = true; // id: required -> optional (non-breaking on wire)
    const optDiff = diffIr(before, afterOpt);
    const madeReq = optDiff.find((e) => e.path === 'update#nickname' && e.kind === 'input-field-made-required');
    expect(madeReq?.breaking).toBe(true);
    expect(madeReq?.impact).toBe('both');
    const madeOpt = optDiff.find((e) => e.path === 'update#id');
    expect(madeOpt?.breaking).toBe(false);
    expect(madeOpt?.impact).toBe('source');

    // 2. Input nullability tightened (nullable: true -> false) -> BREAKING
    const afterInNull = structuredClone(before);
    (afterInNull.types.T_UpdateInput as Extract<ContractIR['types'][string], { kind: 'object' }>).fields[1]!.nullable = false;
    const inNullDiff = diffIr(before, afterInNull);
    expect(inNullDiff.some((e) => e.path === 'update#nickname' && e.breaking)).toBe(true);

    // 3. Output field made optional -> BREAKING
    const afterOutOpt = structuredClone(before);
    (afterOutOpt.types.T_UpdateOutput as Extract<ContractIR['types'][string], { kind: 'object' }>).fields[1]!.optional = true;
    const outOptDiff = diffIr(before, afterOutOpt);
    expect(outOptDiff.some((e) => e.path === 'update#tag' && e.breaking)).toBe(true);

    // 4. Nested $ref object field changed + enum value removed / added
    const afterNested = structuredClone(before);
    (afterNested.types.T_Role as Extract<ContractIR['types'][string], { kind: 'enum' }>).values = ['admin', 'guest'];
    const nestedDiff = diffIr(before, afterNested);
    expect(nestedDiff.some((e) => e.kind === 'enum-value-removed' && e.breaking)).toBe(true);
    expect(nestedDiff.some((e) => e.kind === 'enum-value-added' && !e.breaking)).toBe(true);

    // 5. Scalar input changed (string -> number) -> BREAKING
    const afterScalar = structuredClone(before);
    afterScalar.procedures.scalar!.input = 'number';
    const scalarDiff = diffIr(before, afterScalar);
    expect(scalarDiff.some((e) => e.path === 'scalar' && e.kind === 'input-type-changed' && e.breaking)).toBe(true);

    // 6. Typed error data changed -> BREAKING
    const afterErr = structuredClone(before);
    (afterErr.types.T_ErrData as Extract<ContractIR['types'][string], { kind: 'object' }>).fields[0]!.type = 'number';
    const errDiff = diffIr(before, afterErr);
    expect(errDiff.some((e) => e.path === 'update' && e.breaking && /error/i.test(e.kind))).toBe(true);

    // 7. Protocol transformer changed (superjson -> json) -> BREAKING (wire)
    const afterProto = structuredClone(before);
    afterProto.protocol.transformer = 'json';
    const protoDiff = diffIr(before, afterProto);
    expect(protoDiff.some((e) => e.breaking && e.impact === 'wire' && /protocol/i.test(e.kind))).toBe(true);

    // 8. Stream item changed & supportsLastEventId removed -> BREAKING
    const afterStream = structuredClone(before);
    (afterStream.types.T_Tick as Extract<ContractIR['types'][string], { kind: 'object' }>).fields[0]!.type = 'string';
    afterStream.procedures.ticks!.meta.extra.supportsLastEventId = false;
    const streamDiff = diffIr(before, afterStream);
    expect(streamDiff.some((e) => e.path.startsWith('ticks') && e.breaking)).toBe(true);
    expect(streamDiff.some((e) => e.path === 'ticks' && /resume|lastEventId|stream/i.test(e.detail) && e.breaking)).toBe(true);
  });
});
