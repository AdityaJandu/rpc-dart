import 'package:api_client_dart/api_client_dart.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:trpc_dart/trpc_dart.dart';
import 'package:trpc_flutter/trpc_flutter.dart';

class RecordHealthBanner extends StatefulWidget {
  const RecordHealthBanner({super.key, required this.api});

  final Api api;

  @override
  State<RecordHealthBanner> createState() => _RecordHealthBannerState();
}

class _RecordHealthBannerState extends State<RecordHealthBanner> {
  late final ValueListenable<RpcAsyncState<HealthOutput>> _listenable;

  @override
  void initState() {
    super.initState();
    _listenable = widget.api.health.listenable();
  }

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<RpcAsyncState<HealthOutput>>(
      valueListenable: _listenable,
      builder: (context, state, _) => switch (state) {
        RpcAsyncLoading() => const Text('loading'),
        RpcAsyncError(:final error) => Text('error: $error'),
        RpcAsyncData(:final data) => Text('${data.protocol}:${data.status}'),
      },
    );
  }
}

void main() {
  final api = createAcmeTrpcApi(endpoint: Uri.parse('http://127.0.0.1:8787/trpc'));
  runApp(
    Directionality(
      textDirection: TextDirection.ltr,
      child: RecordHealthBanner(api: api),
    ),
  );
}
