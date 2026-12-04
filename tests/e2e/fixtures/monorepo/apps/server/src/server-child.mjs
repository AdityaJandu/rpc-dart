import { createJiti } from 'jiti';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const jiti = createJiti(import.meta.url, { fsCache: false, moduleCache: false });
const mod = await jiti.import(path.join(dir, 'server.ts'));

const webDir = process.env.WEB_DIR || undefined;
const server = await mod.startServer({ port: Number(process.env.PORT ?? 0), webDir });
process.stdout.write(
  `READY ${JSON.stringify({
    port: server.port,
    baseUrl: server.baseUrl,
    trpcUrl: server.trpcUrl,
    orpcUrl: server.orpcUrl,
  })}\n`,
);

const shutdown = () => {
  void server.close().finally(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
