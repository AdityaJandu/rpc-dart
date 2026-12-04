#!/usr/bin/env node
import {
  checkContract,
  cleanGenerated,
  ConfigNotFoundError,
  diffContract,
  doctorChecks,
  generate,
  initWorkspace,
  resolveTargets,
  WatchSession,
} from '../dist/index.js';

const args = process.argv.slice(2);
const command = args[0];

function flag(name) {
  const index = args.indexOf(`--${name}`);
  if (index === -1) return undefined;
  return args[index + 1];
}

function hasFlag(name) {
  return args.includes(`--${name}`);
}

function flagsObject() {
  return {
    config: flag('config'),
    tsconfig: flag('tsconfig'),
    entry: flag('entry'),
    exportName: flag('export'),
    out: flag('out'),
    transformer: flag('transformer'),
    adapter: flag('adapter'),
    baseline: flag('baseline'),
    dartPackage: flag('dart-package'),
  };
}

function policiesFrom(target) {
  return target.policies ?? { unserializablePolicy: 'error' };
}

async function main() {
  const cwd = process.cwd();

  switch (command) {
    case 'generate': {
      const targets = await resolveTargets(cwd, flagsObject());
      for (const target of targets) {
        const result = await generate({
          tsconfigPath: target.tsconfigPath,
          entryFile: target.entry,
          exportName: target.exportName,
          outDir: target.outDir,
          adapter: target.adapter,
          transformer: target.transformer,
          policies: policiesFrom(target),
          force: hasFlag('force'),
        });
        const label = target.name ? ` [${target.name}]` : '';
        console.log(
          result.wrote
            ? `wrote${label} ${result.files.length} files (contract ${result.hash.slice(0, 15)})`
            : `contract unchanged${label}, no writes (${result.hash.slice(0, 15)})`,
        );
      }
      return;
    }
    case 'watch': {
      const targets = await resolveTargets(cwd, flagsObject());
      for (const target of targets) {
        const label = target.name ? `[${target.name}] ` : '';
        const session = new WatchSession({
          tsconfigPath: target.tsconfigPath,
          entryFile: target.entry,
          exportName: target.exportName,
          outDir: target.outDir,
          adapter: target.adapter,
          transformer: target.transformer,
          policies: policiesFrom(target),
          debounceMs: Number(flag('debounce-ms') ?? 300),
          onCycle: (cycle) =>
            console.log(
              cycle.changed
                ? `[watch] ${label}re-emitted ${cycle.written} files in ${cycle.durationMs}ms (${cycle.hash.slice(0, 15)})`
                : `[watch] ${label}contract unchanged in ${cycle.durationMs}ms`,
            ),
          onError: (error) => console.error(`[watch] ${label}transient error: ${error.message}`),
        });
        session.start();
      }
      console.log('[watch] started - press Ctrl+C to stop');
      return;
    }
    case 'check': {
      const targets = await resolveTargets(cwd, flagsObject());
      let drift = false;
      for (const target of targets) {
        const label = target.name ? ` [${target.name}]` : '';
        const result = await checkContract({
          tsconfigPath: target.tsconfigPath,
          entryFile: target.entry,
          exportName: target.exportName,
          outDir: target.outDir,
          adapter: target.adapter,
          transformer: target.transformer,
          policies: policiesFrom(target),
        });
        if (result.ok) {
          console.log(`check${label}: generated bindings are up to date`);
        } else {
          drift = true;
          console.error(`check${label}: drift detected`);
          for (const problem of result.problems) {
            console.error(`  - ${problem}`);
          }
        }
      }
      if (drift) process.exitCode = 3;
      return;
    }
    case 'diff': {
      const targets = await resolveTargets(cwd, flagsObject());
      let anyBreaking = false;
      for (const target of targets) {
        const label = target.name ? `[${target.name}] ` : '';
        const result = await diffContract({
          tsconfigPath: target.tsconfigPath,
          entryFile: target.entry,
          exportName: target.exportName,
          adapter: target.adapter,
          transformer: target.transformer,
          policies: policiesFrom(target),
          baselinePath: target.baselinePath,
          updateBaseline: hasFlag('update-baseline'),
        });
        for (const entry of result.entries) {
          const impact = entry.impact ? ` [${entry.impact}]` : '';
          console.log(
            `${entry.breaking ? 'BREAKING' : 'ok      '}  ${label}${entry.kind}${impact}  ${entry.path}  ${entry.detail}`,
          );
        }
        console.log(
          `diff ${label}(${target.baselinePath}): ${result.breakingCount} breaking, ${result.nonBreakingCount} non-breaking`,
        );
        if (result.hasBreaking) anyBreaking = true;
      }
      if (anyBreaking && hasFlag('fail-on-breaking')) {
        process.exitCode = 4;
      }
      return;
    }
    case 'clean': {
      const targets = await resolveTargets(cwd, flagsObject());
      for (const target of targets) {
        const label = target.name ? ` [${target.name}]` : '';
        const result = cleanGenerated(target.outDir);
        console.log(`clean${label}: removed ${result.removed.length} owned files`);
      }
      return;
    }
    case 'doctor': {
      const targets = await resolveTargets(cwd, flagsObject());
      for (const target of targets) {
        const label = target.name ? `[${target.name}] ` : '';
        const checks = await doctorChecks({
          tsconfigPath: target.tsconfigPath,
          entryFile: target.entry,
          exportName: target.exportName,
          adapter: target.adapter,
          transformer: target.transformer,
          policies: policiesFrom(target),
          dartPackagePath: target.dartPackagePath,
        });
        let failing = false;
        for (const check of checks) {
          console.log(`${check.status.toUpperCase().padEnd(5)} ${label}${check.name}: ${check.detail}`);
          if (check.status === 'fail') failing = true;
        }
        if (failing) process.exitCode = 5;
      }
      return;
    }
    case 'init': {
      const result = await initWorkspace(cwd, { flutterDirs: [] });
      console.log(`init: wrote ${result.configPath}`);
      if (result.config.tsconfig) {
        console.log(`  tsconfig: ${result.config.tsconfig}`);
      }
      console.log(`  entry: ${result.config.entry}`);
      console.log(`  exportName: ${result.config.exportName}`);
      console.log(`  dart.outDir: ${result.config.dart.outDir}`);
      if (result.detected.routerCandidates.length > 1) {
        console.log('  note: multiple router candidates detected (selected first):');
        for (const candidate of result.detected.routerCandidates) {
          console.log(`    - ${candidate}`);
        }
      }
      if (result.detected.flutterDirs.length > 1) {
        console.log('  note: multiple Dart/Flutter targets detected (selected first):');
        for (const dir of result.detected.flutterDirs) {
          console.log(`    - ${dir}`);
        }
      }
      return;
    }
    default:
      console.error(`rpc-dart: unknown command "${command ?? ''}"`);
      console.error('commands: generate | watch | check | diff | clean | doctor | init');
      process.exitCode = 2;
  }
}

main().catch((error) => {
  if (error instanceof ConfigNotFoundError) {
    console.error(`rpc-dart: ${error.message}`);
    process.exitCode = 2;
  } else {
    console.error(`rpc-dart: ${error.message}`);
    process.exitCode = 1;
  }
});
