// The audit log viewer of "Reports, roles & audit" (design/CrmReports.dc.html "Audit log"; Req §10): the events of
// src/server/audit.ts as the design's rows (when, who, action, record, detail), with its filter groups, the top bar's
// search, a date range and pages, and the same rows as CSV (audited as an export). Super Admin (`audit.view`).
//
//   const page = await auditPage(db, q, now);     // { rows, total, page, pages }
//   const csv = await auditCsv(db, user, q, now); // { csv, count }, audited as report.exported "audit_log"
import 'server-only';
import { inArray } from 'drizzle-orm';
import { SOURCE_LABELS } from '@/lib/attribution/vocabulary';
import { UNIT_STATUS_LABELS, priceM, type UnitStatusKey } from '@/lib/crm/inventory';
import { lostReasonLabel } from '@/lib/crm/lead-profile';
import { stageName } from '@/lib/crm/pipeline';
import {
  AUDIT_PAGE_SIZE,
  reportDef,
  REPORT_KEYS,
  type AuditRow,
  type ReportKey,
  type ReportsQuery,
} from '@/lib/crm/reports';
import { addisDateStart } from '@/lib/crm/period';
import { STATUS_VIEW, type ProjectStatusKey } from '@/lib/crm/projects';
import { VISIT_STATUS_LABELS, type VisitStatusKey } from '@/lib/crm/schedule';
import { dayMonth, hhmm, weekdayDate } from '@/lib/crm/time';
import { rateLine, rateNumber } from '@/lib/currency';
import { audit, auditKind, countAuditEvents, listAuditEvents, type AuditFilter, type AuditKind } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { ROLE_LABELS, isRole } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { shortName } from '@/server/leads/inbox';
import { csvCell, csvText } from './csv';

const DAY = 86_400_000;
/** At most this many events in one CSV. */
export const AUDIT_CSV_MAX = 10_000;

/** The design's pill per group (`pc`). */
const PILL: Record<AuditKind | 'other', string> = {
  status: 'p p-ok',
  assign: 'p p-warn',
  res: 'p p-warn',
  user: 'p p-ok',
  other: 'p p-ok',
};

/** The design's action words ("Status change", "Assignment"…), and ours for the actions its sample doesn't show. */
const ACTION_LABELS: Record<string, string> = {
  'lead.stage_changed': 'Status change',
  'lead.qualified': 'Status change',
  'lead.reopened': 'Reopened',
  'lead.assigned': 'Assignment',
  'lead.escalated': 'Escalation',
  'lead.created': 'Lead created',
  'lead.merged': 'Merge',
  'routing_rule.changed': 'Routing rule',
  'lead.activity_logged': 'Activity',
  'lead.priority_changed': 'Priority',
  'task.created': 'Follow-up',
  'task.completed': 'Follow-up',
  'task.reopened': 'Follow-up',
  'task.rescheduled': 'Follow-up',
  'article.created': 'Article',
  'article.updated': 'Article',
  'article.featured_changed': 'Featured article',
  'article.status_changed': 'Article status',
  'article.published': 'Article published',
  'article.unpublished': 'Article unpublished',
  'brief.scheduled': 'Monthly brief',
  'brief.sent': 'Monthly brief',
  'lead.data_exported': 'Data export',
  'lead.erased': 'Erasure',
  'report.exported': 'Export',
  'auth.signed_in': 'Sign-in',
  'auth.sign_in_failed': 'Failed sign-in',
  'auth.locked_out': 'Lockout',
  'view_as.started': 'View as',
  'view_as.ended': 'View as',
  'visit.requested': 'Site visit',
  'visit.created': 'Site visit',
  'visit.status_changed': 'Site visit',
  'visit.rescheduled': 'Site visit',
  'visit.reassigned': 'Assignment',
  'visit.reminder_sent': 'Site visit',
  'unit.created': 'Unit created',
  'unit.visibility_changed': 'Website',
  'unit.price_changed': 'Price',
  'unit.size_changed': 'Unit size',
  'listing.created': 'Listing',
  'listing.deleted': 'Listing',
  'listing.updated': 'Listing',
  'listing.featured_changed': 'Listing',
  'listing.photos_changed': 'Photos',
  'floor_plan.changed': 'Floor plan',
  'media.uploaded': 'Upload',
  'page.published': 'Website page',
  'contact_details.changed': 'Contact details',
  'social_links.changed': 'Social links',
  'page_text.changed': 'Page text',
  'media.described': 'Photo',
  'site.saved': 'Site',
  'site.removed': 'Site',
  'exchange_rate.set': 'Exchange rate',
  'currency.offered': 'Currencies',
  'content_list.changed': 'Website content',
  'project.created': 'Project',
  'project.deleted': 'Project',
  'project.updated': 'Project',
  'project.status_changed': 'Project status',
  'project.visibility_changed': 'Project',
  'project.plan_changed': 'Payment plan',
  'project.progress_changed': 'Construction',
  'project.milestones_changed': 'Milestones',
  'project.photos_changed': 'Photos',
  'project.list_messaged': 'Message',
  'unit_type.price_changed': 'Price',
  'unit_type.created': 'Unit type',
  'site_update.posted': 'Site update',
  'site_update.followers_notified': 'Site update',
  'capture_form.changed': 'Capture form',
  'campaign.created': 'Campaign',
  'campaign.updated': 'Campaign',
  'campaign.spend_changed': 'Campaign spend',
  'tracked_link.created': 'Tracked link',
  'tracked_link.updated': 'Tracked link',
  'tracked_link.archived': 'Tracked link',
  'tracked_link.restored': 'Tracked link',
  'menu_item.changed': 'Menu',
  'company_setting.changed': 'Website content',
  'job_role.changed': 'Open role',
  'job_role.created': 'Open role',
  'application.stage_changed': 'Application',
};
const actionLabel = (action: string) =>
  ACTION_LABELS[action] ??
  (action.startsWith('reservation.')
    ? 'Reservation'
    : action.startsWith('unit.')
      ? 'Unit status'
      : action.startsWith('user.')
        ? 'User change'
        : action);

