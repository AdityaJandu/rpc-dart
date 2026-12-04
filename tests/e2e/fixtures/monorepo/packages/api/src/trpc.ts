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
} from '@acme/application';
import { RecordIdInputSchema, UpdateRecordInputSchema } from './schemas.js';

export interface TrpcContext {
  repo: RecordRepository;
  actor: Actor | null;
}

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
});

const publicProcedure = t.procedure;

const protectedProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.actor) {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
      message: 'Authentication required',
    });
  }
  return next({ ctx: { ...ctx, actor: ctx.actor } });
});

function mapDomainError(error: unknown): never {
  if (error instanceof RecordNotFoundError) {
    throw new TRPCError({ code: 'NOT_FOUND', message: error.message });
  }
  if (error instanceof UnauthorizedRecordError) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: error.message });
  }
  throw error;
}

export const recordsRouter = t.router({
  get: publicProcedure
    .input(RecordIdInputSchema)
    .query(async ({ ctx, input }) => {
      try {
        return await getRecord(ctx.repo, input.id);
      } catch (error) {
        mapDomainError(error);
      }
    }),

  list: publicProcedure.query(async ({ ctx }) => {
    return listRecords(ctx.repo);
  }),

  update: protectedProcedure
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
        mapDomainError(error);
      }
    }),
});

export const appRouter = t.router({
  health: publicProcedure.query(() => ({
    status: 'ok' as const,
    protocol: 'trpc' as const,
  })),
  records: recordsRouter,
});

export type AppRouter = typeof appRouter;
