# Migrating from v0.3.0 to v1.0.0

Everything you need to upgrade an existing v0.3.0 tRPC or oRPC consumer to v1.0.0 cleanly.

← Previous: Monorepo & CI | Next: CLI reference →

## 1. Upgrade npm and pub packages in lockstep

Update the CLI and Dart/Flutter runtime packages together so generator metadata and runtime APIs stay aligned:

```bash
# Backend / monorepo root
pnpm add -D rpc-dart@^1.0.0
```

```yaml
# Flutter / Dart pubspec.yaml
dependencies:
  # tRPC projects:
  trpc_dart: ^1.0.0
  trpc_flutter: ^1.0.0
  # oRPC projects:
  orpc_dart: ^1.0.0
  orpc_flutter: ^1.0.0
```

```bash
flutter pub get   # or: dart pub get
```

## 2. Regenerate committed bindings

In v1.0.0, `rpc-dart check` detects generator version upgrades (`manifest.generatorVersion` mismatch) and exits `3` until bindings are regenerated. Run:

```bash
npx rpc-dart generate --force
npx rpc-dart check
```

Hand-authored files (such as `lib/api_client_dart.dart` or custom helper files next to generated bindings) are never listed in `generated.rpc-dart.json` and are preserved untouched.

## 3. Intentional v1.0.0 behavior changes

### Config-relative path resolution

All paths declared inside `rpc-dart.config.ts` or `rpc-dart.config.json` (`tsconfig`, `entry`, `dart.outDir`, `dart.packagePath`, and `baseline`) now resolve relative to the **config file's directory**, regardless of the caller's working directory.

- **If you ran commands from the config directory** (the standard single-project setup): no change required.
- **If you previously passed `--config path/to/rpc-dart.config.json` from a parent directory** and wrote `dart.outDir` relative to that parent directory instead of the config directory: update `dart.outDir` and `dart.packagePath` in the config file to be relative to the config file itself.
- **Explicit CLI flags** (`--out`, `--baseline`, `--dart-package`, `--tsconfig`, `--entry`) still resolve relative to the caller's current working directory (`cwd`).

### Multi-target `diff` snapshots

In v0.3.0, multi-target `projects` configs overwrote a single `ir.snapshot.json`. In v1.0.0:

- Single-target configs keep the existing `ir.snapshot.json` default.
- Multi-target configs derive one snapshot per target (`ir.snapshot.<name>.json`, or `baseline` configured per project). Re-run `npx rpc-dart diff --update-baseline` once and commit the per-target snapshot files.

### Stricter `diff` compatibility checks

`rpc-dart diff` now catches changes that v0.3.0 missed:
- Optional input fields made required (`optional -> required`) are now properly flagged as `BREAKING` (and `required -> optional` is non-breaking on the wire).
- Nested `$ref` object and enum changes, scalar input changes, typed error data changes, protocol/transformer changes, and subscription `supportsLastEventId` removals are all detected.
- Each diff entry reports its compatibility impact (`[source]`, `[wire]`, `[both]`, or `[none]`).

### Shared oRPC error codes across procedures

When multiple oRPC procedures declare the same error code (for example `RECORD_NOT_FOUND` on both `records.get` and `records.update`), v1.0.0 scopes each generated sealed error variant class to its procedure's error union (e.g. `RecordsGetErrorRECORDNOTFOUND` and `RecordsUpdateErrorRECORDNOTFOUND`) instead of emitting duplicate class names. If a call site previously referenced a deduplicated variant name from another procedure, update it to the procedure's own error variant class.

### Strict Dart lint compliance

Generated Dart now emits `@override` on generated `watch(...)` methods and curly braces on single-line `toJson()` branches so generated trees pass `dart analyze --fatal-infos --fatal-warnings` under default `package:lints/recommended.yaml`.

### Duplicate / overlapping targets rejected

Multi-project configs whose `dart.outDir` directories overlap (same directory or nested inside each other) or share the same `baseline` path now fail fast with a configuration error.

## 4. Verify your upgrade

```bash
npx rpc-dart doctor
npx rpc-dart check
dart analyze --fatal-infos --fatal-warnings
```

← Previous: Monorepo & CI | Next: CLI reference →