/** What exported reports are called in the log ("Marketing source report"). */
function exportName(entityId: string): string {
  if (entityId === 'leads') return 'Leads inbox';
  if (entityId === 'pipeline') return 'Pipeline selection';
  if (entityId === 'audit_log') return 'Audit log';
  if (entityId === 'subscribers') return 'Monthly brief subscribers';
  // CrmProjects' "Export CSV": `project-list:<project>:<launch|waitlist>`.
  const list = /^project-list:([^:]+):(launch|waitlist)$/.exec(entityId);
  if (list) return `${list[2] === 'launch' ? 'Launch list' : 'Waitlist & followers'} (${list[1]})`;
  const key = entityId.replace(/^report:/, '');
  return (REPORT_KEYS as string[]).includes(key) ? `${reportDef(key as ReportKey).title} report` : entityId;
}

type Json = Record<string, unknown> | null;
const obj = (v: unknown): Json =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const stage = (v: unknown) => {
  const s = str(v);
  try {
    return s ? stageName(s as t.LeadStage) : '—';
  } catch {
    return s;
  }
};
const roleName = (v: unknown) => (isRole(v) ? ROLE_LABELS[v] : str(v) || '—');

/** A visit's time in the log: "Mon 9 Nov 10:00". */
const visitWhen = (v: unknown) => {
  const d = new Date(str(v));
  return Number.isNaN(d.getTime()) ? '—' : `${weekdayDate(d)} ${hhmm(d)}`;
};
/** A reservation's day in the log: "4 Nov". */
const shortDay = (v: unknown) => {
  const d = new Date(str(v));
  return Number.isNaN(d.getTime()) ? '—' : dayMonth(d);
};
/** A project's status in the log ("Under construction"). */
const projectStatus = (v: unknown) => STATUS_VIEW[str(v) as ProjectStatusKey]?.label ?? (str(v) || '—');
/** "30 / 50 / 20 · 8 installments", or "none". */
const planWords = (v: Json) =>
  v && typeof v.p0 === 'number'
    ? `${Number(v.p0)} / ${Number(v.p1)} / ${Number(v.p2)} · ${Number(v.n)} installments`
    : 'none';
