// The customer profile's data (design/CrmLead.dc.html; plan Phase 2): one lead with its contact, details, owner,
// interested property, source & attribution (original and latest source, campaign, ad or post, tracked link, every
// visit with its pages), the activity timeline (CRM activities and website journey: ./feed.ts), the next follow-up,
// site visits and reservation (read-only here: they belong to Follow-ups & visits and Units & reservations).
// Scoped like the inbox: an agent sees only the leads assigned to them; contacts are masked per contactVisible().
import 'server-only';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { CHANNEL_LABELS, SOURCE_LABELS } from '@/lib/attribution/vocabulary';
import { ETB_BUDGETS, USD_BUDGETS } from '@/lib/capture-options';
import {
  lostReasonLabel,
  type LeadProfile,
  type PropertyView,
  type ReservationView,
  type StepStage,
  type TimelineItem,
  type VisitView,
} from '@/lib/crm/lead-profile';
import { inventoryHref, inventoryUnitHref, unitKey } from '@/lib/crm/inventory';
import type { Fact } from '@/lib/crm/leads-view';
import { HEARD_OPTIONS } from '@/lib/crm/leads-view';
import { addisAt, addisDate, addisDay, dayMonth, hhmm, weekdayDate } from '@/lib/crm/time';
import type { CrmUser } from '@/server/auth/guards';
import { can, contactVisible, maskEmail, maskPhone } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { activityItem, activityRows, sessionText, storedJourneyItem, touchName, webJourney } from './feed';
import { nextFollowUp } from './followups';
import { canSeeLead, findLead, initialsOf, originRows, shortName } from './inbox';
import { lostFromOf } from './stage';

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const millions = (n: number) => `${Number((n / 1_000_000).toFixed(1))}M`;

const PURPOSES: Record<(typeof t.PURPOSES)[number], string> = {
  residence: 'Residence',
  investment: 'Investment',
  commercial: 'Commercial',
  other: 'Other',
};
const UNIT_STATUS: Record<t.UnitStatus, [string, string]> = {
  available: ['Available', 'p p-ok'],
  reserved: ['Reserved', 'p p-res'],
  sold: ['Sold', 'p p-lost'],
};
const VISIT_TYPES: Record<(typeof t.VISIT_TYPES)[number], string> = {
  on_site: 'Site visit',
  sales_gallery: 'Sales gallery visit',
  video: 'Video tour',
  representative: 'Representative visit',
};
const VISIT_STATUS: Record<(typeof t.VISIT_STATUSES)[number], [string, string, boolean]> = {
  scheduled: ['Scheduled', 'p', true],
  confirmed: ['Confirmed', 'p', true],
  completed: ['Completed', 'p p-ok', false],
  cancelled: ['Cancelled', 'p p-lost', false],
  no_show: ['No-show', 'p p-late', false],
};
const LANGUAGE_NAMES: Record<string, string> = { en: 'English', am: 'አማርኛ' };

/** What `leads.contact_prefs` may hold (staff-entered or captured): how and when to reach the person. */
type ContactPrefs = { prefers?: string; whatsapp?: string; whatsappVerified?: boolean; languages?: string[] };

/** "29 Oct 2026" */
const fullDate = (d: Date) =>
  `${dayMonth(d, new Date(0)).replace(/ \d{4}$/, '')} ${new Date(d.getTime() + 3 * 3_600_000).getUTCFullYear()}`;

