# Monorepo & CI

Production monorepo setup with `apps/server`, `apps/web`, `apps/mobile`, and shared TypeScript and Dart packages — covering both tRPC v11 and oRPC, build order, watch mode, device endpoints, and CI gates.

← Previous: Riverpod | Next: CLI reference →

## Recommended workspace layout

```text
my-monorepo/
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── rpc-dart.config.ts           # root config; all paths resolve relative to this file
├── apps/
│   ├── server/                  # Fastify, env/secrets, auth context, concrete repositories
│   ├── web/                     # Browser app consuming @acme/api-client
│   └── mobile/                  # Flutter app consuming packages/api_client_dart (or direct lib/src/api)
└── packages/
    ├── application/             # Use cases and repository interfaces (plain TypeScript functions)
    ├── api/                     # Schemas, procedures, and importable router or contract
    ├── api-client/              # Browser-safe TypeScript client (@trpc/client or @orpc/client)
    └── api_client_dart/         # Pure Dart package exporting generated bindings
```

### Separation of responsibilities

- **`packages/application`** owns business rules, use-case functions, and repository interfaces. Server-side jobs and RPC procedures call the same use-case functions against the same repository so every entry point enforces the same rules and observes the same state.
- **`packages/api`** validates transport inputs, handles RPC auth/error mapping, and delegates to `packages/application`. Importing the router or contract export must **not** start Fastify, open database connections, or read server secrets.
- **`apps/server`** wires concrete repositories, constructs request context, and mounts the router from `@acme/api`.
- **`packages/api-client`** imports only `import type { AppRouter } from '@acme/api/trpc'` (tRPC) or the browser-safe `@acme/api/orpc-contract` entry (oRPC). Never import `apps/server` or `@acme/application` into web bundles.
- **`packages/api_client_dart`** holds generated bindings plus a hand-authored `lib/api_client_dart.dart` entrypoint. `apps/mobile` depends on it via a `path` dependency (`path: ../../packages/api_client_dart`). For smaller repositories, you can also generate directly into `apps/mobile/lib/src/api`.

## Public package exports and build order

Declare explicit exports on workspace packages:

```json
// packages/application/package.json (build-first package)
{
  "name": "@acme/application",
  "type": "module",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    }
  },
  "scripts": {
    "build": "tsc -p tsconfig.json"
  }
}
```

```json
// packages/api/package.json
{
  "name": "@acme/api",
  "type": "module",
  "exports": {
    "./trpc": { "types": "./src/trpc.ts", "import": "./src/trpc.ts" },
    "./orpc-contract": { "types": "./src/orpc-contract.ts", "import": "./src/orpc-contract.ts" },
    "./orpc": { "types": "./src/orpc.ts", "import": "./src/orpc.ts" }
  }
}
```

If `@acme/api` imports a build-first package whose `exports` point at `./dist/*`, run `pnpm --filter @acme/application build` **before** `rpc-dart generate` (or wire `"dependsOn": ["^build"]` in Turborepo). If a package exports TypeScript sources directly (source-first), `rpc-dart` reads them without a prior build step and automatically watches those imported directories in `rpc-dart watch`.

## Root configuration (`rpc-dart.config.ts`)

All config-declared paths (`tsconfig`, `entry`, `dart.outDir`, `dart.packagePath`, and `baseline`) resolve relative to the **config file's directory**, so running from root (`npx rpc-dart generate`) or from a nested package (`npx rpc-dart check --config ../../rpc-dart.config.ts`) produces identical results.

### Shared Dart client package (single or dual protocol)

```typescript
import { defineConfig } from 'rpc-dart';

export default defineConfig({
  projects: [
    {
      name: 'trpc',
      tsconfig: 'packages/api/tsconfig.json',
      entry: 'packages/api/src/trpc.ts',
      exportName: 'appRouter',
      adapter: 'trpc',
      transformer: 'superjson',
      dart: {
        outDir: 'packages/api_client_dart/lib/src/trpc',
        packagePath: 'packages/api_client_dart',
      },
    },
    {
      name: 'orpc',
      tsconfig: 'packages/api/tsconfig.json',
      entry: 'packages/api/src/orpc-contract.ts',
      exportName: 'orpcContract',
      adapter: 'orpc',
      dart: {
        outDir: 'packages/api_client_dart/lib/src/orpc',
        packagePath: 'packages/api_client_dart',
      },
    },
  ],
});
```

### Direct-to-mobile single-target layout

```typescript
import { defineConfig } from 'rpc-dart';

export default defineConfig({
  tsconfig: 'packages/api/tsconfig.json',
  entry: 'packages/api/src/trpc.ts',
  exportName: 'appRouter',
  transformer: 'superjson',
  dart: {
    outDir: 'apps/mobile/lib/src/api',
    packagePath: 'apps/mobile',
  },
});
```

