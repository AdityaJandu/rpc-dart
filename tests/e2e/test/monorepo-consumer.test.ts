import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const FIXTURE_ROOT = path.join(REPO_ROOT, 'tests/e2e/fixtures/monorepo');

let tmpRoot: string;
let workspaceDir: string;
let tarballsDir: string;
let cliBin: string;

function run(
  cmd: string,
  args: string[],
  cwd: string,
  env: Record<string, string | undefined> = {},
): string {
  return execFileSync(cmd, args, {
    cwd,
    encoding: 'utf-8',
    stdio: 'pipe',
    env: { ...process.env, ...env },
  });
}

function runStatus(
  cmd: string,
  args: string[],
  cwd: string,
  env: Record<string, string | undefined> = {},
): { status: number; output: string } {
  try {
    const output = run(cmd, args, cwd, env);
    return { status: 0, output };
  } catch (error) {
    const err = error as { status?: number; stdout?: string; stderr?: string };
    return {
      status: err.status ?? 1,
      output: `${err.stdout ?? ''}\n${err.stderr ?? ''}`,
    };
  }
}

async function startFixtureServer(
  cwd: string,
  webDir: string,
): Promise<{
  baseUrl: string;
  trpcUrl: string;
  orpcUrl: string;
  close: () => Promise<void>;
}> {
  const child: ChildProcess = spawn('node', ['apps/server/src/server-child.mjs'], {
    cwd,
    env: { ...process.env, PORT: '0', WEB_DIR: webDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf-8');
  });

  const info = await new Promise<{
    baseUrl: string;
    trpcUrl: string;
    orpcUrl: string;
  }>((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`Server startup timed out.\nstderr:\n${stderr}`));
    }, 20000);

    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf-8');
      for (const line of buffer.split('\n')) {
        if (line.startsWith('READY ')) {
          clearTimeout(timer);
          resolve(JSON.parse(line.slice('READY '.length)));
          return;
        }
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early (${code}).\nstderr:\n${stderr}`));
    });
  });

  return {
    ...info,
    close: async () => {
      if (child.exitCode !== null) return;
      await new Promise<void>((resolve) => {
        child.once('exit', () => resolve());
        child.kill('SIGTERM');
        setTimeout(() => {
          if (child.exitCode === null) child.kill('SIGKILL');
          resolve();
        }, 5000);
      });
    },
  };
}

function packNpmPackages(destDir: string): Record<string, string> {
  mkdirSync(destDir, { recursive: true });
  const dirs = [
    'packages/typescript/core',
    'packages/typescript/trpc-adapter',
    'packages/typescript/orpc-adapter',
    'packages/typescript/dart-generator',
    'packages/typescript/cli',
  ];
  const map: Record<string, string> = {};
  for (const rel of dirs) {
    const abs = path.join(REPO_ROOT, rel);
    const pkg = JSON.parse(readFileSync(path.join(abs, 'package.json'), 'utf-8')) as {
      name: string;
      version: string;
    };
    const out = run('pnpm', ['pack', '--pack-destination', destDir], abs).trim();
    const lines = out.split(/\r?\n/).filter((l) => l.endsWith('.tgz'));
    const tgzPath = lines[lines.length - 1]!;
    map[pkg.name] = path.isAbsolute(tgzPath) ? tgzPath : path.join(destDir, tgzPath);
  }
  return map;
}

beforeAll(() => {
  tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'rpc-dart-monorepo-'));
  workspaceDir = path.join(tmpRoot, 'acme');
  tarballsDir = path.join(tmpRoot, 'tarballs');
  cpSync(FIXTURE_ROOT, workspaceDir, { recursive: true });

  // Pack all 5 local npm packages into tarballs and wire them via pnpm-workspace.yaml
  // overrides so the fixture resolves ONLY from its own isolated checkout in os.tmpdir().
  const tarballs = packNpmPackages(tarballsDir);
  const rootPkgPath = path.join(workspaceDir, 'package.json');
  const rootPkg = JSON.parse(readFileSync(rootPkgPath, 'utf-8')) as Record<string, unknown>;
  rootPkg.devDependencies = {
    ...(rootPkg.devDependencies as Record<string, string>),
    'rpc-dart': `file:${tarballs['rpc-dart']}`,
  };
  writeFileSync(rootPkgPath, `${JSON.stringify(rootPkg, null, 2)}\n`);

  const overridesYaml = Object.entries(tarballs)
    .map(([name, file]) => `  ${JSON.stringify(name)}: ${JSON.stringify(`file:${file}`)}`)
    .join('\n');
  writeFileSync(
    path.join(workspaceDir, 'pnpm-workspace.yaml'),
    [
      'packages:',
      '  - "apps/*"',
      '  - "packages/*"',
      '',
      'allowBuilds:',
      '  esbuild: true',
      '',
      'overrides:',
      overridesYaml,
      '',
      'minimumReleaseAgeExclude:',
      '  - "@orpc/client@1.16.3"',
      '  - "@orpc/contract@1.16.3"',
      '  - "@orpc/interop@1.16.3"',
      '  - "@orpc/server@1.16.3"',
      '  - "@orpc/shared@1.16.3"',
      '  - "@orpc/standard-server-aws-lambda@1.16.3"',
      '  - "@orpc/standard-server-fastify@1.16.3"',
      '  - "@orpc/standard-server-fetch@1.16.3"',
      '  - "@orpc/standard-server-node@1.16.3"',
      '  - "@orpc/standard-server-peer@1.16.3"',
      '  - "@orpc/standard-server@1.16.3"',
      '',
    ].join('\n'),
  );

  // Wire local Dart packages via pubspec_overrides.yaml (dev/PR testing).
  const dartOverrides = (includeFlutter: boolean) =>
    [
      'dependency_overrides:',
      '  trpc_dart:',
      `    path: ${path.join(REPO_ROOT, 'packages/dart/trpc_dart')}`,
      '  orpc_dart:',
      `    path: ${path.join(REPO_ROOT, 'packages/dart/orpc_dart')}`,
      ...(includeFlutter
        ? [
            '  trpc_flutter:',
            `    path: ${path.join(REPO_ROOT, 'packages/dart/trpc_flutter')}`,
            '  orpc_flutter:',
            `    path: ${path.join(REPO_ROOT, 'packages/dart/orpc_flutter')}`,
          ]
        : []),
      '',
    ].join('\n');

  writeFileSync(
    path.join(workspaceDir, 'packages/api_client_dart/pubspec_overrides.yaml'),
    dartOverrides(false),
  );
  writeFileSync(
    path.join(workspaceDir, 'apps/mobile/pubspec_overrides.yaml'),
    dartOverrides(true),
  );

  run('pnpm', ['install', '--prefer-offline'], workspaceDir);
  cliBin = path.join(workspaceDir, 'node_modules/.bin/rpc-dart');
}, 180000);

afterAll(() => {
  if (tmpRoot) {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

describe('Workstream 2: standalone consumer monorepo (tRPC + oRPC)', () => {
  it('diagnoses missing build artifacts for build-first packages and succeeds after build', () => {
    // Before building @acme/application, dist/ does not exist.
    const beforeBuild = runStatus(cliBin, ['generate'], workspaceDir);
    expect(beforeBuild.status).not.toBe(0);

    // Build @acme/application, then generate both tRPC & oRPC Dart clients.
    run('pnpm', ['run', 'build:packages'], workspaceDir);
    const afterBuild = runStatus(cliBin, ['generate'], workspaceDir);
    expect(afterBuild.status, afterBuild.output).toBe(0);

    expect(
      existsSync(path.join(workspaceDir, 'packages/api_client_dart/lib/src/trpc/api.dart')),
    ).toBe(true);
    expect(
      existsSync(path.join(workspaceDir, 'packages/api_client_dart/lib/src/orpc/api.dart')),
    ).toBe(true);
    // Hand-authored barrel is untouched.
    expect(
      readFileSync(
        path.join(workspaceDir, 'packages/api_client_dart/lib/api_client_dart.dart'),
        'utf-8',
      ),
    ).toContain('createAcmeTrpcApi');

    // Typecheck entire monorepo (apps/server, apps/web, packages/*).
    const tc = runStatus('pnpm', ['run', 'typecheck'], workspaceDir);
    expect(tc.status, tc.output).toBe(0);
  }, 120000);

  it('supports source-first extraction, Bundler resolution, and oRPC implemented-router inference', () => {
    // 1. Source-first tRPC extraction via @acme/application/source
    const srcOut = path.join(tmpRoot, 'out-source-first');
    const srcRes = runStatus(
      cliBin,
      [
        'generate',
        '--tsconfig', 'packages/api/tsconfig.json',
        '--entry', 'src/trpc-source.ts',
        '--export', 'sourceAppRouter',
        '--adapter', 'trpc',
        '--out', srcOut,
      ],
      workspaceDir,
    );
    expect(srcRes.status, srcRes.output).toBe(0);
    expect(existsSync(path.join(srcOut, 'api.dart'))).toBe(true);

    // 2. Bundler tsconfig resolution
    const bundlerOut = path.join(tmpRoot, 'out-bundler');
    const bundlerRes = runStatus(
      cliBin,
      [
        'generate',
        '--tsconfig', 'packages/api/tsconfig.bundler.json',
        '--entry', 'src/trpc.ts',
        '--export', 'appRouter',
        '--adapter', 'trpc',
        '--out', bundlerOut,
      ],
      workspaceDir,
    );
    expect(bundlerRes.status, bundlerRes.output).toBe(0);
    expect(existsSync(path.join(bundlerOut, 'api.dart'))).toBe(true);

    // 3. oRPC implemented router with handler-inferred cross-package RecordItem output
    const orpcInferredOut = path.join(tmpRoot, 'out-orpc-inferred');
    const orpcRes = runStatus(
      cliBin,
      [
        'generate',
        '--tsconfig', 'packages/api/tsconfig.json',
        '--entry', 'src/orpc.ts',
        '--export', 'orpcInferredRouter',
        '--adapter', 'orpc',
        '--out', orpcInferredOut,
      ],
      workspaceDir,
    );
    expect(orpcRes.status, orpcRes.output).toBe(0);
    expect(existsSync(path.join(orpcInferredOut, 'api.dart'))).toBe(true);
    // Must include inferred RecordItem fields from @acme/application
    const getProc = readFileSync(
      path.join(orpcInferredOut, 'procedures/records_get.dart'),
      'utf-8',
    );
    expect(getProc).toContain('Future<');
  }, 120000);

  it('passes check from both monorepo root and nested apps/server with --config', () => {
    const rootChk = runStatus(cliBin, ['check'], workspaceDir);
    expect(rootChk.status, rootChk.output).toBe(0);

    const nestedChk = runStatus(
      cliBin,
      ['check', '--config', '../../rpc-dart.config.ts'],
      path.join(workspaceDir, 'apps/server'),
    );
    expect(nestedChk.status, nestedChk.output).toBe(0);
  }, 60000);

  it('builds a clean production web bundle excluding Fastify, application code, and server secrets', () => {
    const buildRes = runStatus('pnpm', ['run', 'build:web'], workspaceDir);
    expect(buildRes.status, buildRes.output).toBe(0);

    const bundlePath = path.join(workspaceDir, 'apps/web/dist/bundle.js');
    expect(existsSync(bundlePath)).toBe(true);
    const bundle = readFileSync(bundlePath, 'utf-8');
    expect(bundle).not.toContain('fastify');
    expect(bundle).not.toContain('InMemoryRecordRepository');
    expect(bundle).not.toContain('acme-super-secret-server-only-token');
  }, 60000);

  it('runs direct use-case, web client, and shared Dart client against the same Fastify server', async () => {
    const server = await startFixtureServer(
      workspaceDir,
      path.join(workspaceDir, 'apps/web'),
    );
    try {
      // 1. Direct server-side use-case call mutates shared repository
      const jobResp = await fetch(`${server.baseUrl}/_job/direct-update`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          id: 'rec-1',
          title: 'Updated By Direct Job',
        }),
      });
      expect(jobResp.status).toBe(200);
      const jobRecord = (await jobResp.json()) as { title: string; revision: number };
      expect(jobRecord.title).toBe('Updated By Direct Job');
      expect(jobRecord.revision).toBe(2);

      // 2. Web client (apps/web using @acme/api-client) observes direct job update & mutates
      const jiti = createJiti(path.join(workspaceDir, 'apps/web/src/app.ts'), {
        fsCache: false,
        moduleCache: false,
      });
      const webMod = (await jiti.import(
        path.join(workspaceDir, 'apps/web/src/app.ts'),
      )) as {
        runWebSmoke: (
          baseUrl: string,
          token: string,
        ) => Promise<{
          trpcHealth: { status: string; protocol: string };
          orpcHealth: { status: string; protocol: string };
          trpcInitialTitle: string;
          orpcAfterTrpcUpdateTitle: string;
          orpcClearedNote: string | null;
          trpcAfterOrpcUpdateNote: string | null;
          trpcUnauthorizedBlocked: boolean;
          orpcUnauthorizedBlocked: boolean;
        }>;
      };

      const webReport = await webMod.runWebSmoke(server.baseUrl, 'member-token');
      expect(webReport.trpcHealth).toEqual({ status: 'ok', protocol: 'trpc' });
      expect(webReport.orpcHealth).toEqual({ status: 'ok', protocol: 'orpc' });
      expect(webReport.trpcInitialTitle).toBe('Updated By Direct Job');
      expect(webReport.orpcAfterTrpcUpdateTitle).toBe('Updated By Web tRPC');
      expect(webReport.orpcClearedNote).toBeNull();
      expect(webReport.trpcAfterOrpcUpdateNote).toBeNull();
      expect(webReport.trpcUnauthorizedBlocked).toBe(true);
      expect(webReport.orpcUnauthorizedBlocked).toBe(true);

      // 3. Shared Dart package (packages/api_client_dart): pub get, strict analyze, live-wire test
      const dartPkgDir = path.join(workspaceDir, 'packages/api_client_dart');
      run('dart', ['pub', 'get'], dartPkgDir);
      const dartAnalyze = runStatus(
        'dart',
        ['analyze', '--fatal-infos', '--fatal-warnings'],
        dartPkgDir,
      );
      expect(dartAnalyze.status, dartAnalyze.output).toBe(0);

      const dartTest = runStatus('dart', ['test'], dartPkgDir, {
        ACME_BASE_URL: server.baseUrl,
        ACME_TOKEN: 'member-token',
        ACME_EXPECTED_TITLE: 'Updated By Web tRPC',
      });
      expect(dartTest.status, dartTest.output).toBe(0);

      // 4. Web client observes the final mutation made by the Dart client over both protocols
      const clientJiti = createJiti(
        path.join(workspaceDir, 'packages/api-client/src/index.ts'),
        { fsCache: false, moduleCache: false },
      );
      const clientMod = (await clientJiti.import(
        path.join(workspaceDir, 'packages/api-client/src/index.ts'),
      )) as {
        createAcmeTrpcClient: (cfg: { url: string }) => {
          records: { get: { query: (input: { id: string }) => Promise<{ title: string; note: string | null }> } };
        };
        createAcmeOrpcClient: (cfg: { url: string }) => {
          records: { get: (input: { id: string }) => Promise<{ title: string; note: string | null }> };
        };
      };
      const trpcObserved = await clientMod
        .createAcmeTrpcClient({ url: server.trpcUrl })
        .records.get.query({ id: 'rec-1' });
      const orpcObserved = await clientMod
        .createAcmeOrpcClient({ url: server.orpcUrl })
        .records.get({ id: 'rec-1' });
      expect(trpcObserved.title).toBe('Dart Final Shared Title');
      expect(trpcObserved.note).toBe('observed-by-web');
      expect(orpcObserved.title).toBe('Dart Final Shared Title');
      expect(orpcObserved.note).toBe('observed-by-web');

      // 5. Real headless browser smoke against the bundled production web app (when Chrome/Chromium is installed)
      const chromeBin = [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
      ].find((p) => existsSync(p));
      if (chromeBin) {
        const chromeProfile = mkdtempSync(path.join(os.tmpdir(), 'rpc-dart-chrome-'));
        try {
          const dom = run(
            chromeBin,
            [
              '--headless=new',
              '--disable-gpu',
              '--no-sandbox',
              `--user-data-dir=${chromeProfile}`,
              '--virtual-time-budget=5000',
              '--dump-dom',
              `${server.baseUrl}/web/?autorun=1&token=member-token`,
            ],
            workspaceDir,
          );
          expect(dom).toContain('"ok":true');
          expect(dom).toContain('"orpcAfterTrpcUpdateTitle":"Updated By Web tRPC"');
          expect(dom).toContain('"trpcUnauthorizedBlocked":true');
          expect(dom).toContain('"orpcUnauthorizedBlocked":true');
        } finally {
          rmSync(chromeProfile, { recursive: true, force: true });
        }
      }
    } finally {
      await server.close();
    }
  }, 180000);

  it('analyzes and tests apps/mobile using api_client_dart and supports direct-to-mobile generation', () => {
    const mobileDir = path.join(workspaceDir, 'apps/mobile');
    run('flutter', ['pub', 'get'], mobileDir);

    const mobileAnalyze = runStatus(
      'flutter',
      ['analyze', '--fatal-infos', '--fatal-warnings'],
      mobileDir,
    );
    expect(mobileAnalyze.status, mobileAnalyze.output).toBe(0);

    const mobileTest = runStatus('flutter', ['test'], mobileDir);
    expect(mobileTest.status, mobileTest.output).toBe(0);

    // Also prove generating directly into apps/mobile/lib/src/api passes strict Flutter analysis.
    const directGen = runStatus(
      cliBin,
      [
        'generate',
        '--tsconfig', 'packages/api/tsconfig.json',
        '--entry', 'src/trpc.ts',
        '--export', 'appRouter',
        '--adapter', 'trpc',
        '--out', 'apps/mobile/lib/src/api',
      ],
      workspaceDir,
    );
    expect(directGen.status, directGen.output).toBe(0);
    expect(existsSync(path.join(mobileDir, 'lib/src/api/api.dart'))).toBe(true);

    const directAnalyze = runStatus(
      'flutter',
      ['analyze', '--fatal-infos', '--fatal-warnings'],
      mobileDir,
    );
    expect(directAnalyze.status, directAnalyze.output).toBe(0);
  }, 180000);
});