/** "Eastern Time (Addis −8 h)" from an IANA zone (or "GMT-5" as captured), relative to Addis Ababa (UTC+3). */
export function timeZoneText(zone: string | null, now = new Date()): string {
  if (!zone) return '—';
  let name = zone;
  let offsetMin: number | null = null;
  const gmt = /^(?:GMT|UTC)\s*([+−-])\s*(\d{1,2})(?::(\d{2}))?$/i.exec(zone.trim());
  if (gmt) {
    offsetMin = (gmt[1] === '+' ? 1 : -1) * (Number(gmt[2]) * 60 + Number(gmt[3] ?? 0));
  } else {
    try {
      name =
        new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longGeneric' })
          .formatToParts(now)
          .find((p) => p.type === 'timeZoneName')?.value ?? zone;
      const off = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
        .formatToParts(now)
        .find((p) => p.type === 'timeZoneName')?.value;
      const m = /GMT([+−-])(\d{2}):?(\d{2})?/.exec(off ?? '');
      offsetMin = m ? (m[1] === '+' ? 1 : -1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : off === 'GMT' ? 0 : null;
    } catch {
      return zone;
    }
  }
  if (offsetMin === null) return name;
  const diff = (offsetMin - 180) / 60;
  if (diff === 0) return `${name} (Addis time)`;
  const h = Number.isInteger(diff) ? String(Math.abs(diff)) : Math.abs(diff).toFixed(1);
  return `${name} (Addis ${diff < 0 ? '−' : '+'}${h} h)`;
}

function budgetText(min: number | null, max: number | null, fd: Record<string, unknown>): string {
  if (min && max) return `ETB ${millions(min).replace('M', '')}M – ${millions(max)}`;
  if (max) return `Up to ETB ${millions(max)}`;
  if (min) return `From ETB ${millions(min)}`;
  const b = fd.budget;
  if (typeof b === 'string') {
    return ETB_BUDGETS[b as keyof typeof ETB_BUDGETS]?.label ?? USD_BUDGETS[b as keyof typeof USD_BUDGETS] ?? '—';
  }
  return '—';
}

export type ProfileLoad = { status: 'ok'; profile: LeadProfile } | { status: 'not_found' } | { status: 'forbidden' };

export async function loadLeadProfile(db: DbOrTx, user: CrmUser, id: string, now = new Date()): Promise<ProfileLoad> {
  const l = await findLead(db, id);
  if (!l) return { status: 'not_found' };
  if (!canSeeLead(user, l)) return { status: 'forbidden' };
  const [x] = await db
    .select({
      email: t.leads.email,
      company: t.leads.company,
      country: t.leads.country,
      location: t.leads.location,
      timeZone: t.leads.timeZone,
      language: t.leads.language,
      contactPrefs: t.leads.contactPrefs,
      purpose: t.leads.purpose,
      budgetMin: t.leads.budgetMinEtb,
      budgetMax: t.leads.budgetMaxEtb,
      priority: t.leads.priority,
      lostReason: t.leads.lostReason,
      utmFirst: t.leads.utmFirst,
      landingPage: t.leads.landingPage,
      referrer: t.leads.referrer,
      device: t.leads.device,
      latestSource: t.leads.latestSource,
      latestChannel: t.leads.latestChannel,
      latestCampaign: t.leads.latestCampaign,
      firstTouchpointId: t.leads.firstTouchpointId,
      conversionTouchpointId: t.leads.conversionTouchpointId,
      journey: t.leads.journey,
      visitorId: t.leads.visitorId,
      consentWhatsapp: t.leads.consentWhatsapp,
      consentPhone: t.leads.consentPhone,
      consentEmail: t.leads.consentEmail,
    })
    .from(t.leads)
    .where(eq(t.leads.id, id));
  const lead = { ...l, ...x! };
  const visible = contactVisible(user);
  const manual = l.captureForm === 'manual';
  const fd = (l.formData ?? {}) as Record<string, unknown>;
  const prefs = (lead.contactPrefs && typeof lead.contactPrefs === 'object' ? lead.contactPrefs : {}) as ContactPrefs;

  const [rows, web, task, lostFrom, property, reservation, visits, people, campaign, origin] = await Promise.all([
    activityRows(db, id),
    webJourney(db, { id, visitorId: lead.visitorId }, now),
    nextFollowUp(db, id, now),
    l.stage === 'lost' ? lostFromOf(db, l) : Promise.resolve(null),
    propertyOf(db, l),
    activeReservation(db, id, now),
    visitsOf(db, id, now),
    db
      .select({ id: t.users.id, name: t.users.name })
      .from(t.users)
      .where(
        and(
          eq(t.users.active, true),
          eq(t.users.banned, false),
          inArray(t.users.role, ['sales_manager', 'sales_agent']),
        ),
      )
      .orderBy(desc(eq(t.users.role, 'sales_manager')), asc(t.users.name)),
    lead.campaign
      ? db
          .select({ name: t.campaigns.name, label: t.campaigns.channelLabel })
          .from(t.campaigns)
          .where(eq(t.campaigns.utmCampaign, lead.campaign))
          .limit(1)
          .then((r) => r[0] ?? null)
      : Promise.resolve(null),
    originRows(db, lead, now),
  ]);

  // ── Header ──
  const name = l.name || (lead.email ? (visible ? lead.email : maskEmail(lead.email)) : 'No name');
  const created = touchName(l.source, l.channel, l.sourceDetail);
  const diaspora =
    l.teamKind === 'diaspora' ||
    l.captureForm === 'diaspora_consultation' ||
    (!!l.phoneE164 && !l.phoneE164.startsWith('+251'));
  const sub = [
    l.id,
    diaspora ? 'Diaspora buyer' : null,
    lead.location ?? lead.country,
    `created ${fullDate(l.createdAt)} from ${created}`,
  ]
    .filter(Boolean)
    .join(' · ');

  // ── Contact ──
  const phone = l.phone ? (visible ? l.phone : maskPhone(l.phoneE164 ?? l.phone)) : '—';
  const waNumber = prefs.whatsapp ?? l.phone;
  const whatsapp = waNumber ? (visible ? waNumber : maskPhone(waNumber)) : '—';
  const e164 = l.phoneE164;
  const ways = [lead.consentWhatsapp && 'WhatsApp', lead.consentPhone && 'phone', lead.consentEmail && 'email'].filter(
    (w): w is string => !!w,
  );
  const languages = (prefs.languages?.length ? prefs.languages : lead.language ? [lead.language] : [])
    .map((code) => LANGUAGE_NAMES[code] ?? code)
    .join(' · ');

  // ── Owner select: the sales people, the current owner first named with their desk ──
  const ownerValue = l.assignedUserId ? `u:${l.assignedUserId}` : l.assignedTeamId ? `t:${l.assignedTeamId}` : '';
  const owners = people.map((p) => ({
    value: `u:${p.id}`,
    label: p.id === l.assignedUserId && l.teamName ? `${p.name} · ${l.teamName}` : p.name,
  }));
  if (l.assignedUserId && !people.some((p) => p.id === l.assignedUserId)) {
    owners.unshift({ value: ownerValue, label: l.userName ?? 'Former staff' });
  } else if (!l.assignedUserId) {
    owners.unshift({ value: ownerValue, label: l.teamName ?? 'Unassigned' });
  }
  const current = owners.findIndex((o) => o.value === ownerValue);
  if (current > 0) owners.unshift(...owners.splice(current, 1));

  // ── Source & attribution ──
  const sessions = web.sessions;
  const firstSession = sessions.find((s) => s.touch.id === lead.firstTouchpointId) ?? sessions[0];
  const lastSession = sessions.at(-1);
  const campaignText = campaign
    ? `${campaign.name} · ${(campaign.label ?? '').split(' · ').slice(1).join(' · ') || cap(CHANNEL_LABELS[l.channel])}`
    : (lead.campaign ?? '—');
  const firstTouch = `${created} · ${dayMonth(firstSession?.touch.occurredAt ?? l.createdAt, now)}`;
  const lastTouch = lastSession
    ? [
        touchName(lastSession.touch.source, lastSession.touch.channel, lastSession.touch.sourceDetail),
        lastSession.lastKey,
        dayMonth(lastSession.touch.occurredAt, now),
      ]
        .filter(Boolean)
        .join(' · ')
    : lead.latestSource
      ? `${touchName(lead.latestSource, lead.latestChannel ?? 'direct')} · ${dayMonth(l.createdAt, now)}`
      : firstTouch;
  const pagesViewed = sessions.length
    ? `${web.pageViews} · ${plural(sessions.length, 'session')}`
    : lead.journey
      ? `${lead.journey.pages} · ${plural(lead.journey.visits, 'session')}`
      : manual
        ? 'Not from the website'
        : '—';
  const facts: Fact[] = [
    { k: 'Source', v: l.source === 'other' && l.sourceDetail ? l.sourceDetail : SOURCE_LABELS[l.source] },
    { k: 'Campaign', v: campaignText },
    { k: 'First touch', v: firstTouch },
    { k: 'Last touch', v: lastTouch },
    { k: 'Pages viewed', v: pagesViewed },
  ];
  const extra: Fact[] = [
    { k: 'Channel', v: cap(CHANNEL_LABELS[l.channel]) },
    ...origin.filter((f) => f.k !== 'Original source' && f.k !== 'Landing page'),
  ];
  const heardKey =
    typeof fd.heard === 'string' && fd.heard in HEARD_OPTIONS ? (fd.heard as keyof typeof HEARD_OPTIONS) : null;
  const utm: Fact[] = (['source', 'medium', 'campaign', 'content', 'term'] as const)
    .filter((k) => lead.utmFirst?.[k])
    .map((k) => ({ k: `utm_${k}`, v: lead.utmFirst![k]! }));
  if (lead.landingPage) utm.push({ k: 'landing', v: lead.landingPage.replace(/\?.*$/, '') });
  if (manual && heardKey) utm.push({ k: 'heard', v: heardKey });
  if (manual && l.sourceDetail) utm.push({ k: 'detail', v: l.sourceDetail });
  if (!utm.length) utm.push({ k: 'utm', v: 'none' });
  const note = manual
    ? `Entered in the CRM: “How did they hear about us?” ${heardKey ? HEARD_OPTIONS[heardKey].label : SOURCE_LABELS[l.source]}${l.sourceDetail ? ` (${l.sourceDetail})` : ''}.`
    : 'Captured automatically from the website form — no manual entry.';
  const shown = sessions.length > 12 ? [sessions[0]!, ...sessions.slice(-11)] : sessions;
  const visitRows = shown.map((s) => ({
    k: `Visit ${sessions.indexOf(s) + 1}`,
    v: sessionText(s, s === sessions[0], now),
  }));

  // ── Timeline: CRM activities and the website journey, newest first ──
  const timeline: TimelineItem[] = [...rows.map((r) => activityItem(r, now, created)), ...web.items];
  if (!sessions.length) {
    const stored = storedJourneyItem({ id, createdAt: l.createdAt, journey: lead.journey }, now);
    if (stored) timeline.push(stored);
  }
  timeline.sort((a, b) => b.at.localeCompare(a.at));

  return {
    status: 'ok',
    profile: {
      id,
      name,
      ini: initialsOf(name),
      stage: l.stage,
      lostFrom: (lostFrom ?? 'new') as StepStage,
      lostReason: l.stage === 'lost' ? lostReasonLabel(lead.lostReason) : null,
      priority: lead.priority,
      sub,
      contact: {
        phone,
        whatsapp,
        verified: prefs.whatsappVerified === true,
        email: lead.email ? (visible ? lead.email : maskEmail(lead.email)) : '—',
        prefers: prefs.prefers ?? (ways.length ? ways.join(', ') : '—'),
        language: languages || '—',
        timeZone: timeZoneText(lead.timeZone, now),
        telHref: visible && e164 ? `tel:${e164}` : null,
        waHref:
          visible && (prefs.whatsapp ?? e164) ? `https://wa.me/${(prefs.whatsapp ?? e164)!.replace(/\D/g, '')}` : null,
        mailHref: visible && lead.email ? `mailto:${lead.email}` : null,
      },
      details: {
        company: lead.company,
        purpose: lead.purpose ? PURPOSES[lead.purpose] : '—',
        budget: budgetText(lead.budgetMin, lead.budgetMax, fd),
      },
      ownerValue,
      owners,
      property: property.view,
      unitCode: property.unitCode,
      unitId: property.unitId,
      attribution: { facts, extra, utm, note, visits: visitRows },
      timeline,
      task,
      visits,
      reservation,
      scheduleHref: `/admin/schedule?lead=${id}`,
      dates: {
        today: addisDate(now),
        tomorrow: addisDate(addisAt(now, 1, '12:00')),
        inAWeek: addisDate(addisAt(now, 7, '12:00')),
      },
      inventoryHref: property.inventoryHref ?? '/admin/inventory',
      releaseHref: reservation ? inventoryHref({ unit: reservation.unitKey, act: 'release' }) : null,
      perms: {
        edit: can(user, 'pipeline.edit', { ownerId: l.assignedUserId }),
        assign: can(user, 'leads.assign'),
        reopen: can(user, 'leads.reopen'),
        reserve: can(user, 'units.status') && canSeeLead(user, l) && l.stage !== 'lost' && l.stage !== 'sold',
      },
      version: l.updatedAt.toISOString(),
    },
  };
}

/** The interested property: the listing's unit (code, size, price, status as Units & reservations sets it), else the project. */
async function propertyOf(
  db: DbOrTx,
  l: { listingId: string | null; projectId: string | null; projectName: string | null; unitLabel: string | null },
): Promise<{
  view: PropertyView | null;
  unitCode: string | null;
  unitId: string | null;
  inventoryHref: string | null;
}> {
  if (l.listingId) {
    const [u] = await db
      .select({
        title: t.listings.title,
        label: t.listings.projectLabel,
        code: t.units.code,
        unitId: t.units.id,
        projectId: t.units.projectId,
        shared: sql<number>`exists(select 1 from units u2 where u2.code = ${t.units.code} and u2.project_id <> ${t.units.projectId})`,
        size: t.units.sizeM2,
        price: t.units.priceEtb,
        status: t.units.status,
        project: t.projects.name,
      })
      .from(t.listings)
      .innerJoin(t.units, eq(t.units.id, t.listings.unitId))
      .innerJoin(t.projects, eq(t.projects.id, t.units.projectId))
      .where(eq(t.listings.id, l.listingId));
    if (u) {
      const [status, pillCls] = UNIT_STATUS[u.status];
      const href = inventoryUnitHref(u.code, u.projectId, !!Number(u.shared));
      return {
        unitCode: u.code,
        unitId: u.unitId,
        inventoryHref: href,
        view: {
          title: `${u.label ?? u.title.en} · ${u.code}`,
          sub: [
            `Project: ${u.project}`,
            u.size ? `${Number(u.size)} m²` : null,
            u.price ? `ETB ${millions(u.price)}` : null,
          ]
            .filter(Boolean)
            .join(' · '),
          status,
          pillCls,
          href,
        },
      };
    }
  }
  if (l.projectId && l.projectName) {
    const href = inventoryHref({ project: l.projectId });
    return {
      unitCode: null,
      unitId: null,
      inventoryHref: href,
      view: {
        title: [l.projectName, l.unitLabel].filter(Boolean).join(' · '),
        sub: 'Project interest · no unit chosen yet',
        status: null,
        pillCls: '',
        href,
      },
    };
  }
  return { view: null, unitCode: null, unitId: null, inventoryHref: null };
}

/** The lead's active reservation (read-only: Units & reservations makes, extends and releases it). */
async function activeReservation(db: DbOrTx, leadId: string, now: Date): Promise<ReservationView | null> {
  const [r] = await db
    .select({
      code: t.units.code,
      projectId: t.units.projectId,
      shared: sql<number>`exists(select 1 from units u2 where u2.code = ${t.units.code} and u2.project_id <> ${t.units.projectId})`,
      startsAt: t.reservations.startsAt,
      expiresAt: t.reservations.expiresAt,
      agent: t.users.name,
    })
    .from(t.reservations)
    .innerJoin(t.units, eq(t.units.id, t.reservations.unitId))
    .leftJoin(t.users, eq(t.users.id, t.reservations.agentId))
    .where(and(eq(t.reservations.leadId, leadId), eq(t.reservations.status, 'active')))
    .orderBy(desc(t.reservations.startsAt))
    .limit(1);
  if (!r) return null;
  return {
    unit: r.code,
    unitKey: unitKey(r.code, r.projectId, !!Number(r.shared)),
    until: dayMonth(r.expiresAt, now),
    startsOn: fullDate(r.startsAt),
    expiresOn: fullDate(r.expiresAt),
    agent: r.agent ?? '—',
    expired: r.expiresAt < now,
  };
}

/** The lead's site visits, in time order (read-only: Follow-ups & visits schedules them). */
async function visitsOf(db: DbOrTx, leadId: string, now: Date): Promise<VisitView[]> {
  const rows = await db
    .select({
      type: t.siteVisits.type,
      at: t.siteVisits.at,
      minutes: t.siteVisits.durationMinutes,
      status: t.siteVisits.status,
      outcome: t.siteVisits.outcome,
      notes: t.siteVisits.notes,
      unit: t.units.code,
      listingId: t.siteVisits.listingId,
      project: t.projects.name,
      agent: t.users.name,
    })
    .from(t.siteVisits)
    .leftJoin(t.units, eq(t.units.id, t.siteVisits.unitId))
    .leftJoin(t.projects, eq(t.projects.id, t.siteVisits.projectId))
    .leftJoin(t.users, eq(t.users.id, t.siteVisits.agentId))
    .where(eq(t.siteVisits.leadId, leadId))
    .orderBy(asc(t.siteVisits.at))
    .limit(20);
  return rows.map((v) => {
    const [status, pillCls, blue] = VISIT_STATUS[v.status];
    const past = v.status === 'completed' || v.status === 'no_show' || addisDay(v.at) < addisDay(now);
    const sub = past
      ? [`${dayMonth(v.at, now)}, ${hhmm(v.at)} Addis`, shortName(v.agent) || null, `${v.minutes} min`, v.outcome]
      : [`${weekdayDate(v.at, now)}, ${hhmm(v.at)}`, v.notes];
    return {
      // A call or a gallery meeting booked without a property is named by its kind alone.
      title: [VISIT_TYPES[v.type], v.unit ?? v.listingId ?? v.project].filter(Boolean).join(' · '),
      sub: sub.filter(Boolean).join(' · '),
      status,
      pillCls,
      blue,
    };
  });
}
