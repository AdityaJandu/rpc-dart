# CLI reference

All 7 commands, every flag, path resolution rules, the config schema, and exit codes.

← Previous: Monorepo & CI | Next: Dart runtime API →

## Commands

### generate

Extracts the router and writes Dart bindings. Hash- and generator-version-gated: writes only when the contract, generator version, or disk file presence changed; deletes stale owned files via the manifest using atomic temp-file writes and a per-output directory lock.

```bash
rpc-dart generate                    # zero flags: uses rpc-dart.config.json (or .ts)
rpc-dart generate --config packages/api/rpc-dart.config.ts
rpc-dart generate --out ../mobile/lib/src/api   # flags override config values
rpc-dart generate --force            # rewrite even when the hash is unchanged
```

If `dart` is available on `PATH`, `generate` formats emitted `.dart` files before recording SHA-256 hashes in `generated.rpc-dart.json`. If `dart` is unavailable, raw emitter bytes are written and hashed so output stays self-consistent with `check`; run `rpc-dart generate --force` on a machine with Dart before committing.

### watch

Incremental mode: watches `entry`, `tsconfig`, and all imported non-`node_modules` workspace directories discovered by the TypeScript program. Saves during an active run trigger one final pass instead of being dropped. Transient TypeScript errors report diagnostics without touching last-good files and recover automatically once fixed.

```bash
rpc-dart watch [--debounce-ms 300]
```

Restart `watch` after editing `rpc-dart.config.*`, `tsconfig.json`, or `package.json` exports/dependencies.

### check

Non-destructive CI gate. Re-extracts the contract and verifies:
1. `generated.rpc-dart.json` exists and matches the current contract `irHash`.
2. `manifest.generatorVersion` matches the running CLI version (catches generator upgrades).
3. Every manifest-owned file stays inside `outDir`, exists on disk, and matches its SHA-256 digest.

Exits `3` on any drift. Repair with `rpc-dart generate` (or `rpc-dart generate --force` after a CLI upgrade).

```bash
rpc-dart check
rpc-dart check --config path/to/rpc-dart.config.ts
```

### diff

Compares the current contract against a committed IR snapshot and categorizes every change with its compatibility impact:

- `[both]`: breaks both generated Dart source and older clients on the wire.
- `[wire]`: breaks older clients on the wire (e.g. changing `transformer` from `superjson` to `json` or removing subscription `lastEventId` resume).
- `[source]`: breaks generated Dart call sites on regeneration while remaining wire-compatible for older clients (e.g. adding an enum value or making a required input optional).
- `[none]`: strictly additive (new procedure, optional input field, new output field).

```bash
rpc-dart diff --update-baseline                # write snapshot(s)
rpc-dart diff --fail-on-breaking               # exit 4 on breaking changes
rpc-dart diff --baseline ir.snapshot.json      # explicit baseline path
```

In multi-project configs, each target automatically gets its own snapshot (`ir.snapshot.<name>.json`, or `baseline` per project) so updating one target never overwrites another.

**Structural diff scope:** `diff` compares the extracted static type contract, procedure kinds, typed errors, stream metadata, and protocol settings. Runtime-only validation changes that do not alter the TypeScript type (such as tightening `.min(3)` to `.min(8)` or adding a `.refine()` predicate) are outside static structural diff and should be covered by server integration tests.

### clean

Deletes exactly the files listed in `generated.rpc-dart.json` (plus the manifest itself) after validating that every path stays strictly inside `outDir` — never globs and never touches hand-authored files. Refuses (exit `1`) when no manifest exists.

### doctor

Environment + workspace checklist: Node version, tsconfig resolution, router export extraction (honoring configured `adapter`, `transformer`, and `policies`), Dart/Flutter SDK presence, and npm↔pub version alignment. Exit `5` when any check fails.

### init