/** "ETB 21.4M", or "—". */
const priceText = (v: unknown) => (typeof v === 'number' ? `ETB ${priceM(v)}M` : '—');
const sizeText = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : `${Number(v)} m²`);
/** An article's state in the log ("In review"). */
const ARTICLE_STATUS_WORDS: Record<string, string> = {
  draft: 'Draft',
  in_review: 'In review',
  scheduled: 'Scheduled',
  published: 'Published',
};
const articleStatus = (v: unknown) => ARTICLE_STATUS_WORDS[str(v)] ?? (str(v) || '—');
/** "title, description and SEO title". */
const listOf = (v: unknown) => {
  const items = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  if (items.length <= 1) return items[0] ?? 'nothing';
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
};
/** "2 photos added · 1 removed · new cover · alt text". */
function photosText(after: Json): string {
  const parts: string[] = [];
  const added = Number(after?.added ?? 0);
  const removed = Number(after?.removed ?? 0);
  if (added) parts.push(`${added} photo${added === 1 ? '' : 's'} added`);
  if (removed) parts.push(`${removed} removed`);
  if (after?.cover) parts.push('new cover');
  else if (after?.reordered) parts.push('reordered');
  if (after?.alt) parts.push('alt text');
  return parts.join(' · ') || 'Photos updated';
}
/** "Room labels changed · Bole Sky Residences 3 bed", "Plan file attached (PDF)". */
function planText(after: Json): string {
  const what =
    after?.change === 'removed'
      ? 'Floor plan removed'
      : after?.change === 'added'
        ? after?.drawing
          ? 'Floor plan added with its drawing'
          : `Floor plan added from the “${str(after?.layoutName)}” layout`
        : after?.change === 'rooms'
          ? 'Room labels changed'
          : after?.change === 'file_removed'
            ? 'Plan file removed'
            : `Plan file ${after?.change === 'file_replaced' ? 'replaced' : 'attached'} (${str(after?.format).toUpperCase()})`;
  return [what, str(after?.unitType), after?.copied ? 'own copy of a shared plan' : ''].filter(Boolean).join(' · ');
}
const unitStatus = (v: unknown) => UNIT_STATUS_LABELS[str(v) as UnitStatusKey] ?? (str(v) || 'Available');
const visitStatus = (v: unknown) => VISIT_STATUS_LABELS[str(v) as VisitStatusKey] ?? (str(v) || '—');
const agentText = (side: Json, n: Names) => shortName(n.users.get(str(side?.agentId))) || 'No agent';

type Names = { users: Map<string, string>; teams: Map<string, string>; units: Map<string, string> };

/** The people, desks and units the events name, in one query each. */
async function namesOf(db: DbOrTx, events: Event[]): Promise<Names> {
  const userIds = new Set<string>();
  const teamIds = new Set<string>();
  const unitIds = new Set<string>();
  for (const e of events) {
    if (e.entity === 'user' && e.entityId !== '-') userIds.add(e.entityId);
    if (e.entity === 'unit') unitIds.add(e.entityId);
    for (const side of [obj(e.before), obj(e.after)]) {
      if (!side) continue;
      for (const k of ['userId', 'ownerId', 'agentId']) if (str(side[k])) userIds.add(str(side[k]));
      if (str(side.teamId)) teamIds.add(str(side.teamId));
      if (str(side.unitId)) unitIds.add(str(side.unitId));
    }
  }
  const [users, teams, units] = await Promise.all([
    userIds.size
      ? db
          .select({ id: t.users.id, name: t.users.name })
          .from(t.users)
          .where(inArray(t.users.id, [...userIds]))
      : Promise.resolve([]),
    teamIds.size
      ? db
          .select({ id: t.teams.id, name: t.teams.name })
          .from(t.teams)
          .where(inArray(t.teams.id, [...teamIds]))
      : Promise.resolve([]),
    unitIds.size
      ? db
          .select({ id: t.units.id, code: t.units.code })
          .from(t.units)
          .where(inArray(t.units.id, [...unitIds]))
      : Promise.resolve([]),
  ]);
  return {
    users: new Map(users.map((u) => [u.id, u.name])),
    teams: new Map(teams.map((x) => [x.id, x.name])),
    units: new Map(units.map((u) => [u.id, u.code])),
  };
}

type Event = Awaited<ReturnType<typeof listAuditEvents>>[number];

