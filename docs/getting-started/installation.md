# Installation

Prerequisites, package setup, workspace initialization, and the generation config schema.

← Documentation Home | Next: Quickstart →

## Prerequisites

| Requirement | Version | Why |
|---|---|---|
| Node.js | ≥ 20 (tested on Node 24) | Runs the `rpc-dart` compiler CLI |
| TypeScript | ≥ 5.x (tested on 5.9.3) | Your backend/API package uses `tsconfig.json` |
| tRPC or oRPC | tRPC v11.x (tested on 11.28.0) · oRPC 1.x (tested on 1.16.3) | First-class supported backend protocols |
| Zod / Standard Schema | Zod ≥ 3.25 (or Valibot / ArkType) | Input/output validation |
| Dart SDK | ≥ 3.6 (tested on 3.10.8) | Generated bindings and pure-Dart runtime |
| Flutter | ≥ 3.35 (tested on 3.38.9) | Optional — only `trpc_flutter` / `orpc_flutter` need it |

## Backend: install the CLI

```bash
npm install --save-dev rpc-dart     # or: pnpm add -D rpc-dart
npx rpc-dart init                   # detects your setup; writes rpc-dart.config.ts
npx rpc-dart generate               # first generation
npx rpc-dart watch                  # incremental regeneration next to your dev server
```

## Flutter: add the runtime

```yaml
dependencies:
  # tRPC backends:
  trpc_dart: ^1.0.0          # pure Dart runtime (web-safe, no Flutter required)
  trpc_flutter: ^1.0.0       # optional: ValueListenable bridge for widget trees
  # oRPC backends — install the orpc_* facades instead:
  orpc_dart: ^1.0.0          # oRPC runtime facade over trpc_dart (hides tRPC-only transports)
  orpc_flutter: ^1.0.0       # optional: orpc_dart + the Flutter ValueListenable bridge
```

oRPC users install the `orpc_dart` / `orpc_flutter` facades (they re-export the
shared protocol-agnostic runtime and hide tRPC-only transports like HTTP
batching and SuperJSON); tRPC users install `trpc_dart` / `trpc_flutter`. Pick
the pair that matches your backend — generated oRPC bindings import
`package:orpc_dart/orpc_dart.dart`, while tRPC bindings keep
`package:trpc_dart/trpc_dart.dart`.

## Configuration

`rpc-dart init` writes `rpc-dart.config.ts` (or create `rpc-dart.config.json` by hand — both work with **zero CLI flags**):

```typescript
import { defineConfig } from 'rpc-dart';

export default defineConfig({
  tsconfig: 'tsconfig.json',        // path to your backend tsconfig
  entry: './src/trpc/router.ts',    // module that exports the router
  exportName: 'appRouter',
  transformer: 'superjson',         // must match initTRPC transformer
  dart: {
    outDir: '../mobile/lib/src/api',
  },
  policies: {
    unserializablePolicy: 'error',  // 'warn-dynamic' | 'skip-procedure'
  },
});
```

Multi-target workspaces generate several clients from one config:

```json
{
  "projects": [
    { "entry": "src/admin/router.ts", "exportName": "adminRouter", "dart": { "outDir": "../admin-app/lib/src/api" } },
    { "entry": "src/mobile/router.ts", "exportName": "mobileRouter", "dart": { "outDir": "../mobile/lib/src/api" } }
  ]
}
```

Make sure the router type is exported next to the router itself:

```typescript
const appRouter = t.router({ user: userRouter, posts: postsRouter });
export type AppRouter = typeof appRouter;
export { appRouter };
```

## Verify

```bash
npx rpc-dart doctor    # environment + workspace checklist
npx rpc-dart check     # CI gate: committed Dart matches the router
```

← Documentation Home | Next: Quickstart →
