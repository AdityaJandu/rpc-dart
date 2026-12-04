import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import type { ContractRouterClient } from '@orpc/contract';
import type { OrpcContract } from '@acme/api/orpc-contract';
import type { ClientConfig } from './trpc-client.js';

export function createAcmeOrpcClient(
  config: ClientConfig,
): ContractRouterClient<OrpcContract> {
  const link = new RPCLink({
    url: config.url,
    headers() {
      const token = config.getToken?.();
      return token ? { authorization: `Bearer ${token}` } : {};
    },
  });
  return createORPCClient(link);
}