Detects `tsconfig.json` (preferring the tsconfig nearest to the discovered router), tRPC/oRPC router files, and Dart/Flutter targets across root, `apps/*`, and `packages/*`; writes `rpc-dart.config.ts`. Refuses to overwrite an existing `rpc-dart.config.ts` or `rpc-dart.config.json`. When multiple routers or Dart packages are found, `init` prints all candidates so you can select or split them into `projects`.

## Path resolution rules

- **Config-declared paths** (`tsconfig`, `entry`, `dart.outDir`, `dart.packagePath`, `baseline`) always resolve relative to the **directory containing the config file**.
- **Explicit CLI flags** (`--tsconfig`, `--entry`, `--out`, `--dart-package`, `--baseline`) resolve relative to the **caller's current working directory (`cwd`)**.
- **Flags-only mode** (when `--tsconfig`, `--entry`, `--export`, and `--out` are all passed without `--config`) resolves `--tsconfig` and `--out` against `cwd` and `--entry` against `path.dirname(tsconfig)`.

## Flags

| Flag | Applies to | Meaning |
|---|---|---|
| `--config <path>` | all | Explicit config file (`.json` or `.ts`); default: auto-discovery in cwd |
| `--tsconfig <path>` | generate/watch/check/diff/doctor | Overrides `tsconfig` |
| `--entry <file>` | generate/watch/check/diff/doctor | Overrides `entry` |
| `--export <name>` | generate/watch/check/diff/doctor | Overrides `exportName` |
| `--adapter <kind>` | generate/watch/check/diff/doctor | Overrides `adapter` (`trpc` \| `orpc` \| `auto`) |
| `--transformer <kind>` | generate/watch/check/diff/doctor | Overrides `transformer` (`superjson` \| `json`) |
| `--out <dir>` | generate/watch/check/clean | Overrides `dart.outDir` |
| `--dart-package <dir>` | doctor | Overrides `dart.packagePath` |
| `--baseline <path>` | diff | Snapshot path (default `ir.snapshot.json`, suffixed per target in multi-project configs) |
| `--update-baseline` | diff | Write the current contract as the new baseline |
| `--fail-on-breaking` | diff | Exit `4` when breaking changes exist |
| `--force` | generate | Rewrite files even when the hash and version are unchanged |
| `--debounce-ms <n>` | watch | Coalescing window in ms (default `300`) |

## Config schema (`rpc-dart.config.ts` / `rpc-dart.config.json`)

| Field | Type | Default | Meaning |
|---|---|---|---|
| `name` | string? | — | Target label (used in logs and multi-target diff snapshot names) |
| `tsconfig` | string | `"tsconfig.json"` | API package tsconfig path (relative to the config file) |
| `entry` | string | required | Module exporting the router or oRPC contract |
| `exportName` | string | required | Exported router/contract const name |
| `adapter` | `"auto"` \| `"trpc"` \| `"orpc"` | `"auto"` | Extraction adapter |
| `transformer` | `"superjson"` \| `"json"` | `"superjson"` (tRPC) / `"json"` (oRPC) | Must match the server transformer |
| `dart.outDir` | string | required | Generated bindings root (relative to the config file) |
| `dart.packagePath` | string? | — | Dart/Flutter package dir used by `doctor` (relative to the config file) |
| `baseline` | string? | `"ir.snapshot.json"` | IR snapshot path for `diff` (relative to the config file) |
| `policies.unserializablePolicy` | `"error"` \| `"warn-dynamic"` \| `"skip-procedure"` | `"error"` | Escape hatch for unserializable types |
| `projects` | array | — | Multi-target generation; each target must have a non-overlapping `dart.outDir` and distinct `baseline` |

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Success |
| 1 | Generic failure (extraction diagnostic at error level, conflicting targets, missing manifest) |
| 2 | Configuration error — no config found / unknown command (message suggests `rpc-dart init`) |
| 3 | `check` drift (stale hash, generator version upgrade, missing or altered file) |
| 4 | `diff --fail-on-breaking` with breaking changes |
| 5 | `doctor` failing checks |

← Previous: Monorepo & CI | Next: Dart runtime API →
