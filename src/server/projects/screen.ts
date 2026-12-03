// Projects (design/CrmProjects.dc.html): everything the screen shows, from MySQL.
// - the figures: projects under construction, units available across the selling projects (computed from units:
//   Req §6), people on launch lists (the sign-ups recorded before this CRM + the website's launch-list leads), people
//   following construction updates (`project_followers`), and the delivery record the Projects page shows;
// - the status tabs with their counts, and every project (sort order) with its cover, progress and availability;
// - the selected project (`?project=<slug>`, else the design's default, Sarbet Heights, else the first listed): its
//   overview, unit types with their list price and computed availability, payment plan, construction progress,
//   milestones and site updates, and its launch list or waitlist and followers in the user's lead scope.
// Everyone who opens the screen sees every project (Properties & projects is at least "View only" for every role);
// the people on its lists are the user's leads ("Own records": their own; none for a Content Editor) with contact
// details masked for the roles that don't see them (contactVisible).
import 'server-only';
import { and, asc, count, desc, eq, inArray, isNull, like, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';
import { SOURCE_LABELS } from '@/lib/attribution/vocabulary';
import { inventoryHref } from '@/lib/crm/inventory';
import {
  LIST_ROWS,
  MILESTONE_VALUES,
  STATUS_TABS,
  TYPE_LABEL,
  budgetText,
  millions,
  type ListRow,
  type ListView,
  type Milestone,
  type ProjectDetail,
  type ProjectRow,
  type ProjectStatusKey,
  type ProjectTypeKey,
  type ProjectsData,
  type ProjectsQuery,
  type SiteUpdate,
} from '@/lib/crm/projects';
import { addisDate, agoText, dayMonth } from '@/lib/crm/time';
import { placeOf } from '@/lib/site/geo';
import { monthYear, handedOverOnTime } from '@/lib/site/project-search';
import { updateDate } from '@/lib/site/project-page';
import type { CrmUser } from '@/server/auth/guards';
import { can, contactVisible, maskEmail, maskPhone, scopeOf } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { SITE_POINT } from '@/server/sites/point';
import { siteOptions } from '@/server/sites/sites';
import { projectGallery } from './gallery';
import { scopeWhere, shortName } from '@/server/leads/inbox';

const DAY = 86_400_000;
/** The design's default selection. */
export const DEFAULT_PROJECT = 'sarbet-heights';
/** How many site updates the editor lists (newest first). */
const UPDATES_LISTED = 12;
const likeText = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const num = (v: number | string | null | undefined) => (v === null || v === undefined ? 0 : Number(v));
const editor = alias(t.users, 'editor');

/** The launch-list and waitlist leads the Projects page counts: not deleted, merged or a duplicate of another. */
export const listLeads = (form: 'launch_list' | 'waitlist') =>
  and(
    eq(t.leads.captureForm, form),
    isNull(t.leads.deletedAt),
    isNull(t.leads.mergedInto),
    isNull(t.leads.duplicateOf),
  )!;
/** Followers who still get updates. */
export const liveFollower = isNull(t.projectFollowers.unsubscribedAt);
export const isEmail = (contact: string) => contact.includes('@');

/** The top bar's search: the project's name, slug, ID or area. */
function searchWhere(q: string): SQL | undefined {
  const text = q.trim();
  if (!text) return undefined;
  const w = likeText(text);
  return or(like(t.projects.name, w), like(t.projects.slug, w), like(t.projects.id, w), like(t.projects.area, w));
}

/** Every project with its cover and its availability (computed from units). */
async function projectRows(db: DbOrTx, where: SQL | undefined) {
  const rows = await db
    .select({
      id: t.projects.id,
      slug: t.projects.slug,
      name: t.projects.name,
      area: t.projects.area,
      type: t.projects.type,
      status: t.projects.status,
      progress: t.projects.progressPercent,
      handover: t.projects.handoverLabel,
      launchAt: t.projects.launchAt,
      published: t.projects.published,
      standalone: t.projects.standalone,
      deliveryRecord: t.projects.deliveryRecord,
      launch: t.projects.launch,
      mapPosition: t.projects.mapPosition,
      lat: t.projects.lat,
      lng: t.projects.lng,
      ...SITE_POINT,
      url: t.media.url,
      width: t.media.width,
      height: t.media.height,
      total:
        sql<number>`coalesce((select sum(a.total) from unit_type_availability a where a.project_id = ${t.projects.id}), 0)`.mapWith(
          Number,
        ),
      avail:
        sql<number>`coalesce((select sum(a.available) from unit_type_availability a where a.project_id = ${t.projects.id}), 0)`.mapWith(
          Number,
        ),
    })
    .from(t.projects)
    .leftJoin(t.media, eq(t.media.id, t.projects.coverMediaId))
    .where(where)
    .orderBy(asc(t.projects.sortOrder), asc(t.projects.id));
  return rows;
}
type Row = Awaited<ReturnType<typeof projectRows>>[number];

const launchText = (r: { status: string; launchAt: Date | null }) =>
  r.status === 'coming_soon' && r.launchAt ? monthYear(r.launchAt.toISOString()) : null;

function rowView(r: Row): ProjectRow {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    img: r.url ? { url: r.url, width: r.width, height: r.height } : null,
    area: r.area,
    type: TYPE_LABEL[r.type as ProjectTypeKey],
    status: r.status as ProjectStatusKey,
    hand: r.handover ?? '',
    prog: r.progress,
    launch: launchText(r),
    avail: r.avail,
    total: r.total,
    published: r.published,
    standalone: r.standalone,
  };
}

