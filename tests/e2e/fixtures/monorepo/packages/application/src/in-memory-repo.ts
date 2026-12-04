import type { RecordItem, RecordRepository } from './types.js';

export class InMemoryRecordRepository implements RecordRepository {
  private readonly records = new Map<string, RecordItem>();

  constructor(seed?: RecordItem[]) {
    const initial = seed ?? [
      {
        id: 'rec-1',
        title: 'Initial Record',
        note: 'initial note',
        ownerId: 'user-1',
        revision: 1,
        updatedAt: new Date('2026-01-15T10:00:00.000Z'),
      },
      {
        id: 'rec-2',
        title: 'Second Record',
        note: null,
        ownerId: 'user-2',
        revision: 1,
        updatedAt: new Date('2026-01-16T10:00:00.000Z'),
      },
    ];
    for (const item of initial) {
      this.records.set(item.id, { ...item });
    }
  }

  async findById(id: string): Promise<RecordItem | null> {
    const item = this.records.get(id);
    return item ? { ...item } : null;
  }

  async listAll(): Promise<RecordItem[]> {
    return [...this.records.values()].map((item) => ({ ...item }));
  }

  async save(record: RecordItem): Promise<RecordItem> {
    const stored = { ...record };
    this.records.set(stored.id, stored);
    return { ...stored };
  }
}
