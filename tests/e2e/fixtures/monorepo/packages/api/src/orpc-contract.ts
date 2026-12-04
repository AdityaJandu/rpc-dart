import { oc } from '@orpc/contract';
import { z } from 'zod';
import {
  HealthOutputSchema,
  RecordIdInputSchema,
  RecordItemSchema,
  UpdateRecordInputSchema,
} from './schemas.js';

// Browser-safe oRPC contract: no @orpc/server, no Fastify, no @acme/application.
export const orpcContract = oc.router({
  health: oc.route({ method: 'GET' }).output(HealthOutputSchema),
  records: oc.router({
    get: oc
      .route({ method: 'GET' })
      .input(RecordIdInputSchema)
      .output(RecordItemSchema)
      .errors({
        RECORD_NOT_FOUND: {
          status: 404,
          data: z.object({ recordId: z.string() }),
        },
      }),
    list: oc
      .route({ method: 'GET' })
      .output(z.object({ items: z.array(RecordItemSchema) })),
    update: oc
      .input(UpdateRecordInputSchema)
      .output(RecordItemSchema)
      .errors({
        UNAUTHORIZED: {
          status: 401,
        },
        RECORD_NOT_FOUND: {
          status: 404,
          data: z.object({ recordId: z.string() }),
        },
      }),
  }),
});

export type OrpcContract = typeof orpcContract;
