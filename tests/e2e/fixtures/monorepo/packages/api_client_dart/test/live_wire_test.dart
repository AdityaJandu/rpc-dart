import 'dart:io';

import 'package:api_client_dart/api_client_dart.dart' as trpc_api;
import 'package:api_client_dart/orpc_client.dart' as orpc_api;
import 'package:orpc_dart/orpc_dart.dart' as orpc;
import 'package:test/test.dart';
import 'package:trpc_dart/trpc_dart.dart' as trpc;

void main() {
  final baseUrl = Platform.environment['ACME_BASE_URL'];
  if (baseUrl == null || baseUrl.isEmpty) {
    throw StateError('ACME_BASE_URL must be set to run live_wire_test.dart');
  }
  final token = Platform.environment['ACME_TOKEN'] ?? 'member-token';
  final expectedTitleFromWeb = Platform.environment['ACME_EXPECTED_TITLE'];

  group('shared api_client_dart live wire', () {
    late trpc_api.Api trpcAuthed;
    late trpc_api.Api trpcAnon;
    late orpc_api.Api orpcAuthed;
    late orpc_api.Api orpcAnon;

    setUp(() {
      trpcAuthed = trpc_api.createAcmeTrpcApi(
        endpoint: Uri.parse('$baseUrl/trpc'),
        getToken: () async => token,
      );
      trpcAnon = trpc_api.createAcmeTrpcApi(
        endpoint: Uri.parse('$baseUrl/trpc'),
      );
      orpcAuthed = orpc_api.createAcmeOrpcApi(
        endpoint: Uri.parse('$baseUrl/orpc'),
        getToken: () async => token,
      );
      orpcAnon = orpc_api.createAcmeOrpcApi(
        endpoint: Uri.parse('$baseUrl/orpc'),
      );
    });

    test('both protocols reach health and observe prior state', () async {
      final tHealth = await trpcAuthed.health.query();
      expect(tHealth.status, 'ok');
      expect(tHealth.protocol, 'trpc');

      final oHealth = await orpcAuthed.health.query();
      expect(oHealth.status, 'ok');
      expect(oHealth.protocol, orpc_api.HealthOutputProtocol.orpc);

      final list = await trpcAuthed.records.list.query();
      expect(list.items.length, greaterThanOrEqualTo(2));

      final rec1Trpc = await trpcAuthed.records.get_.query(
        const trpc_api.RecordsGetInput(id: 'rec-1'),
      );
      final rec1Orpc = await orpcAuthed.records.get_.query(
        const orpc_api.RecordsGetInput(id: 'rec-1'),
      );
      expect(rec1Trpc.title, rec1Orpc.title);
      if (expectedTitleFromWeb != null) {
        expect(rec1Trpc.title, expectedTitleFromWeb);
      }
    });

    test('tRPC preserves absent, explicit null, and set values on note', () async {
      final setRes = await trpcAuthed.records.update.mutate(
        const trpc_api.RecordsUpdateInput(
          id: 'rec-1',
          title: 'Dart tRPC Set',
          note: trpc.RpcPresent('dart-note'),
        ),
      );
      expect(setRes.title, 'Dart tRPC Set');
      expect(setRes.note, 'dart-note');

      final omittedRes = await trpcAuthed.records.update.mutate(
        const trpc_api.RecordsUpdateInput(
          id: 'rec-1',
          title: 'Dart tRPC Omitted',
        ),
      );
      expect(omittedRes.title, 'Dart tRPC Omitted');
      expect(omittedRes.note, 'dart-note');

      final clearedRes = await trpcAuthed.records.update.mutate(
        const trpc_api.RecordsUpdateInput(
          id: 'rec-1',
          note: trpc.RpcNull(),
        ),
      );
      expect(clearedRes.note, isNull);
    });

    test('oRPC preserves absent, explicit null, and set values on note', () async {
      final setRes = await orpcAuthed.records.update.mutate(
        const orpc_api.RecordsUpdateInput(
          id: 'rec-1',
          title: 'Dart oRPC Set',
          note: orpc.RpcPresent('orpc-note'),
        ),
      );
      expect(setRes.title, 'Dart oRPC Set');
      expect(setRes.note, 'orpc-note');

      final omittedRes = await orpcAuthed.records.update.mutate(
        const orpc_api.RecordsUpdateInput(
          id: 'rec-1',
          title: 'Dart Final Shared Title',
        ),
      );
      expect(omittedRes.title, 'Dart Final Shared Title');
      expect(omittedRes.note, 'orpc-note');

      final clearedRes = await orpcAuthed.records.update.mutate(
        const orpc_api.RecordsUpdateInput(
          id: 'rec-1',
          note: orpc.RpcNull(),
        ),
      );
      expect(clearedRes.note, isNull);

      final finalRes = await orpcAuthed.records.update.mutate(
        const orpc_api.RecordsUpdateInput(
          id: 'rec-1',
          note: orpc.RpcPresent('observed-by-web'),
        ),
      );
      expect(finalRes.note, 'observed-by-web');
    });

    test('uncredentialed and missing-record errors decode cleanly on both protocols', () async {
      final trpcUnauth = await trpcAnon.records.update.safeMutate(
        const trpc_api.RecordsUpdateInput(id: 'rec-1', title: 'Denied'),
      );
      expect(trpcUnauth, isA<trpc.RpcFailure<Object?>>());
      final trpcUnauthErr = (trpcUnauth as trpc.RpcFailure<Object?>).error;
      expect(trpcUnauthErr, isA<trpc.RpcUnauthorizedException>());

      final trpcMissing = await trpcAuthed.records.get_.safeQuery(
        const trpc_api.RecordsGetInput(id: 'does-not-exist'),
      );
      expect(trpcMissing, isA<trpc.RpcFailure<Object?>>());
      final trpcMissingErr = (trpcMissing as trpc.RpcFailure<Object?>).error;
      expect(trpcMissingErr, isA<trpc.RpcNotFoundException>());

      final orpcUnauth = await orpcAnon.records.update.safeMutate(
        const orpc_api.RecordsUpdateInput(id: 'rec-1', title: 'Denied'),
      );
      expect(orpcUnauth, isA<orpc.RpcFailure<Object?>>());
      final orpcUnauthErr = (orpcUnauth as orpc.RpcFailure<Object?>).error;
      final decodedUnauth =
          orpc_api.RecordsUpdateError.fromException(orpcUnauthErr);
      expect(decodedUnauth, isA<orpc_api.RecordsUpdateErrorUNAUTHORIZED>());

      final orpcMissing = await orpcAuthed.records.get_.safeQuery(
        const orpc_api.RecordsGetInput(id: 'missing-42'),
      );
      expect(orpcMissing, isA<orpc.RpcFailure<Object?>>());
      final orpcMissingErr = (orpcMissing as orpc.RpcFailure<Object?>).error;
      final decodedMissing =
          orpc_api.RecordsGetError.fromException(orpcMissingErr);
      expect(decodedMissing, isA<orpc_api.RecordsGetErrorRECORDNOTFOUND>());
      final notFound = decodedMissing as orpc_api.RecordsGetErrorRECORDNOTFOUND;
      expect(notFound.data?.recordId, 'missing-42');
    });
  });
}
