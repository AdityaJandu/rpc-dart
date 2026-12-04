import { createAcmeOrpcClient, createAcmeTrpcClient } from '@acme/api-client';

export interface WebSmokeReport {
  trpcHealth: { status: string; protocol: string };
  orpcHealth: { status: string; protocol: string };
  trpcInitialTitle: string;
  orpcAfterTrpcUpdateTitle: string;
  orpcClearedNote: string | null;
  trpcAfterOrpcUpdateNote: string | null;
  trpcUnauthorizedBlocked: boolean;
  orpcUnauthorizedBlocked: boolean;
}

export async function runWebSmoke(
  baseUrl: string,
  token: string,
): Promise<WebSmokeReport> {
  const trpcAuthed = createAcmeTrpcClient({
    url: `${baseUrl}/trpc`,
    getToken: () => token,
  });
  const trpcAnon = createAcmeTrpcClient({ url: `${baseUrl}/trpc` });

  const orpcAuthed = createAcmeOrpcClient({
    url: `${baseUrl}/orpc`,
    getToken: () => token,
  });
  const orpcAnon = createAcmeOrpcClient({ url: `${baseUrl}/orpc` });

  const trpcHealth = await trpcAuthed.health.query();
  const orpcHealth = await orpcAuthed.health();

  const initial = await trpcAuthed.records.get.query({ id: 'rec-1' });

  // Mutate via tRPC, observe via oRPC.
  await trpcAuthed.records.update.mutate({
    id: 'rec-1',
    title: 'Updated By Web tRPC',
  });
  const afterTrpc = await orpcAuthed.records.get({ id: 'rec-1' });

  // Clear nullable note via oRPC, observe via tRPC.
  const cleared = await orpcAuthed.records.update({
    id: 'rec-1',
    note: null,
  });
  const afterOrpc = await trpcAuthed.records.get.query({ id: 'rec-1' });

  // Verify uncredentialed writes are rejected on both protocols.
  let trpcUnauthorizedBlocked = false;
  try {
    await trpcAnon.records.update.mutate({ id: 'rec-1', title: 'Should Fail' });
  } catch {
    trpcUnauthorizedBlocked = true;
  }

  let orpcUnauthorizedBlocked = false;
  try {
    await orpcAnon.records.update({ id: 'rec-1', title: 'Should Fail' });
  } catch {
    orpcUnauthorizedBlocked = true;
  }

  return {
    trpcHealth,
    orpcHealth,
    trpcInitialTitle: initial.title,
    orpcAfterTrpcUpdateTitle: afterTrpc.title,
    orpcClearedNote: cleared.note,
    trpcAfterOrpcUpdateNote: afterOrpc.note,
    trpcUnauthorizedBlocked,
    orpcUnauthorizedBlocked,
  };
}

// Auto-run when opened in a browser with ?baseUrl=...&token=...
if (typeof window !== 'undefined') {
  const params = new URLSearchParams(window.location.search);
  const baseUrl = params.get('baseUrl') ?? window.location.origin;
  const token = params.get('token') ?? 'member-token';
  const el = document.getElementById('result');
  if (params.get('autorun') === '1' && el) {
    void runWebSmoke(baseUrl, token)
      .then((report) => {
        el.textContent = JSON.stringify({ ok: true, report });
      })
      .catch((error: unknown) => {
        el.textContent = JSON.stringify({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      });
  }
}
