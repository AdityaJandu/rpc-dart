import { defineConfig } from 'rpc-dart';

export default defineConfig({
  projects: [
    {
      name: 'trpc',
      tsconfig: 'packages/api/tsconfig.json',
      entry: 'packages/api/src/trpc.ts',
      exportName: 'appRouter',
      adapter: 'trpc',
      transformer: 'superjson',
      dart: {
        outDir: 'packages/api_client_dart/lib/src/trpc',
        packagePath: 'packages/api_client_dart',
      },
    },
    {
      name: 'orpc',
      tsconfig: 'packages/api/tsconfig.json',
      entry: 'packages/api/src/orpc-contract.ts',
      exportName: 'orpcContract',
      adapter: 'orpc',
      dart: {
        outDir: 'packages/api_client_dart/lib/src/orpc',
        packagePath: 'packages/api_client_dart',
      },
    },
  ],
});
