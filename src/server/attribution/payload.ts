// Validation of what the browser sends about a visit (src/lib/attribution/events.ts): the body of POST /api/t and the
// `visitor` part of a form submission.
import 'server-only';
import { z } from 'zod';
import { VISITOR_EVENTS } from '@/lib/attribution/events';

const hex32 = z.string().regex(/^[0-9a-f]{32}$/);
const time = z.number().finite().nonnegative();

export const touchSchema = z.object({
  s: hex32,
  at: time,
  lp: z.string().startsWith('/').max(512),
  ref: z.string().max(512).optional().catch(undefined),
  go: z.string().max(48).optional().catch(undefined),
});

const dataValue = z.union([z.string().max(300), z.number().finite(), z.boolean()]);
export const eventSchema = z.object({
  t: z.enum(VISITOR_EVENTS),
  at: time,
  p: z.string().startsWith('/').max(255),
  l: z.string().max(16).optional().catch(undefined),
  pr: z.string().max(128).optional().catch(undefined),
  d: z
    .record(z.string().max(32), dataValue)
    .refine((d) => Object.keys(d).length <= 12, 'Too many values')
    .optional()
    .catch(undefined),
});

/** POST /api/t: at most 5 touchpoints and 50 events per request. */
export const visitSchema = z.object({
  v: hex32,
  tp: z.array(touchSchema).max(5).optional(),
  ev: z.array(eventSchema).max(50).optional(),
  cur: hex32.optional().catch(undefined),
});

export type Touch = z.output<typeof touchSchema>;
export type VisitEvent = z.output<typeof eventSchema>;
export type Visit = z.output<typeof visitSchema>;
