import 'package:acme_mobile/main.dart';
import 'package:api_client_dart/api_client_dart.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:trpc_dart/trpc_dart.dart';

final class _StubHealthLink extends RpcLink {
  @override
  bool get isTermination => true;

  @override
  Future<Object?> invoke(RpcRequest request, RpcLinkNext next) async {
    return const <String, Object?>{'status': 'ok', 'protocol': 'trpc'};
  }
}

void main() {
  testWidgets('RecordHealthBanner renders data from shared api_client_dart', (
    tester,
  ) async {
    final client = RpcClient(
      endpoint: Uri.parse('http://localhost/trpc'),
      links: [_StubHealthLink()],
    );
    final api = Api(client);

    await tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: RecordHealthBanner(api: api),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('trpc:ok'), findsOneWidget);
  });
}
