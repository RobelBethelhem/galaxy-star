// A form submission's attribution (docs/lead-attribution.md §3.4): the visitor's touchpoints and events become the
// lead's original source (the first touchpoint), its latest source (the touchpoint of the session the form was sent
// in), the UTM/landing/referrer fields and the journey summary. Without a visitor (the capture never loaded, an old
// tab), the form's own context is classified instead: the first touch it sent, else the page's URL.
import 'server-only';
import { and, asc, eq, isNull, lte, sql } from 'drizzle-orm';
import { classify, hasSource, signalsFromUrl, type Classification } from '@/lib/attribution/classify';
import type { LeadChannel, LeadSource } from '@/server/db/schema/_shared';
import * as t from '@/server/db/schema';
import type { Tx } from '@/server/leads/db';
import { buildJourney } from './journey';
import type { Visit } from './payload';
import { recordVisit } from './record';

type TouchRow = typeof t.touchpoints.$inferSelect;

/** What the form's own context says when there is no visitor (the `attribution` part of POST /api/leads). */
export type FormAttribution = {
  utmFirst?: t.Utm;
  utmLast?: t.Utm;
  landingPage?: string;
  referrer?: string;
};

export type SourceFields = {
  source: LeadSource;
  channel: LeadChannel;
  campaign: string | null;
  sourceDetail: string | null;
};

export type LeadAttribution = SourceFields & {
  latestSource: LeadSource;
  latestChannel: LeadChannel;
  latestCampaign: string | null;
  visitorId: string | null;
  firstTouchpointId: number | null;
  conversionTouchpointId: number | null;
  utmFirst: t.Utm | null;
  utmLast: t.Utm | null;
  landingPage: string | null;
  referrer: string | null;
  journey: t.LeadJourney | null;
};

export type AttributeInput = {
  visit?: Visit;
  form?: FormAttribution;
  /** Path + query where the form was sent. */
  page: string | null;
  userAgent: string | null;
  siteHosts?: readonly string[];
  now: Date;
  /** The form's label, for the journey ("Submitted “Request info”"). */
  formLabel: string;
};

const fieldsOf = (c: Pick<Classification, 'source' | 'channel' | 'campaign' | 'sourceDetail'>): SourceFields => ({
  source: c.source,
  channel: c.channel,
  campaign: c.campaign,
  sourceDetail: c.sourceDetail,
});

/** The earliest touchpoint (merging leads uses the same rule: the earliest one is the original source). */
export function earliestTouchpoint<T extends Pick<TouchRow, 'occurredAt' | 'id'>>(rows: T[]): T | null {
  let best: T | null = null;
  for (const r of rows) {
    if (!best || r.occurredAt < best.occurredAt || (+r.occurredAt === +best.occurredAt && r.id < best.id)) best = r;
  }
  return best;
}

function cleanUtm(utm: t.Utm | undefined | null): t.Utm | null {
  if (!utm) return null;
  const entries = Object.entries(utm).filter(([, v]) => typeof v === 'string' && v);
  return entries.length ? (Object.fromEntries(entries) as t.Utm) : null;
}

/** Records the visitor's payload (inside the submission's transaction) and works out the lead's attribution. */
export async function attributeSubmission(tx: Tx, input: AttributeInput): Promise<LeadAttribution> {
  const { now, visit } = input;
  let visitorId: string | null = null;
  let touchpoints: TouchRow[] = [];
  if (visit) {
    await recordVisit(tx, visit, { userAgent: input.userAgent, now, siteHosts: input.siteHosts });
    visitorId = visit.v;
    touchpoints = await tx
      .select()
      .from(t.touchpoints)
      .where(and(eq(t.touchpoints.visitorId, visit.v), lte(t.touchpoints.occurredAt, now)))
      .orderBy(asc(t.touchpoints.occurredAt), asc(t.touchpoints.id));
  }

  if (visitorId && touchpoints.length) {
    const first = earliestTouchpoint(touchpoints)!;
    const conversion = (visit?.cur && touchpoints.find((r) => r.sessionId === visit.cur)) || touchpoints.at(-1)!;
    const lastUtm = touchpoints.findLast((r) => r.utmRaw)?.utmRaw ?? null;
    // The full referrer only travels with the browser's own copy of the first touch; the table keeps the host.
    const firstRef = visit?.tp?.find((x) => x.s === first.sessionId)?.ref;
    return {
      ...fieldsOf(first),
      latestSource: conversion.source,
      latestChannel: conversion.channel,
      latestCampaign: conversion.campaign,
      visitorId,
      firstTouchpointId: first.id,
      conversionTouchpointId: conversion.id,
      utmFirst: first.utmRaw ?? null,
      utmLast: lastUtm,
      landingPage: first.landingPage,
      referrer: firstRef ?? input.form?.referrer ?? (first.referrerHost ? `https://${first.referrerHost}/` : null),
      journey: await buildJourney(tx, {
        visitorId,
        touchpoints,
        now,
        submitted: { label: input.formLabel, page: input.page },
      }),
    };
  }

  // No visitor data: the first touch the form sent (an old tab's first-touch recorder), else the visit the form was
  // sent in: the page's own URL and the referrer.
  const f = input.form ?? {};
  const common = { userAgent: input.userAgent, siteHosts: input.siteHosts };
  const knowsFirst = !!(f.utmFirst || f.landingPage);
  const firstTouch = knowsFirst
    ? classify({ ...signalsFromUrl(f.landingPage), utm: f.utmFirst ?? null, referrer: f.referrer ?? null, ...common })
    : null;
  const pageSignals = signalsFromUrl(input.page);
  const current = classify({
    ...pageSignals,
    utm: f.utmLast ?? pageSignals.utm,
    referrer: knowsFirst ? null : (f.referrer ?? null),
    ...common,
  });
  const original = firstTouch && hasSource(firstTouch) ? firstTouch : current;
  const latest = hasSource(current) ? current : original;
  return {
    ...fieldsOf(original),
    latestSource: latest.source,
    latestChannel: latest.channel,
    latestCampaign: latest.campaign,
    visitorId,
    firstTouchpointId: null,
    conversionTouchpointId: null,
    utmFirst: cleanUtm(f.utmFirst),
    utmLast: cleanUtm(f.utmLast),
    landingPage: f.landingPage ?? null,
    referrer: f.referrer ?? null,
    journey: null,
  };
}

/**
 * After the lead is stored: the visitor's touchpoints and events not yet linked become this lead's, and the visitor
 * belongs to the person (for a returning person, their original lead).
 */
export async function linkVisitor(tx: Tx, visitorId: string, leadId: string, personId: string, now: Date) {
  await tx
    .update(t.touchpoints)
    .set({ leadId })
    .where(
      and(eq(t.touchpoints.visitorId, visitorId), isNull(t.touchpoints.leadId), lte(t.touchpoints.occurredAt, now)),
    );
  await tx
    .update(t.visitorEvents)
    .set({ leadId })
    .where(
      and(
        eq(t.visitorEvents.visitorId, visitorId),
        isNull(t.visitorEvents.leadId),
        lte(t.visitorEvents.occurredAt, now),
      ),
    );
  await tx
    .update(t.visitors)
    .set({ leadId: sql`coalesce(${t.visitors.leadId}, ${personId})` })
    .where(eq(t.visitors.id, visitorId));
}
