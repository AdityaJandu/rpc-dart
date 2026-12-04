import { initTRPC, TRPCError } from '@trpc/server';
import superjson from 'superjson';
import {
  getRecord,
  listRecords,
  updateRecord,
  RecordNotFoundError,
  UnauthorizedRecordError,
  type Actor,
  type RecordRepository,
} from '@acme/application/source';
import { RecordIdInputSchema, UpdateRecordInputSchema } from './schemas.js';

export interface SourceTrpcContext {
  repo: RecordRepository;
  actor: Actor | null;
}

const t = initTRPC.context<SourceTrpcContext>().create({
  transformer: superjson,
});

export const sourceAppRouter = t.router({
  health: t.procedure.query(() => ({
    status: 'ok' as const,
    protocol: 'trpc' as const,
  })),
  records: t.router({
    get: t.procedure
      .input(RecordIdInputSchema)
      .query(async ({ ctx, input }) => {
        try {
          return await getRecord(ctx.repo, input.id);
        } catch (error) {
          if (error instanceof RecordNotFoundError) {
            throw new TRPCError({ code: 'NOT_FOUND', message: error.message });
          }
          throw error;
        }
      }),
    list: t.procedure.query(({ ctx }) => listRecords(ctx.repo)),
    update: t.procedure
      .input(UpdateRecordInputSchema)
      .mutation(async ({ ctx, input }) => {
        try {
          return await updateRecord(ctx.repo, ctx.actor, {
            id: input.id,
            title: input.title,
            note: input.note,
            hasNote: Object.prototype.hasOwnProperty.call(input, 'note'),
          });
        } catch (error) {
          if (error instanceof RecordNotFoundError) {
            throw new TRPCError({ code: 'NOT_FOUND', message: error.message });
          }
          if (error instanceof UnauthorizedRecordError) {
            throw new TRPCError({ code: 'UNAUTHORIZED', message: error.message });
          }
          throw error;
        }
      }),
  }),
});

export type SourceAppRouter = typeof sourceAppRouter;