/** "Selam T. · Bole Sky team", "Unassigned". */
function ownerText(side: Json, n: Names): string {
  if (!side) return 'Unassigned';
  const user = n.users.get(str(side.userId));
  const team = n.teams.get(str(side.teamId));
  return [user ? shortName(user) : '', team ?? ''].filter(Boolean).join(' · ') || 'Unassigned';
}

/** The record column: a lead's ID, a person's name, a unit's code, a report's name. */
function recordOf(e: Event, n: Names): string {
  if (e.entity === 'user') {
    const after = obj(e.after);
    return n.users.get(e.entityId) ?? (str(after?.email) || e.entityId);
  }
  if (e.entity === 'unit') return n.units.get(e.entityId) ?? e.entityId;
  if (e.entity === 'report') return exportName(e.entityId);
  if (e.entity === 'article') return str(obj(e.after)?.title) || e.entityId;
  if (e.entity === 'newsletter_issue') return str(obj(e.after)?.name) || e.entityId;
  if (e.entity === 'routing_rule') return str(obj(e.after)?.name) || e.entityId;
  if (e.entity === 'capture_form' || e.entity === 'campaign') return str(obj(e.after)?.name) || e.entityId;
  if (e.entity === 'tracked_link') return `/go/${str(obj(e.after)?.code) || e.entityId}`;
  if (e.entity === 'media') {
    const a = obj(e.after);
    return (
      str(a?.listingId) ||
      str(a?.projectName) ||
      str(a?.articleTitle) ||
      (str(a?.menuItem) && `Menu · ${str(a?.menuItem)}`) ||
      'Media'
    );
  }
  if (e.entity === 'floor_plan') return str(obj(e.after)?.name) || e.entityId;
  if (e.entity === 'project' || e.entity === 'site_update') return str(obj(e.after)?.name) || e.entityId;
  if (e.entity === 'menu_item' || e.entity === 'job_role') return str(obj(e.after)?.name) || e.entityId;
  if (e.entity === 'site_setting') return COMPANY_SETTINGS[e.entityId] ?? e.entityId;
  if (e.entity === 'unit_type') {
    const after = obj(e.after);
    return [str(after?.projectName), str(after?.label)].filter(Boolean).join(' · ') || e.entityId;
  }
  return e.entityId;
}

/** Menu, about & careers' settings in the record column. */
const COMPANY_SETTINGS: Record<string, string> = {
  currencies: 'Currencies on the website',
  'nav.phone_quick_links': 'Phone menu quick links',
  'about.figures': 'About · headline figures',
  'about.timeline': 'About · timeline',
  'about.leadership': 'About · leadership',
};