/** "Oct 2026 · emailed to 12 followers" and the like, for an update posted in this CRM. */
function sentText(u: { postedBy: string | null; notifyFollowers: boolean; followersNotified: number | null }) {
  if (!u.postedBy) return null;
  if (!u.notifyFollowers) return 'not sent to followers';
  if (u.followersNotified === null) return 'sending to followers…';
  return `emailed to ${u.followersNotified} follower${u.followersNotified === 1 ? '' : 's'}`;
}

/** The project's site updates, newest first, with their photos. */
export async function siteUpdatesOf(db: DbOrTx, projectId: string, limit = UPDATES_LISTED): Promise<SiteUpdate[]> {
  const rows = await db
    .select({
      id: t.siteUpdates.id,
      publishedOn: t.siteUpdates.publishedOn,
      dateLabel: t.siteUpdates.dateLabel,
      text: t.siteUpdates.text,
      photos: t.siteUpdates.photoMediaIds,
      postedBy: t.siteUpdates.postedBy,
      notifyFollowers: t.siteUpdates.notifyFollowers,
      followersNotified: t.siteUpdates.followersNotified,
    })
    .from(t.siteUpdates)
    .where(eq(t.siteUpdates.projectId, projectId))
    .orderBy(desc(t.siteUpdates.publishedOn), desc(t.siteUpdates.id))
    .limit(limit);
  const ids = [...new Set(rows.flatMap((r) => r.photos ?? []))];
  const media = ids.length
    ? await db
        .select({ id: t.media.id, url: t.media.url, width: t.media.width, height: t.media.height, alt: t.media.alt })
        .from(t.media)
        .where(inArray(t.media.id, ids))
    : [];
  const byId = new Map(media.map((m) => [m.id, m]));
  return rows.map((r) => ({
    id: r.id,
    d: updateDate(r.publishedOn, r.dateLabel),
    t: r.text.en,
    photos: (r.photos ?? []).flatMap((id) => {
      const m = byId.get(id);
      return m ? [{ url: m.url, width: m.width, height: m.height, alt: m.alt?.en ?? '' }] : [];
    }),
    sent: sentText(r),
  }));
}

/** "34% of 50", the share from the diaspora: a phone number outside Ethiopia, or a country that isn't. */
const diasporaSql = sql<number>`sum((${t.leads.phoneE164} is not null and ${t.leads.phoneE164} not like '+251%') or (${t.leads.country} is not null and ${t.leads.country} <> 'Ethiopia'))`;

/**
 * The project's launch list (coming soon) or its waitlist and followers: the figures, the rows in the user's scope
 * (newest first; `lq` narrows them), and who can be messaged.
 */
