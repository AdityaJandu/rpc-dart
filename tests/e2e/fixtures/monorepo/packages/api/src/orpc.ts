import { implement, os } from '@orpc/server';
import { z } from 'zod';
import {
  getRecord,
  listRecords,
  updateRecord,
  RecordNotFoundError,
  UnauthorizedRecordError,
  type Actor,
  type RecordRepository,
} from '@acme/application';
import { orpcContract } from './orpc-contract.js';
import { RecordIdInputSchema, UpdateRecordInputSchema } from './schemas.js';

export interface OrpcContext {
  repo: RecordRepository;
  actor: Actor | null;
}

const impl = implement(orpcContract).$context<OrpcContext>();

export const orpcRouter = impl.router({
  health: impl.health.handler(() => ({
    status: 'ok' as const,
    protocol: 'orpc' as const,
  })),
  records: {
    get: impl.records.get.handler(async ({ context, input, errors }) => {
      try {
        return await getRecord(context.repo, input.id);
      } catch (error) {
        if (error instanceof RecordNotFoundError) {
          throw errors.RECORD_NOT_FOUND({ data: { recordId: error.recordId } });
        }
        throw error;
      }
    }),
    list: impl.records.list.handler(async ({ context }) => {
      return listRecords(context.repo);
    }),
    update: impl.records.update.handler(async ({ context, input, errors }) => {
      try {
        return await updateRecord(context.repo, context.actor, {
          id: input.id,
          title: input.title,
          note: input.note,
          hasNote: Object.prototype.hasOwnProperty.call(input, 'note'),
        });
      } catch (error) {
        if (error instanceof UnauthorizedRecordError) {
          throw errors.UNAUTHORIZED({ message: error.message });
        }
        if (error instanceof RecordNotFoundError) {
          throw errors.RECORD_NOT_FOUND({ data: { recordId: error.recordId } });
        }
        throw error;
      }
    }),
  },
});

// Implemented-router variant where outputs are inferred directly from
// @acme/application use cases without duplicating output schemas.
const baseOs = os.$context<OrpcContext>();

export const orpcInferredRouter = baseOs.router({
  health: baseOs.route({ method: 'GET' }).handler(() => ({
    status: 'ok' as const,
    protocol: 'orpc' as const,
  })),
  records: baseOs.router({
    get: baseOs
      .route({ method: 'GET' })
      .input(RecordIdInputSchema)
      .errors({
        RECORD_NOT_FOUND: {
          status: 404,
          data: z.object({ recordId: z.string() }),
        },
      })
      .handler(async ({ context, input, errors }) => {
        try {
          return await getRecord(context.repo, input.id);
        } catch (error) {
          if (error instanceof RecordNotFoundError) {
            throw errors.RECORD_NOT_FOUND({ data: { recordId: error.recordId } });
          }
          throw error;
        }
      }),
    list: baseOs.route({ method: 'GET' }).handler(async ({ context }) => {
      return listRecords(context.repo);
    }),
    update: baseOs
      .input(UpdateRecordInputSchema)
      .errors({
        UNAUTHORIZED: { status: 401 },
        RECORD_NOT_FOUND: {
          status: 404,
          data: z.object({ recordId: z.string() }),
        },
      })
      .handler(async ({ context, input, errors }) => {
        try {
          return await updateRecord(context.repo, context.actor, {
            id: input.id,
            title: input.title,
            note: input.note,
            hasNote: Object.prototype.hasOwnProperty.call(input, 'note'),
          });
        } catch (error) {
          if (error instanceof UnauthorizedRecordError) {
            throw errors.UNAUTHORIZED({ message: error.message });
          }
          if (error instanceof RecordNotFoundError) {
            throw errors.RECORD_NOT_FOUND({ data: { recordId: error.recordId } });
          }
          throw error;
        }
      }),
  }),
});