/** The detail column, as the design words it ("New → Contacted", "Role Viewer → Sales Agent", "CSV · 214 rows"). */
function detailOf(e: Event, n: Names): string {
  const before = obj(e.before);
  const after = obj(e.after);
  switch (e.action) {
    case 'lead.stage_changed': {
      const reason = str(after?.lostReason);
      return `${stage(before?.stage)} → ${stage(after?.stage)}${reason ? ` · ${lostReasonLabel(reason)}` : ''}`;
    }
    case 'lead.qualified':
      return `${stage(before?.stage)} → Qualified`;
    case 'lead.reopened':
      return `Lost → ${stage(after?.stage)}`;
    case 'lead.assigned':
      if (!before && str(after?.rule)) return `Website form → ${ownerText(after, n)} (${str(after?.rule)})`;
      return `${ownerText(before, n)} → ${ownerText(after, n)}`;
    case 'lead.escalated':
      return `No first contact after ${Number(after?.escalatedAfterMin ?? 0)} min → Sales Manager notified`;
    case 'lead.created': {
      const source = str(after?.source) as t.LeadSource;
      return `Added by staff · heard via ${SOURCE_LABELS[source] ?? (source || 'unknown')}`;
    }
    case 'lead.merged':
      return str(after?.mergedInto)
        ? `Merged into ${str(after?.mergedInto)}`
        : `Kept, with ${str(obj(before?.merged)?.id)} merged in`;
    case 'routing_rule.changed':
      return after?.enabled ? 'Switched on' : 'Switched off';
    case 'lead.activity_logged':
      return `${str(after?.kind) || 'Activity'} logged`;
    case 'lead.priority_changed':
      return `${str(before?.priority) || '—'} → ${str(after?.priority) || '—'}`;
    case 'task.created':
      return `${str(after?.title) || 'Follow-up'} · for ${shortName(n.users.get(str(after?.ownerId))) || 'nobody'}`;
    case 'task.completed':
      return 'Marked done';
    case 'task.reopened':
      return 'Marked not done';
    case 'task.rescheduled':
      return 'Rescheduled';
    // Insights & newsroom (src/server/content/manage.ts): "Draft → Published", "Title, Excerpt changed".
    case 'article.created':
      return 'Draft article · not published';
    case 'article.updated':
    case 'article.featured_changed':
      return `${listOf(Object.keys(after ?? {}).filter((k) => k !== 'title' && k !== 'replaced'))} changed`;
    case 'article.status_changed':
    case 'article.published':
    case 'article.unpublished':
      return `${articleStatus(before?.status)} → ${articleStatus(after?.status)}${e.userId === null ? ' · at its scheduled time' : ''}`;
    case 'brief.scheduled':
      return `Scheduled for ${shortDay(after?.at)} 08:00 · ${Number(after?.articles ?? 0)} articles`;
    case 'brief.sent':
      return `Emailed to ${Number(after?.emailed ?? 0)} subscribers · ${Number(after?.articles ?? 0)} articles`;
    case 'report.exported': {
      const rows = Number(after?.count ?? 0);
      const total = after?.total;
      return `CSV · ${rows} row${rows === 1 ? '' : 's'}${typeof total === 'number' ? ` · total ${total}` : ''}`;
    }
    case 'lead.data_exported':
      return 'Personal data exported';
    case 'lead.erased':
      return 'Personal data erased';
    case 'user.invited':
      return `Invited as ${roleName(after?.role)}`;
    case 'user.invite_resent':
      return `Invitation sent again · ${roleName(after?.role)}`;
    case 'user.invite_accepted':
      return 'Invitation accepted';
    case 'user.created':
      return `Account created · ${roleName(after?.role)}`;
    case 'user.role_changed':
      return `Role ${roleName(before?.role)} → ${roleName(after?.role)}`;
    case 'user.teams_changed':
      return 'Teams changed';
    case 'user.deactivated':
      return 'Deactivated · signed out';
    case 'user.reactivated':
      return 'Reactivated';
    case 'user.two_factor_enabled':
      return '2-step login turned on';
    case 'user.two_factor_reset':
      return '2-step login reset · signed out';
    case 'user.password_reset':
      return 'Password reset';
    case 'auth.signed_in':
      return `Signed in${str(after?.method) && after?.method !== 'password' ? ` with ${str(after?.method).replace('_', ' ')}` : ''}`;
    case 'auth.sign_in_failed':
      return `${str(after?.email)} · attempt ${Number(after?.failures ?? 1)}`;
    case 'auth.locked_out':
      return `${str(after?.email)} · locked for ${Number(after?.minutes ?? 15)} min`;
    case 'view_as.started': {
      const who = n.users.get(str(after?.userId));
      return `Viewing as ${roleName(after?.role)}${who ? ` (${shortName(who)})` : ''}`;
    }
    case 'view_as.ended':
      return 'Stopped viewing as';
    // Follow-ups & visits: "Booked for Mon 9 Nov 10:00 · Dawit M.", "Scheduled → Completed · Liked the terrace"
    case 'visit.requested':
      return `Website booking for ${visitWhen(after?.at)}${after?.dayOnly ? ' (day only: time to confirm)' : ''}`;
    case 'visit.created':
      return `Booked for ${visitWhen(after?.at)} · ${agentText(after, n)} · ${visitStatus(after?.status)}`;
    case 'visit.status_changed': {
      const outcome = str(after?.outcome);
      return `${visitStatus(before?.status)} → ${visitStatus(after?.status)}${outcome ? ` · ${outcome}` : ''}`;
    }
    case 'visit.rescheduled':
      return `${visitWhen(before?.at)} → ${visitWhen(after?.at)}${after?.status === 'confirmed' ? ' · confirmed' : ''}`;
    case 'visit.reassigned':
      return `${agentText(before, n)} → ${agentText(after, n)}`;
    case 'visit.reminder_sent':
      return 'Reminder opened in WhatsApp';
    // Units & reservations (src/server/inventory/*), on the unit: "Reserved for GS-000117 until 4 Nov",
    // "Released · returned to Available" (the design's sample rows).
    case 'reservation.created':
      return `Reserved for ${str(after?.leadId)} until ${shortDay(after?.expiresAt)}`;
    case 'reservation.extended':
      return `Extended by ${Number(after?.days ?? 0)} days · until ${shortDay(after?.expiresAt)}`;
    case 'reservation.released':
      return `Released · returned to Available${str(after?.reason) ? ` · ${str(after?.reason)}` : ''}`;
    case 'reservation.expired':
      return 'Expiry confirmed · returned to Available';
    case 'unit.sold': {
      const price = Number(after?.priceEtb ?? 0);
      return `${unitStatus(before?.status)} → Sold${str(after?.leadId) ? ` · ${str(after?.leadId)}` : ''}${price ? ` · ETB ${priceM(price)}M` : ''}`;
    }
    case 'unit.unsold':
      return `Sale voided · returned to Available · ${str(after?.reason)}`;
    case 'unit.created':
      return `Unit created · ${after?.source === 'csv' ? 'CSV upload' : 'generator'}`;
    case 'unit.visibility_changed':
      return after?.live ? 'Shown on the website' : 'Hidden from the website';
    case 'unit.price_changed':
      return `Price updated ${priceText(before?.priceEtb)} → ${priceText(after?.priceEtb).replace('ETB ', '')}`;
    case 'unit.size_changed':
      return `Size updated ${sizeText(before?.sizeM2)} → ${sizeText(after?.sizeM2)}`;
    case 'listing.deleted':
      return `Deleted · ${str(after?.code) || 'its unit'} is free for a new listing`;
    case 'listing.created':
      return `Draft listing for ${str(after?.code) || 'a unit'} · not published`;
    case 'listing.updated':
      return `Changed ${listOf(after?.fields)}`;
    case 'listing.featured_changed':
      return after?.featured ? 'Featured on Home' : 'Removed from Home';
    case 'listing.photos_changed':
      return photosText(after);
    case 'floor_plan.changed':
      return planText(after);
    case 'media.uploaded':
      return after?.kind === 'plan'
        ? `Plan file uploaded (${str(after?.format).toUpperCase()})`
        : `Photo uploaded · ${Number(after?.width ?? 0)} × ${Number(after?.height ?? 0)}`;
    // Projects (src/server/projects/*): "Under construction → Ready to move", "Payment plan 30/50/20 → 25/55/20".
    case 'project.created':
      return 'Draft project · not published';
    case 'project.deleted':
      return `Deleted · it had no units, enquiries or visits${str(after?.teamRemoved) ? ` · its empty team (${str(after?.teamRemoved)}) too` : ''}`;
    case 'project.updated':
      return `Changed ${listOf(after?.fields)}`;
    case 'project.status_changed':
      // `auto`: the system's own change, when the last unit was sold or a sale was undone.
      return `${projectStatus(before?.status)} → ${projectStatus(after?.status)}${str(after?.auto) ? ` · by itself: ${str(after?.auto)}` : ''}`;
    case 'project.visibility_changed':
      return after?.published ? 'Published on the Projects page' : 'Hidden from the Projects page';
    case 'project.plan_changed':
      return `Payment plan ${planWords(before)} → ${planWords(after)}`;
    case 'project.progress_changed':
      return `Progress ${Number(before?.prog ?? 0)}% → ${Number(after?.prog ?? 0)}% · ${Number(after?.built ?? 0)} of ${Number(after?.floors ?? 0)} floors built`;
    case 'project.milestones_changed':
      return `Milestones: ${listOf(after?.changes)}`;
    case 'page.published':
      return `${str(after?.page) || 'Page'} published: ${listOf(after?.changed)}`;
    case 'contact_details.changed':
    case 'social_links.changed':
      return `Published: ${listOf(after?.fields)}`;
    case 'content_list.changed': {
      const title = str(after?.list);
      return `${str(after?.page)} › ${title.charAt(0).toLowerCase() + title.slice(1)}: ${Number(after?.count ?? 0)} published`;
    }
    case 'media.described':
      return `Described ${str(after?.file) || 'a photo'}: “${str(after?.alt)}”`;
    case 'site.saved': {
      const name = str(after?.name);
      if (after?.created) return `Added ${name}`;
      const parts = [
        str(before?.name) && str(before?.name) !== name ? `renamed from ${str(before?.name)}` : '',
        before?.lat !== after?.lat || before?.lng !== after?.lng ? 'moved on the map' : '',
      ].filter(Boolean);
      return `${name}: ${parts.join(', ') || 'saved'}`;
    }
    case 'site.removed':
      return `Removed ${str(before?.name)}`;
    case 'exchange_rate.set': {
      const was = Number(before?.rate);
      const line = rateLine({ code: str(after?.code), rate: Number(after?.rate) });
      return was > 0 && was !== Number(after?.rate) ? `${line} (was ETB ${rateNumber(was)})` : line;
    }
    case 'currency.offered': {
      const codes = (v: unknown) => (Array.isArray(v) && v.length ? v.join(', ') : 'none');
      return `On the website: ${codes(after?.offered)} (was ${codes(before?.offered)})`;
    }
    case 'page_text.changed': {
      const texts = Array.isArray(after?.texts) ? (after.texts as { text?: unknown; language?: unknown }[]) : [];
      const first = texts[0];
      const more = texts.length - 1;
      const short = (v: unknown) => (str(v).length > 60 ? `${str(v).slice(0, 59)}…` : str(v));
      return first
        ? `Reworded “${short(first.text)}” (${str(first.language)})${more > 0 ? ` and ${more} more` : ''}`
        : 'Reworded the website’s text';
    }
    case 'project.photos_changed':
      return photosText(after);
    case 'project.list_messaged':
      return `${after?.list === 'launch' ? 'Launch invitation' : 'Waitlist message'} emailed to ${Number(after?.emailed ?? 0)} · “${str(after?.subject)}”`;
    case 'unit_type.price_changed': {
      const kept = Number(after?.kept ?? 0);
      return `Price updated ${priceText(before?.priceEtb)} → ${priceText(after?.priceEtb).replace('ETB ', '')} · ${Number(after?.units ?? 0)} available units${kept ? ` (${kept} priced on their own kept theirs)` : ''}`;
    }
    case 'unit_type.created':
      return `Unit type added · ${str(after?.category)}`;
    case 'site_update.posted': {
      const photos = Number(after?.photos ?? 0);
      return `Posted · ${str(after?.month)}${photos ? ` · ${photos} photo${photos === 1 ? '' : 's'}` : ''}${after?.notify ? ' · followers to be emailed' : ''}`;
    }
    case 'capture_form.changed':
      return after?.enabled ? 'Form switched on' : 'Form paused';
    case 'campaign.created':
      return `Added · UTM ${str(after?.utm)}`;
    case 'campaign.updated':
      return `Changed ${Object.keys(after ?? {})
        .filter((k) => k !== 'name' || before?.name !== undefined)
        .join(', ')}`.slice(0, 160);
    case 'campaign.spend_changed': {
      const amount = (v: unknown) => (typeof v === 'number' ? `ETB ${v.toLocaleString('en-US')}` : '—');
      return `${str(after?.month)} spend ${amount(before?.amountEtb)} → ${amount(after?.amountEtb)}`;
    }
    case 'tracked_link.created':
      return [
        str(after?.placement),
        [str(after?.source), str(after?.medium), str(after?.campaign)].filter(Boolean).join(' / '),
      ]
        .filter(Boolean)
        .join(' · ');
    case 'tracked_link.updated':
      return Object.keys(after ?? {})
        .filter((k) => k !== 'code')
        .map((k) => `${k} ${str(before?.[k]) || '—'} → ${str(after?.[k]) || '—'}`)
        .join(' · ')
        .slice(0, 160);
    case 'tracked_link.archived':
      return 'Archived · keeps redirecting';
    case 'tracked_link.restored':
      return 'Restored';
    // Menu, about & careers (src/server/company/manage.ts).
    case 'menu_item.changed':
      return `Published: ${Object.keys(after ?? {})
        .filter((k) => k !== 'name')
        .join(', ')}`;
    case 'company_setting.changed':
      return 'Published';
    case 'job_role.changed':
      return after?.open ? 'On the site' : 'Off the site';
    case 'job_role.created':
      return `New role · ${after?.open ? 'on the site' : 'off the site'}`;
    case 'application.stage_changed': {
      const s = (v: unknown) => str(v).charAt(0).toUpperCase() + str(v).slice(1);
      return `${s(before?.stage)} → ${s(after?.stage)}`;
    }
    case 'site_update.followers_notified':
      return `Emailed to ${Number(after?.emailed ?? 0)} follower${Number(after?.emailed) === 1 ? '' : 's'}${Number(after?.failed) ? ` · ${Number(after?.failed)} failed` : ''}`;
    default:
      if (before && after) return `${JSON.stringify(before)} → ${JSON.stringify(after)}`.slice(0, 160);
      return after ? JSON.stringify(after).slice(0, 160) : '';
  }
}

