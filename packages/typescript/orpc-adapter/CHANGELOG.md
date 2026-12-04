# Changelog

## 1.0.0

- First stable release (`1.0.0` lockstep across all 9 npm and pub.dev packages).
- `extractContract` now returns `sourceFiles` (non-`node_modules` TypeScript files loaded by the program) so `rpc-dart watch` tracks cross-package workspace dependencies automatically.
- Packaged `CHANGELOG.md` and explicit `engines.node >= 20` metadata.

## 0.3.0

- Initial release: oRPC contract (`oc`) and router (`os` / `implement()`) extraction into Contract IR.
- Standard Schema v1 input/output inference (Zod, Valibot, ArkType), handler-inferred outputs, event-iterator subscriptions, typed `.errors({...})` maps, route metadata, lazy routers, and binary primitives (`Bytes` / `File` / `ByteStream`).
- Shares the type classifier and compiler host with `@rpc-dart/trpc-adapter` through `@rpc-dart/core`.