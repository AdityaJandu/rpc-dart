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
import { checkContract, diffContract, generate } from 'rpc-dart';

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

describe('Workstream 5: v0.3.0 -> v1.0.0 consumer upgrade verification', () => {
  it.each([
    {
      protocol: 'trpc' as const,
      fixture: TRPC_FIXTURE,
      exportName: 'appRouter',
      runtimeDep: 'trpc_dart',
      runtimePath: path.join(REPO_ROOT, 'packages/dart/trpc_dart'),
    },
    {
      protocol: 'orpc' as const,
      fixture: ORPC_FIXTURE,
      exportName: 'contractRouter',
      runtimeDep: 'orpc_dart',
      runtimePath: path.join(REPO_ROOT, 'packages/dart/orpc_dart'),
    },
  ])(
    'upgrades a v0.3.0 $protocol consumer without deleting handwritten files and keeps dart analyze green',
    async ({ protocol, fixture, exportName, runtimeDep, runtimePath }) => {
      const ws = makeScratch(`upgrade-${protocol}-`);
      cpSync(fixture, path.join(ws, 'backend'), { recursive: true });
      const mobileDir = path.join(ws, 'mobile');
      const apiDir = path.join(mobileDir, 'lib/src/api');
      mkdirSync(apiDir, { recursive: true });

      writeFileSync(
        path.join(mobileDir, 'pubspec.yaml'),
        [
          `name: upgrade_${protocol}_consumer`,
          'publish_to: none',
          'environment:',
          '  sdk: ">=3.6.0 <4.0.0"',
          'dependencies:',
          `  ${runtimeDep}:`,
          `    path: ${runtimePath}`,
          'dependency_overrides:',
          '  trpc_dart:',
          `    path: ${path.join(REPO_ROOT, 'packages/dart/trpc_dart')}`,
          '  orpc_dart:',
          `    path: ${path.join(REPO_ROOT, 'packages/dart/orpc_dart')}`,
          '',
        ].join('\n'),
      );

      // v0.3.0-style config living inside backend/ with relative dart.outDir
      writeFileSync(
        path.join(ws, 'backend/rpc-dart.config.json'),
        JSON.stringify(
          {
            tsconfig: 'tsconfig.json',
            entry: 'router.ts',
            exportName,
            adapter: protocol,
            dart: { outDir: '../mobile/lib/src/api' },
          },
          null,
          2,
        ),
      );

      // Hand-authored file sitting right next to generated files in lib/src/api
      const handAuthored = path.join(apiDir, 'client_factory.dart');
      writeFileSync(handAuthored, '// hand-authored helper\nconst int clientVersion = 1;\n');

      // Seed initial bindings + simulate a committed v0.3.0 manifest from before upgrade
      const opts = {
        tsconfigPath: path.join(ws, 'backend/tsconfig.json'),
        entryFile: 'router.ts',
        exportName,
        adapter: protocol,
        outDir: apiDir,
      };
      await generate(opts);
      const manifestPath = path.join(apiDir, 'generated.rpc-dart.json');
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as {
        generatorVersion: string;
      };
      manifest.generatorVersion = '0.3.0-old';
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

      // Step 1: check flags the generator upgrade cleanly (exit 3) from repo root via --config!
      const preCheck = runCli(['check', '--config', 'backend/rpc-dart.config.json'], ws);
      expect(preCheck.status, preCheck.output).toBe(3);
      expect(preCheck.output).toMatch(/generator version/i);

      // Step 2: documented repair step (`rpc-dart generate --force`) succeeds from root via --config
      const regen = runCli(['generate', '--force', '--config', 'backend/rpc-dart.config.json'], ws);
      expect(regen.status, regen.output).toBe(0);

      // Hand-authored file is preserved untouched!
      expect(existsSync(handAuthored)).toBe(true);
      expect(readFileSync(handAuthored, 'utf-8')).toContain('clientVersion = 1');

      // Step 3: post-upgrade check passes from BOTH workspace root and backend/
      expect(runCli(['check', '--config', 'backend/rpc-dart.config.json'], ws).status).toBe(0);
      expect(runCli(['check'], path.join(ws, 'backend')).status).toBe(0);

      // Step 4: Dart strict analysis passes on the upgraded bindings
      execFileSync('dart', ['pub', 'get'], { cwd: mobileDir, stdio: 'pipe' });
      const analyze = execFileSync(
        'dart',
        ['analyze', '--fatal-infos', '--fatal-warnings'],
        { cwd: mobileDir, encoding: 'utf-8', stdio: 'pipe' },
      );
      expect(analyze).toContain('No issues found');
    },
    120000,
  );

  it('keeps older generated clients wire-compatible with backwards-compatible server additions', async () => {
    const ws = makeScratch('compat-older-client-');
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

    const routerPath = path.join(ws, 'api/router.ts');
    writeFileSync(
      routerPath,
      `import { initTRPC } from '@trpc/server';
import { z } from 'zod';
const t = initTRPC.create();
export const appRouter = t.router({
  item: t.procedure
    .input(z.object({ id: z.string() }))
    .query(() => ({
      id: '1',
      status: 'active' as 'active' | 'archived',
    })),
});
`,
    );

    const clientDir = path.join(ws, 'old_client');
    const apiDir = path.join(clientDir, 'lib/src/api');
    const opts = {
      tsconfigPath: path.join(ws, 'api/tsconfig.json'),
      entryFile: 'router.ts',
      exportName: 'appRouter',
      adapter: 'trpc' as const,
      transformer: 'json' as const,
      outDir: apiDir,
    };

    // Generate "older released mobile client" bindings and record baseline snapshot
    await generate(opts);
    const baselinePath = path.join(ws, 'ir.snapshot.json');
    await diffContract({ ...opts, baselinePath, updateBaseline: true });

    // Server makes backwards-compatible additions: new enum value, new output field, optional input field
    writeFileSync(
      routerPath,
      `import { initTRPC } from '@trpc/server';
import { z } from 'zod';
const t = initTRPC.create();
export const appRouter = t.router({
  item: t.procedure
    .input(z.object({ id: z.string(), includeAudit: z.boolean().optional() }))
    .query(() => ({
      id: '1',
      status: 'pending' as 'active' | 'archived' | 'pending',
      extraServerField: 'ignored-by-older-clients',
    })),
});
`,
    );

    // 1. Contract diff confirms ZERO breaking changes
    const diff = await diffContract({ ...opts, baselinePath });
    expect(diff.hasBreaking, JSON.stringify(diff.entries)).toBe(false);

    // 2. Older generated Dart client decodes the newer server payload (extra field ignored, new enum -> $unknown)
    writeFileSync(
      path.join(clientDir, 'pubspec.yaml'),
      [
        'name: old_client',
        'publish_to: none',
        'environment:',
        '  sdk: ">=3.6.0 <4.0.0"',
        'dependencies:',
        '  trpc_dart:',
        `    path: ${path.join(REPO_ROOT, 'packages/dart/trpc_dart')}`,
        '',
      ].join('\n'),
    );
    writeFileSync(
      path.join(clientDir, 'bin_check.dart'),
      `import 'lib/src/api/api.dart';

void main() {
  final decoded = ItemOutput.fromJson(<String, Object?>{
    'id': '1',
    'status': 'pending',
    'extraServerField': 'ignored-by-older-clients',
  });
  if (decoded.id != '1') throw StateError('bad id');
  if (decoded.status != ItemOutputStatus.\$unknown) {
    throw StateError('expected unknown sentinel, got \${decoded.status}');
  }
  print('BACKWARDS_COMPAT_OK');
}
`,
    );
    execFileSync('dart', ['pub', 'get'], { cwd: clientDir, stdio: 'pipe' });
    const out = execFileSync('dart', ['run', 'bin_check.dart'], {
      cwd: clientDir,
      encoding: 'utf-8',
      stdio: 'pipe',
    });
    expect(out).toContain('BACKWARDS_COMPAT_OK');

    // 3. checkContract confirms old bindings are now out of date relative to new router
    const check = await checkContract(opts);
    expect(check.ok).toBe(false);
  }, 120000);
});