/** The design's "1 Nov 10:42". */
export const auditWhen = (at: Date, now: Date) => `${dayMonth(at, now)} ${hhmm(at)}`;

function rowOf(e: Event, n: Names, now: Date): AuditRow {
  return {
    id: e.id,
    when: auditWhen(e.at, now),
    who: e.userId ? shortName(e.userName) || 'Deleted user' : 'System',
    act: actionLabel(e.action),
    pCls: PILL[auditKind(e.action)],
    rec: recordOf(e, n),
    det: detailOf(e, n),
  };
}

/** The viewer's filter from the page's query: the group, the search, the date range (Addis days, inclusive). */
export function auditFilterOf(q: Pick<ReportsQuery, 'au' | 'q' | 'auFrom' | 'auTo'>): AuditFilter {
  const from = q.auFrom ? addisDateStart(q.auFrom) : null;
  const toDay = q.auTo ? addisDateStart(q.auTo) : null;
  return {
    kind: q.au === 'all' ? undefined : q.au,
    search: q.q || undefined,
    from: from ?? undefined,
    to: toDay ? new Date(toDay.getTime() + DAY) : undefined,
  };
}

export async function auditPage(
  db: DbOrTx,
  q: Pick<ReportsQuery, 'au' | 'q' | 'auFrom' | 'auTo' | 'aup'>,
  now = new Date(),
): Promise<{ rows: AuditRow[]; total: number; page: number; pages: number }> {
  const filter = auditFilterOf(q);
  const total = await countAuditEvents(db, filter);
  const pages = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE));
  const page = Math.min(q.aup, pages);
  const events = await listAuditEvents(db, {
    ...filter,
    limit: AUDIT_PAGE_SIZE,
    offset: (page - 1) * AUDIT_PAGE_SIZE,
  });
  const names = await namesOf(db, events);
  return { rows: events.map((e) => rowOf(e, names, now)), total, page, pages };
}

