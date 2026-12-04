# Changelog

## 1.0.0

- First stable release (`1.0.0` lockstep across all 9 npm and pub.dev packages) with end-to-end monorepo hardening for tRPC v11 and oRPC.
- **Config-relative path resolution:** `tsconfig`, `entry`, `dart.outDir`, `dart.packagePath`, and `baseline` declared in `rpc-dart.config.{ts,json}` always resolve relative to the config file directory across `generate`, `watch`, `check`, `diff`, `clean`, and `doctor`; explicit CLI flags resolve relative to `cwd`.
- **Conflicting target guards & safe writes:** Rejects duplicate/overlapping `dart.outDir` or `baseline` targets; validates manifest-owned paths stay inside `outDir` before deletion; serializes concurrent `generate` calls with unique temp files and a per-output lockfile.
- **Monorepo `watch` & `init`:** `watch` tracks imported workspace source files outside the API directory, queues saves arriving during extraction, avoids double extraction, and reports watcher errors. `init` discovers `apps/*` and `packages/*` Dart/Flutter targets, picks the nearest `tsconfig.json`, refuses to overwrite `.ts` or `.json` configs, and lists ambiguous candidates.
- **Consistent policies & version drift checks:** Fixed `checkContract` policy forwarding; `diff` and `doctor` forward `policies` and `transformer`; `check` detects `manifest.generatorVersion` upgrades cleanly.
- **Multi-target `diff` & structural compatibility fixes:** Multi-project configs automatically use per-target snapshots (`ir.snapshot.<name>.json` or configured `baseline`). Fixed inverted `optional -> required` input check, nested `$ref` dereferencing, scalar inputs, enums, input nullability, output optionality, typed errors, protocol/transformer changes, and subscription resume support, with explicit `impact` (`source` | `wire` | `both` | `none`).
- Packaged `CHANGELOG.md` and explicit `engines.node >= 20` metadata.

## 0.3.0

- New `adapter: 'trpc' | 'orpc' | 'auto'` target option and `--adapter` flag across `generate`, `watch`, `check`, `diff`, and `doctor`; `auto` (default) probes the export's router shape (`_def` vs `~orpc`) and dispatches to the matching adapter.
- `init` detects oRPC routers (`/contract` / `/server` imports) and records the adapter in the scaffolded config.
- Depends on the new `@rpc-dart/orpc-adapter` package.
- Synchronized v0.3.0 lockstep release.


## 0.2.0

- `generate` / `watch` now emit subscription bindings (`Stream<T> subscribe(...)`) extracted from tRPC v11 async generators, `tracked()` generators, and observables.
- `dart format` stays part of the emit pipeline (introduced in 0.1.4); subscription bindings are format-stable and byte-exact under `check`.
- Generator version bump to v0.2.0 matching monorepo lockstep.

## 0.1.4

- Ships the tsconfig-independent extractor: `generate` / `check` / `watch` / `diff` / `doctor` now work on any backend tsconfig, including `Node16` / `NodeNext` resolution with `verbatimModuleSyntax` and build/lint flags like `noUnusedLocals` or `rootDir` set.
- `generate` (and `watch`) now run `dart format` over the emitted tree when a Dart SDK is available and record post-format content hashes, so generated output is stable under `dart format --set-exit-if-changed` and `rpc-dart check` stays exact on formatted trees. Best-effort: without a Dart SDK the raw emitter bytes are kept, still self-consistent.
- Generator version bump to v0.1.4 matching monorepo lockstep.

## 0.1.3

- Flagship npm README with full CLI command reference and configuration options.
- Generator version bump to v0.1.3 matching monorepo lockstep.

## 0.1.2

- Idempotent OIDC release pipeline and lockstep v0.1.2 package release.

## 0.1.1

- Align repository metadata and packaging rules for automated OIDC publishing.

## 0.1.0

- Initial release.
