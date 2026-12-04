export interface Actor {
  id: string;
  role: 'member' | 'admin';
}

export interface RecordItem {
  id: string;
  title: string;
  note: string | null;
  ownerId: string;
  revision: number;
  updatedAt: Date;
}

export interface UpdateRecordCommand {
  id: string;
  title?: string;
  note?: string | null;
  hasNote: boolean;
}

export interface RecordRepository {
  findById(id: string): Promise<RecordItem | null>;
  listAll(): Promise<RecordItem[]>;
  save(record: RecordItem): Promise<RecordItem>;
}

export class RecordNotFoundError extends Error {
  readonly code = 'RECORD_NOT_FOUND';
  constructor(readonly recordId: string) {
    super(`Record "${recordId}" not found`);
    this.name = 'RecordNotFoundError';
  }
}

export class UnauthorizedRecordError extends Error {
  readonly code = 'UNAUTHORIZED';
  constructor(message = 'Authentication required to modify records') {
    super(message);
    this.name = 'UnauthorizedRecordError';
  }
}