/** Every event matching the viewer's filters (up to 10,000) as CSV, audited as an export of the audit log. */
export async function auditCsv(
  db: DbOrTx,
  user: CrmUser,
  q: Pick<ReportsQuery, 'au' | 'q' | 'auFrom' | 'auTo'>,
  now = new Date(),
): Promise<{ csv: string; count: number }> {
  const filter = auditFilterOf(q);
  const events = await listAuditEvents(db, { ...filter, limit: AUDIT_CSV_MAX });
  const names = await namesOf(db, events);
  const header = [
    'ID',
    'When (UTC)',
    'When (Addis Ababa)',
    'User',
    'Action',
    'Group',
    'Code',
    'Record',
    'Detail',
    'IP',
  ];
  const lines = events.map((e) => {
    const r = rowOf(e, names, now);
    return [
      e.id,
      e.at,
      r.when,
      e.userId ? (e.userName ?? 'Deleted user') : 'System',
      r.act,
      auditKind(e.action),
      e.action,
      r.rec,
      r.det,
      e.ip,
    ]
      .map(csvCell)
      .join(',');
  });
  await audit(db, {
    actorId: user.actor.id,
    action: 'report.exported',
    entity: 'report',
    entityId: 'audit_log',
    after: { count: events.length, filters: { group: q.au, search: q.q, from: q.auFrom, to: q.auTo } },
    ip: user.ip,
    at: now,
  });
  return { csv: csvText(header, lines), count: events.length };
}
