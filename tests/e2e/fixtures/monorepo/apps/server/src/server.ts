import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import { fastifyTRPCPlugin } from '@trpc/server/adapters/fastify';
import { RPCHandler } from '@orpc/server/fastify';
import {
  InMemoryRecordRepository,
  updateRecord,
  type Actor,
  type RecordRepository,
} from '@acme/application';
import { appRouter, type TrpcContext } from '@acme/api/trpc';
import { orpcRouter, type OrpcContext } from '@acme/api/orpc';
import { SERVER_ENV } from './env.js';

function resolveActor(authorization: string | string[] | undefined): Actor | null {
  const header = Array.isArray(authorization) ? authorization[0] : authorization;
  if (header === `Bearer ${SERVER_ENV.MEMBER_TOKEN}`) {
    return { id: 'user-1', role: 'member' };
  }
  if (header === `Bearer ${SERVER_ENV.ADMIN_TOKEN}`) {
    return { id: 'admin-1', role: 'admin' };
  }
  return null;
}

export async function startServer(options: {
  port?: number;
  webDir?: string;
} = {}): Promise<{
  port: number;
  baseUrl: string;
  trpcUrl: string;
  orpcUrl: string;
  repo: RecordRepository;
  close: () => Promise<void>;
}> {
  const repo = new InMemoryRecordRepository();
  const app = Fastify({
    logger: false,
    routerOptions: { maxParamLength: 5000 },
  });

  // CORS for browser clients calling from another origin.
  app.addHook('onRequest', async (req, reply) => {
    reply.header('access-control-allow-origin', '*');
    reply.header('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    reply.header('access-control-allow-headers', 'content-type, authorization');
    if (req.method === 'OPTIONS') {
      return reply.code(204).send();
    }
  });

  // Mount tRPC v11 against the shared repository.
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router: appRouter,
      createContext: ({
        req,
      }: {
        req: { headers: Record<string, string | string[] | undefined> };
      }): TrpcContext => ({
        repo,
        actor: resolveActor(req.headers.authorization),
      }),
    },
  });

  // Mount oRPC against the SAME repository.
  const orpcHandler = new RPCHandler(orpcRouter);
  app.route({
    method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    url: '/orpc/*',
    handler: async (req, reply) => {
      const { matched } = await orpcHandler.handle(req, reply, {
        prefix: '/orpc',
        context: {
          repo,
          actor: resolveActor(req.headers.authorization),
        } satisfies OrpcContext,
      });
      if (!matched) {
        reply.code(404).send({ error: 'no oRPC procedure matched' });
      }
    },
  });

  // Direct trusted server-side use-case invocation (simulating a backend job).
  app.post('/_job/direct-update', async (req, reply) => {
    const body = req.body as {
      id: string;
      title?: string;
      note?: string | null;
      hasNote?: boolean;
    };
    const updated = await updateRecord(
      repo,
      { id: 'job-runner', role: 'admin' },
      {
        id: body.id,
        title: body.title,
        note: body.note,
        hasNote: body.hasNote ?? Object.prototype.hasOwnProperty.call(body, 'note'),
      },
    );
    return reply.send(updated);
  });

  if (options.webDir) {
    const webDir = options.webDir;
    app.get('/web/', async (_req, reply) => {
      const html = readFileSync(path.join(webDir, 'index.html'), 'utf-8');
      return reply.type('text/html; charset=utf-8').send(html);
    });
    app.get('/web/bundle.js', async (_req, reply) => {
      const jsPath = path.join(webDir, 'dist/bundle.js');
      if (!existsSync(jsPath)) return reply.code(404).send('missing bundle');
      return reply.type('application/javascript; charset=utf-8').send(readFileSync(jsPath, 'utf-8'));
    });
  }

  await app.listen({ port: options.port ?? 0, host: '127.0.0.1' });
  const address = app.server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Could not bind server port');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    port: address.port,
    baseUrl,
    trpcUrl: `${baseUrl}/trpc`,
    orpcUrl: `${baseUrl}/orpc`,
    repo,
    close: () => app.close(),
  };
}
