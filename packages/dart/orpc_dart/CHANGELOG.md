# Changelog

## 1.0.0

- First stable release (`1.0.0` lockstep across all 9 npm and pub.dev packages).
- `trpc_dart` constraint updated to `^1.0.0`.

## 0.3.0

- Initial release: a thin oRPC facade over the `trpc_dart` engine.
- Re-exports `OrpcLink`, `RpcClient`, `RpcFile`, the typed `RpcException`
  hierarchy, middleware links, and the query cache.
- tRPC-only transports (HTTP batching, SuperJSON, WebSocket) are intentionally
  not re-exported.