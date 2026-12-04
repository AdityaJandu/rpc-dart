/// Hand-authored public entry point for the shared Dart API client package.
///
/// Must survive `rpc-dart generate` and `rpc-dart clean` untouched.
library;

import 'package:orpc_dart/orpc_dart.dart' as orpc;
import 'package:trpc_dart/trpc_dart.dart' as trpc;

import 'src/orpc/api.dart' as orpc_gen;
import 'src/trpc/api.dart' as trpc_gen;

export 'src/trpc/api.dart';

/// Convenience factory for the generated tRPC client.
trpc_gen.Api createAcmeTrpcApi({
  required Uri endpoint,
  Future<String?> Function()? getToken,
}) {
  final links = <trpc.RpcLink>[
    if (getToken != null)
      trpc.AuthLink(
        getHeaders: () async {
          final token = await getToken();
          return token == null
              ? const <String, String>{}
              : <String, String>{'authorization': 'Bearer $token'};
        },
      ),
    trpc.HttpBatchLink(endpoint: endpoint),
  ];
  return trpc_gen.Api(trpc.RpcClient(endpoint: endpoint, links: links));
}

/// Convenience factory for the generated oRPC client.
orpc_gen.Api createAcmeOrpcApi({
  required Uri endpoint,
  Future<String?> Function()? getToken,
}) {
  final links = <orpc.RpcLink>[
    if (getToken != null)
      orpc.AuthLink(
        getHeaders: () async {
          final token = await getToken();
          return token == null
              ? const <String, String>{}
              : <String, String>{'authorization': 'Bearer $token'};
        },
      ),
    orpc.OrpcLink(endpoint: endpoint),
  ];
  return orpc_gen.Api(orpc.RpcClient(endpoint: endpoint, links: links));
}
