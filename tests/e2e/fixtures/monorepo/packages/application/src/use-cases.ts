import {
  RecordNotFoundError,
  UnauthorizedRecordError,
  type Actor,
  type RecordItem,
  type RecordRepository,
  type UpdateRecordCommand,
} from './types.js';

export async function getRecord(
  repo: RecordRepository,
  id: string,
): Promise<RecordItem> {
  const found = await repo.findById(id);
  if (!found) {
    throw new RecordNotFoundError(id);
  }
  return found;
}

export async function listRecords(
  repo: RecordRepository,
): Promise<{ items: RecordItem[] }> {
  const items = await repo.listAll();
  return { items };
}

export async function updateRecord(
  repo: RecordRepository,
  actor: Actor | null,
  command: UpdateRecordCommand,
): Promise<RecordItem> {
  if (!actor) {
    throw new UnauthorizedRecordError();
  }
  const existing = await repo.findById(command.id);
  if (!existing) {
    throw new RecordNotFoundError(command.id);
  }
  // Resource-level authorization applies to every entry point (RPC + direct jobs).
  if (actor.role !== 'admin' && existing.ownerId !== actor.id) {
    throw new UnauthorizedRecordError('Actor does not own this record');
  }
  const next: RecordItem = {
    ...existing,
    title: command.title !== undefined ? command.title : existing.title,
    note: command.hasNote ? (command.note ?? null) : existing.note,
    revision: existing.revision + 1,
    updatedAt: new Date('2026-06-01T12:00:00.000Z'),
  };
  return repo.save(next);
}
