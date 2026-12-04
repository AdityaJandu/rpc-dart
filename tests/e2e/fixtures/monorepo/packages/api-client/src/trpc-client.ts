import { createTRPCClient, httpBatchLink } from '@trpc/client';
import superjson from 'superjson';
import type { AppRouter } from '@acme/api/trpc';

export interface ClientConfig {
  url: string;
  getToken?: () => string | undefined;
}

export function createAcmeTrpcClient(config: ClientConfig) {
  return createTRPCClient<AppRouter>({
    links: [
      httpBatchLink({
        url: config.url,
        transformer: superjson,
        headers() {
          const token = config.getToken?.();
          return token ? { authorization: `Bearer ${token}` } : {};
        },
      }),
    ],
  });
}
