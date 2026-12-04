import { z } from 'zod';

export const RecordIdInputSchema = z.object({
  id: z.string().min(1),
});

export const UpdateRecordInputSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).optional(),
  note: z.string().nullable().optional(),
});

export const RecordItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  note: z.string().nullable(),
  ownerId: z.string(),
  revision: z.number(),
  updatedAt: z.date(),
});

export const HealthOutputSchema = z.object({
  status: z.literal('ok'),
  protocol: z.enum(['trpc', 'orpc']),
});