export async function listViewOf(
  db: DbOrTx,
  user: CrmUser,
  p: { id: string; status: ProjectStatusKey; launch: t.ProjectLaunch | null },
  lq: string,
  now: Date,
): Promise<ListView> {
  const launch = p.status === 'coming_soon';
  const weekAgo = new Date(now.getTime() - 7 * DAY);
  const form = launch ? 'launch_list' : 'waitlist';
  const leadsWhere = and(listLeads(form), eq(t.leads.projectId, p.id));
  const scope = scopeOf(user, 'leads');
  const visible = contactVisible(user);
  const text = lq.trim();
  const leadSearch = text
    ? or(
        like(t.leads.name, likeText(text)),
        like(t.leads.email, likeText(text)),
        like(t.leads.phoneE164, likeText(text.replace(/[\s()-]/g, ''))),
        like(t.leads.id, likeText(text)),
      )
    : undefined;
  const [[leadFig], [followerFig], leadRows, followerRows, [reachRow], [last]] = await Promise.all([
    db
      .select({
        n: count(),
        week: sql<number>`coalesce(sum(${t.leads.createdAt} >= ${weekAgo}), 0)`.mapWith(Number),
        dia: sql<number>`coalesce(${diasporaSql}, 0)`.mapWith(Number),
      })
      .from(t.leads)
      .where(leadsWhere),
    launch
      ? Promise.resolve([{ n: 0, week: 0, dia: 0, email: 0 }])
      : db
          .select({
            n: count(),
            week: sql<number>`coalesce(sum(${t.projectFollowers.createdAt} >= ${weekAgo}), 0)`.mapWith(Number),
            dia: sql<number>`coalesce(sum(${t.projectFollowers.contact} like '+%' and ${t.projectFollowers.contact} not like '+251%'), 0)`.mapWith(
              Number,
            ),
            email: sql<number>`coalesce(sum(${t.projectFollowers.contact} like '%@%'), 0)`.mapWith(Number),
          })
          .from(t.projectFollowers)
          .where(and(eq(t.projectFollowers.projectId, p.id), liveFollower)),
    scope === 'none'
      ? Promise.resolve([])
      : db
          .select({
            id: t.leads.id,
            name: t.leads.name,
            email: t.leads.email,
            phone: t.leads.phone,
            phoneE164: t.leads.phoneE164,
            location: t.leads.location,
            country: t.leads.country,
            budgetMin: t.leads.budgetMinEtb,
            budgetMax: t.leads.budgetMaxEtb,
            source: t.leads.source,
            createdAt: t.leads.createdAt,
            assignedUserId: t.leads.assignedUserId,
            unitType: t.unitTypes.label,
            formData: t.leads.formData,
          })
          .from(t.leads)
          .leftJoin(t.unitTypes, eq(t.unitTypes.id, t.leads.unitTypeId))
          .where(and(leadsWhere, scopeWhere(user), leadSearch))
          .orderBy(desc(t.leads.createdAt), desc(t.leads.id))
          .limit(LIST_ROWS + 1),
    // Followers are subscribers, not leads: listed for the roles that see every lead.
    launch || scope !== 'all'
      ? Promise.resolve([])
      : db
          .select({ contact: t.projectFollowers.contact, createdAt: t.projectFollowers.createdAt })
          .from(t.projectFollowers)
          .where(
            and(
              eq(t.projectFollowers.projectId, p.id),
              liveFollower,
              text ? like(t.projectFollowers.contact, likeText(text)) : undefined,
            ),
          )
          .orderBy(desc(t.projectFollowers.createdAt))
          .limit(LIST_ROWS + 1),
    // Who a message reaches (the leads with an email address, those with only a phone number).
    db
      .select({
        email: sql<number>`coalesce(sum(${t.leads.email} is not null and ${t.leads.email} <> ''), 0)`.mapWith(Number),
        phone:
          sql<number>`coalesce(sum((${t.leads.email} is null or ${t.leads.email} = '') and ${t.leads.phoneE164} is not null), 0)`.mapWith(
            Number,
          ),
      })
      .from(t.leads)
      .where(leadsWhere),
    db
      .select({ at: t.auditEvents.at, name: t.users.name })
      .from(t.auditEvents)
      .leftJoin(t.users, eq(t.users.id, t.auditEvents.userId))
      .where(
        and(
          eq(t.auditEvents.action, 'project.list_messaged'),
          eq(t.auditEvents.entity, 'project'),
          eq(t.auditEvents.entityId, p.id),
          sql`json_unquote(json_extract(${t.auditEvents.after}, '$.list')) = ${launch ? 'launch' : 'waitlist'}`,
        ),
      )
      .orderBy(desc(t.auditEvents.id))
      .limit(1),
  ]);

  const before = launch ? (p.launch?.signupsBeforeCrm ?? 0) : 0;
  const leadN = Number(leadFig?.n ?? 0);
  const followerN = Number(followerFig?.n ?? 0);
  const kind = launch ? 'launch' : leadN > 0 ? 'waitlist' : 'followers';
  const people = leadN + followerN;
  const rows: ListRow[] = [
    ...leadRows.map((l) => ({
      at: l.createdAt,
      row: {
        key: l.id,
        n:
          l.name ||
          (l.email
            ? visible
              ? l.email
              : maskEmail(l.email)
            : l.phone
              ? visible
                ? l.phone
                : maskPhone(l.phoneE164 ?? l.phone)
              : l.id),
        where: l.location?.split(' (')[0] ?? l.country ?? '',
        i: l.unitType ?? interestOf(l.formData) ?? (launch ? 'Launch list' : 'Waitlist'),
        b: budgetText(l.budgetMin, l.budgetMax),
        d: dayMonth(l.createdAt, now),
        s: SOURCE_LABELS[l.source],
        href: can(user, 'leads.view', { ownerId: l.assignedUserId }) ? `/admin/leads/${l.id}` : null,
      },
    })),
    ...followerRows.map((f) => ({
      at: f.createdAt,
      row: {
        key: `f:${f.contact}`,
        n: visible ? f.contact : isEmail(f.contact) ? maskEmail(f.contact) : maskPhone(f.contact),
        where: '',
        i: 'Construction updates',
        b: '—',
        d: dayMonth(f.createdAt, now),
        s: 'Follow updates',
        href: null,
      },
    })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .map((x) => x.row);
  return {
    kind,
    count: kind === 'launch' ? before + leadN : kind === 'waitlist' ? leadN : followerN,
    label: kind === 'launch' ? 'On the launch list' : kind === 'waitlist' ? 'On the waitlist' : 'Following updates',
    week: Number(leadFig?.week ?? 0) + Number(followerFig?.week ?? 0),
    dia: people ? `${Math.round(((Number(leadFig?.dia ?? 0) + Number(followerFig?.dia ?? 0)) * 100) / people)}%` : '—',
    rows: scope === 'none' ? null : rows.slice(0, LIST_ROWS),
    shown: rows.length,
    before,
    reach: { email: Number(reachRow?.email ?? 0), phone: Number(reachRow?.phone ?? 0) },
    lastSent: last ? `${dayMonth(last.at, now)}${last.name ? ` by ${shortName(last.name)}` : ''}` : null,
  };
}

/** The launch list's "Interest": the home types or areas the form asked for ("2 bed", "Apartment · Villa"). */
function interestOf(formData: Record<string, unknown> | null): string | null {
  const types = formData?.homeTypes;
  if (Array.isArray(types) && types.length) return types.filter((x) => typeof x === 'string').join(' · ');
  const unit = formData?.unitType;
  return typeof unit === 'string' && unit ? unit : null;
}

/** "just now", "4 min ago", "yesterday", "2 days ago", "12 Oct". */
function agoLower(at: Date, now: Date): string {
  const text = agoText(at, now);
  return text === 'Just now' ? 'just now' : text === 'Yesterday' ? 'yesterday' : text;
}

/** The selected project as the editor shows it. */
export async function projectDetail(
  db: DbOrTx,
  user: CrmUser,
  slug: string,
  lq: string,
  now: Date,
): Promise<ProjectDetail | null> {
  const [p] = await db
    .select({
      project: t.projects,
      cover: { id: t.media.id, url: t.media.url, width: t.media.width, height: t.media.height },
      editorName: editor.name,
      plan: t.paymentPlans,
    })
    .from(t.projects)
    .leftJoin(t.media, eq(t.media.id, t.projects.coverMediaId))
    .leftJoin(t.paymentPlans, eq(t.paymentPlans.projectId, t.projects.id))
    .leftJoin(
      editor,
      eq(
        editor.id,
        sql`(select ae.user_id from audit_events ae where ae.entity = 'project' and ae.entity_id = ${t.projects.id} order by ae.id desc limit 1)`,
      ),
    )
    .where(eq(t.projects.slug, slug));
  if (!p) return null;
  const pr = p.project;
  const status = pr.status as ProjectStatusKey;
  const [types, milestones, updates, [followers], list, gallery] = await Promise.all([
    db
      .select({
        id: t.unitTypes.id,
        label: t.unitTypes.label,
        m2: t.unitTypes.sizeM2,
        base: t.unitTypes.basePriceEtb,
        total: t.unitTypeAvailability.total,
        avail: t.unitTypeAvailability.available,
        from: t.unitTypeAvailability.fromPriceEtb,
      })
      .from(t.unitTypes)
      .innerJoin(t.unitTypeAvailability, eq(t.unitTypeAvailability.unitTypeId, t.unitTypes.id))
      .where(eq(t.unitTypes.projectId, pr.id))
      .orderBy(asc(t.unitTypes.sort), asc(t.unitTypes.id)),
    db
      .select({
        id: t.projectMilestones.id,
        label: t.projectMilestones.label,
        status: t.projectMilestones.status,
        date: t.projectMilestones.dateLabel,
      })
      .from(t.projectMilestones)
      .where(eq(t.projectMilestones.projectId, pr.id))
      .orderBy(asc(t.projectMilestones.sort), asc(t.projectMilestones.id)),
    siteUpdatesOf(db, pr.id),
    db
      .select({
        total: count(),
        email: sql<number>`coalesce(sum(${t.projectFollowers.contact} like '%@%'), 0)`.mapWith(Number),
      })
      .from(t.projectFollowers)
      .where(and(eq(t.projectFollowers.projectId, pr.id), liveFollower)),
    listViewOf(db, user, { id: pr.id, status, launch: pr.launch }, lq, now),
    projectGallery(db, pr.id, pr.coverMediaId),
  ]);
  const plan = p.plan;
  return {
    id: pr.id,
    slug: pr.slug,
    version: pr.updatedAt.toISOString(),
    name: pr.name,
    area: pr.area,
    typeKey: pr.type as ProjectTypeKey,
    type: TYPE_LABEL[pr.type as ProjectTypeKey],
    status,
    hand: pr.handoverLabel ?? '',
    tag: pr.tagline?.en ?? '',
    desc: pr.description?.en ?? '',
    img: p.cover?.url ? p.cover : null,
    gallery,
    published: pr.published,
    spotlight: pr.spotlight,
    menu: pr.featuredInMenu,
    units: types.map((u) => ({
      id: u.id,
      label: u.label,
      m2: u.m2 === null ? null : Number(u.m2),
      price: millions(u.base ?? (u.from === null ? null : Number(u.from))),
      from: u.from === null ? null : millions(Number(u.from)),
      total: num(u.total),
      avail: num(u.avail),
      href: inventoryHref({ project: pr.id }),
    })),
    plan: plan
      ? {
          p0: plan.downPaymentPercent,
          p1: plan.duringConstructionPercent,
          p2: plan.onHandoverPercent,
          n: plan.installments,
          frequency: plan.frequency,
        }
      : null,
    prog: pr.progressPercent,
    floors: pr.floors ?? 0,
    built: pr.floorsStructurallyComplete,
    milestones: milestones.map((m): Milestone => ({
      id: m.id,
      label: m.label.en,
      status: MILESTONE_VALUES[m.status],
      date: m.date ?? '',
    })),
    updates,
    followers: { total: Number(followers?.total ?? 0), email: Number(followers?.email ?? 0) },
    launch: launchText(pr),
    launchDate: pr.launchAt ? addisDate(pr.launchAt) : '',
    pinLabel: pr.mapPosition?.pinLabel ?? '',
    gps: pr.lat !== null && pr.lng !== null ? { lat: Number(pr.lat), lng: Number(pr.lng) } : null,
    team: pr.salesTeamId ?? '',
    site: pr.siteId ?? '',
    standalone: pr.standalone,
    list,
    publicHref: `/projects/${pr.slug}`,
    addUnitsHref: inventoryHref({ project: pr.id, add: 'generator' }),
    edited: `${agoLower(pr.updatedAt, now)}${p.editorName ? ` by ${shortName(p.editorName)}` : ''}`,
  };
}

export async function loadProjects(
  db: DbOrTx,
  user: CrmUser,
  q: ProjectsQuery,
  now = new Date(),
): Promise<ProjectsData> {
  const search = searchWhere(q.q);
  const [all, [launchLeads], [subs]] = await Promise.all([
    projectRows(db, undefined),
    db
      .select({ n: count() })
      .from(t.leads)
      .innerJoin(t.projects, eq(t.projects.id, t.leads.projectId))
      .where(and(listLeads('launch_list'), eq(t.projects.status, 'coming_soon'))),
    db.select({ n: count() }).from(t.projectFollowers).where(liveFollower),
  ]);
  const matching = search ? new Set((await projectRows(db, search)).map((r) => r.id)) : null;
  const shown = all.filter((r) => !matching || matching.has(r.id));
  const listed = shown.filter((r) => q.status === 'all' || r.status === q.status);

  // The delivery record the Projects page shows (published, handed over, with a record).
  const record = all.filter(
    (r) => r.published && (r.status === 'ready_to_move' || r.status === 'sold_out') && r.deliveryRecord,
  );
  // The editor keeps its project whatever the status tab (as the design's `sel`).
  const slug =
    (q.project && all.find((r) => r.slug === q.project)?.slug) ||
    all.find((r) => r.slug === DEFAULT_PROJECT)?.slug ||
    all[0]?.slug ||
    '';
  const selected = slug ? await projectDetail(db, user, slug, q.lq, now) : null;
  // The project sales teams and who takes their leads (the people Leads' routing gives them to, in turn).
  const sites = await siteOptions(db);
  const [teams, members] = await Promise.all([
    db
      .select({ id: t.teams.id, name: t.teams.name })
      .from(t.teams)
      .where(eq(t.teams.kind, 'project_sales'))
      .orderBy(asc(t.teams.name)),
    db
      .select({ team: t.teamMembers.teamId, name: t.users.name })
      .from(t.teamMembers)
      .innerJoin(t.users, eq(t.users.id, t.teamMembers.userId))
      .where(and(eq(t.users.active, true), eq(t.users.banned, false)))
      .orderBy(asc(t.teamMembers.sort), asc(t.teamMembers.userId)),
  ]);

  return {
    query: { ...q, project: selected?.slug ?? '' },
    generatedAt: now.toISOString(),
    kpis: {
      uc: all.filter((r) => r.status === 'under_construction').length,
      avail: all.reduce((a, r) => a + (r.status === 'coming_soon' ? 0 : r.avail), 0),
      launch:
        all.reduce((a, r) => a + (r.status === 'coming_soon' ? (r.launch?.signupsBeforeCrm ?? 0) : 0), 0) +
        Number(launchLeads?.n ?? 0),
      subs: Number(subs?.n ?? 0),
      onTime: `${record.filter((r) => handedOverOnTime(r.deliveryRecord!)).length} / ${record.length}`,
    },
    tabs: STATUS_TABS.map(([key, label]) => ({
      key,
      label,
      n: shown.filter((r) => key === 'all' || r.status === key).length,
    })),
    rows: listed.map(rowView),
    selected,
    perms: {
      edit: can(user, 'catalogue.edit'),
      create: can(user, 'catalogue.create'),
      remove: can(user, 'catalogue.manage'),
      message: can(user, 'leads.edit') && scopeOf(user, 'leads') === 'all',
      export: can(user, 'reports.export') && scopeOf(user, 'leads') !== 'none',
    },
    areaOptions: [...new Set(all.map((r) => r.area).filter(Boolean))].sort(),
    siteOptions: sites,
    teamOptions: teams.map((x) => ({
      ...x,
      people: members
        .filter((m) => m.team === x.id)
        .map((m) => shortName(m.name))
        .join(', '),
    })),
    pins: all.flatMap((r) => {
      const place = placeOf(r);
      return place ? [{ id: r.id, label: r.mapPosition?.pinLabel || r.name, lat: place.lat, lng: place.lng }] : [];
    }),
  };
}