In `apps/mobile/pubspec.yaml`, consume the shared Dart package via a path dependency:

```yaml
dependencies:
  api_client_dart:
    path: ../../packages/api_client_dart
  trpc_flutter: ^1.0.0   # or orpc_flutter: ^1.0.0 for oRPC
```

Hand-authored files such as `packages/api_client_dart/lib/api_client_dart.dart` are never listed in `generated.rpc-dart.json` and are preserved across `generate`, `watch`, and `clean`.

## Development workflow

### Watch mode alongside your server

```json
{
  "scripts": {
    "build:packages": "pnpm --filter @acme/application build",
    "generate": "rpc-dart generate",
    "check": "rpc-dart check",
    "diff": "rpc-dart diff --fail-on-breaking",
    "dev": "concurrently \"pnpm --filter @acme/server dev\" \"rpc-dart watch\""
  }
}
```

- `rpc-dart watch` tracks `entry`, `tsconfig`, and all non-`node_modules` TypeScript files imported by the router (including types in `packages/application`).
- Saves arriving during an active extraction trigger one final pass instead of being dropped.
- Transient TypeScript errors report diagnostics without modifying last-good generated files; fixing the error recovers without restarting.
- **Restart `rpc-dart watch`** after editing `rpc-dart.config.ts`, `tsconfig.json`, or `package.json` exports/dependencies.

### Local endpoints for mobile and web

| Client target | Local server URL | Notes |
|---|---|---|
| Dart VM / macOS / iOS Simulator | `http://127.0.0.1:8787/trpc` | Shares host loopback |
| Android Emulator | `http://10.0.2.2:8787/trpc` | Android emulator host alias |
| Physical iOS / Android device | `http://<LAN-IP>:8787/trpc` | Bind Fastify to `0.0.0.0` |
| Browser (`apps/web` or Flutter Web) | `http://127.0.0.1:8787/trpc` | Enable CORS (`Access-Control-Allow-Origin`, `authorization`, `content-type`) when serving web on a different origin |

For Flutter Web, note two platform differences:
- `WsSubscriptionLink` requires an explicit `connector` on web (`package:trpc_dart` uses a platform stub where `dart:io` is absent); SSE (`HttpSubscriptionLink`) and `OrpcLink` work out of the box.
- `package:http`'s `BrowserClient` buffers transfer bodies, so `onSendProgress` / `onReceiveProgress` fire in bulk on completion rather than incrementally. See [File & binary transfers](file-transfers.md).

## Routine contract change end to end

1. Edit a schema or use-case return type (for example, add an optional field to `RecordItem` in `packages/application/src/types.ts`).
2. Rebuild build-first packages if needed, then regenerate:
   ```bash
   pnpm run build:packages
   pnpm run generate
   ```
3. Verify no drift and run the Dart/Flutter analyzer:
   ```bash
   pnpm run check
   (cd packages/api_client_dart && dart analyze --fatal-infos --fatal-warnings)
   (cd apps/mobile && flutter analyze --fatal-infos --fatal-warnings)
   ```
4. Inspect the compatibility diff before committing:
   ```bash
   pnpm run diff
   ```
   - Renaming a procedure (e.g. `records.get` → `records.fetch`) immediately flags `BREAKING [both]` in `rpc-dart diff` and fails `dart analyze` at every stale Dart call site.
   - Because mobile apps update slower than servers, keep breaking renames/removals behind an additive server compatibility window (add the new procedure first, ship the mobile release, then remove the old procedure once old client versions age out).
   - Once an intentional breaking change is approved, update the committed snapshot(s) with `npx rpc-dart diff --update-baseline`.

## GitHub Actions CI gate

```yaml
name: bindings
on:
  pull_request:
  push:
    branches: [main]
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: pnpm
      - uses: subosito/flutter-action@v2
        with:
          channel: stable
          cache: true
      - run: pnpm install --frozen-lockfile
      - run: pnpm run build:packages
      - name: Verify generated bindings are up to date (exit 3 on drift)
        run: pnpm run check
      - name: Gate breaking API changes (exit 4 on breaking diff)
        run: pnpm run diff
      - name: Strict Dart & Flutter analysis
        run: |
          (cd packages/api_client_dart && dart pub get && dart analyze --fatal-infos --fatal-warnings && dart test)
          (cd apps/mobile && flutter pub get && flutter analyze --fatal-infos --fatal-warnings && flutter test)
```

Pin the Dart SDK channel/version in CI so `dart format` produces byte-identical output across machines. If `dart` is unavailable during `rpc-dart generate` (for example on a backend-only container), the raw emitter bytes stay self-consistent with `generated.rpc-dart.json`; run `rpc-dart generate --force` where Dart is installed before committing.

← Previous: Riverpod | Next: CLI reference →
