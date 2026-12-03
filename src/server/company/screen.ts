// Menu, about & careers (design/CrmCompany.dc.html): everything the screen shows, from MySQL.
// - Navigation: every `menu_items` row in order (hidden ones too) with its columns, links and photo card, each link's
//   "Opens" option found from its route (src/lib/destinations.ts), and the phone drawer's quick links
//   (site_settings `nav.phone_quick_links`): what the website's header and drawer read (src/server/queries/menu.ts).
// - About page: `about.figures` (the "Calculate from Projects" switch, the manual figures, and the calculated ones the
//   website shows, from getProjectsPage()), the timeline (`about.timeline`) and the leadership (`about.leadership`):
//   what the About page reads (src/server/queries/about.ts).
// - Careers: every `job_roles` row with its applicant count, and the `applications` in their four stages.
// - Meetings: the website's meeting requests (`meetings`: About → Book a meeting, Diaspora → Consultation) that are
//   still planned. Time, status and advisor are the linked visit's (the one record, CrmSchedule; syncMeeting keeps the
//   meeting in step), so Confirm here is the visit's status change.
// People: a meeting's visitor is shown to the roles with lead access (initials for a Content Editor); applicants' names
// to the roles that see personal details (contactVisible; initials for Marketing, Content Editor and Viewer).
import 'server-only';
import { and, asc, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import {
  APPLICATION_STAGE_KEYS,
  QUICK_OPTIONS,
  initials,
  isPlaceholder,
  type AdvisorOption,
  type CompanyData,
  type CompanyTab,
  type FigureView,
  type MeetingView,
} from '@/lib/crm/company';
import { scheduleHref, weekKey } from '@/lib/crm/schedule';
import { addisDate, dayMonth, hhmm, weekdayDate } from '@/lib/crm/time';
import { MEETING_MODES } from '@/lib/capture-options';
import type { CrmUser } from '@/server/auth/guards';
import { can, contactVisible, scopeOf } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { shortName } from '@/server/leads/inbox';
import { getProjectsPage } from '@/server/queries/projects';
import { menuViews } from './menu-view';

type Content = Record<string, unknown>;
const isObject = (v: unknown): v is Content => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): Content[] => (Array.isArray(v) ? v.filter(isObject) : []);
/** English of an L10n value, or a plain string the CRM saved. */
const en = (v: unknown): string => (typeof v === 'string' ? v : isObject(v) && typeof v.en === 'string' ? v.en : '');
const SALES_ROLES = ['sales_manager', 'sales_agent'] as const;
const FIGURES: [FigureView['key'], string][] = [
  ['founded', 'Founded'],
  ['projectsDelivered', 'Projects delivered'],
  ['homesHandedOver', 'Homes handed over'],
  ['onTimeHandovers', 'Handed over on time'],
];

/** "Sat 14 Nov · 11:00 GMT": the visitor's own day and time, for a call from abroad. */
function visitorWhen(at: Date, zone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'short',
    }).formatToParts(at);
    const p = (k: Intl.DateTimeFormatPartTypes) => parts.find((x) => x.type === k)?.value ?? '';
    // A zone stored as "GMT" keeps its name (Intl calls it "UTC"; the design writes "11:00 GMT").
    const name = /^(Etc\/)?(GMT|UTC)$/i.test(zone) ? zone.replace(/^Etc\//i, '').toUpperCase() : p('timeZoneName');
    return `${p('weekday')} ${p('day')} ${p('month')} · ${p('hour')}:${p('minute')} ${name}`;
  } catch {
    return null;
  }
}

export async function loadCompany(db: DbOrTx, user: CrmUser, tab: CompanyTab, now = new Date()): Promise<CompanyData> {
  const [menuRows, settingRows, projectRows, roleRows, appCounts, appRows, meetingRows, staff, site] =
    await Promise.all([
      db.select().from(t.menuItems).orderBy(asc(t.menuItems.sort), asc(t.menuItems.id)),
      db
        .select({ key: t.siteSettings.key, content: t.siteSettings.content })
        .from(t.siteSettings)
        .where(
          inArray(t.siteSettings.key, ['nav.phone_quick_links', 'about.figures', 'about.timeline', 'about.leadership']),
        ),
      db.select({ id: t.projects.id, slug: t.projects.slug }).from(t.projects),
      db.select().from(t.jobRoles).orderBy(asc(t.jobRoles.sort), asc(t.jobRoles.id)),
      db.select({ roleId: t.applications.roleId, n: count() }).from(t.applications).groupBy(t.applications.roleId),
      db
        .select({
          id: t.applications.id,
          name: t.applications.name,
          stage: t.applications.stage,
          createdAt: t.applications.createdAt,
          role: t.jobRoles.title,
        })
        .from(t.applications)
        .leftJoin(t.jobRoles, eq(t.jobRoles.id, t.applications.roleId))
        // Newest first, as the design lists them.
        .orderBy(desc(t.applications.createdAt), desc(t.applications.id)),
      db
        .select({
          id: t.meetings.id,
          leadId: t.meetings.leadId,
          name: t.leads.name,
          topic: t.meetings.topic,
          type: t.meetings.type,
          at: t.meetings.at,
          timeZone: t.meetings.timeZone,
          status: t.meetings.status,
          advisorUserId: t.meetings.advisorUserId,
          team: t.teams.name,
          visitId: t.siteVisits.id,
          visitAt: t.siteVisits.at,
          visitMinutes: t.siteVisits.durationMinutes,
          visitStatus: t.siteVisits.status,
          visitAgentId: t.siteVisits.agentId,
        })
        .from(t.meetings)
        .innerJoin(t.leads, eq(t.leads.id, t.meetings.leadId))
        .leftJoin(t.siteVisits, eq(t.siteVisits.id, t.meetings.visitId))
        .leftJoin(t.teams, eq(t.teams.id, t.meetings.advisorTeamId))
        .where(and(isNull(t.leads.deletedAt), isNull(t.leads.mergedInto))),
      db
        .select({
          id: t.users.id,
          name: t.users.name,
          role: t.users.role,
          active: t.users.active,
          banned: t.users.banned,
        })
        .from(t.users)
        .orderBy(asc(t.users.name)),
      getProjectsPage(),
    ]);
  const setting = new Map(settingRows.map((r) => [r.key, r.content]));

  // ── Navigation ──
  const cardIds = menuRows.flatMap((r) => (r.featureCard?.imageMediaId ? [r.featureCard.imageMediaId] : []));
  const images = cardIds.length
    ? await db.select({ id: t.media.id, url: t.media.url }).from(t.media).where(inArray(t.media.id, cardIds))
    : [];
  const menu = menuViews(
    menuRows,
    new Map(projectRows.map((p) => [p.id, p.slug])),
    new Map(images.map((m) => [m.id, m.url])),
  );
  const quickLabels = new Set(list(setting.get('nav.phone_quick_links')).map((q) => en(q.label)));
  const quick = QUICK_OPTIONS.filter((label) => quickLabels.has(label));

  // ── About page ──
  const figureSetting = isObject(setting.get('about.figures')) ? (setting.get('about.figures') as Content) : {};
  const values = isObject(figureSetting.values) ? figureSetting.values : {};
  const calculated: Record<FigureView['key'], string | null> = {
    founded: null,
    projectsDelivered: String(site.figures.delivered),
    homesHandedOver: String(site.figures.homesHandedOver),
    onTimeHandovers: site.figures.onTime,
  };
  const figures = {
    auto: figureSetting.auto !== false,
    list: FIGURES.map(([key, label]) => {
      const v = values[key];
      return {
        key,
        label,
        auto: calculated[key],
        manual: typeof v === 'number' || typeof v === 'string' ? String(v) : '',
      };
    }),
  };
  const years = list(setting.get('about.timeline'))
    .filter((y) => typeof y.year === 'string' && y.year)
    .map((y) => ({ y: y.year as string, s: en(y.label), t: en(y.title), x: en(y.text) }));
  const leaders = list(setting.get('about.leadership')).map((l) => {
    const name = typeof l.name === 'string' ? l.name : '';
    return { role: en(l.role), name: isPlaceholder(name) ? '' : name };
  });

  // ── Careers ──
  const applicants = new Map(appCounts.map((a) => [a.roleId, Number(a.n)]));
  const roles = roleRows.map((r) => ({
    id: r.id,
    t: r.title,
    team: r.team,
    loc: r.location,
    type: r.type,
    n: applicants.get(r.id) ?? 0,
    on: r.open,
  }));
  const seesApplicants = contactVisible(user);
  const applications = appRows.map((a) => ({
    id: a.id,
    n: seesApplicants ? a.name : initials(a.name),
    role: a.role ?? 'Open application',
    d: dayMonth(a.createdAt, now),
    stage: Math.max(0, APPLICATION_STAGE_KEYS.indexOf(a.stage)),
  }));

  // ── Meetings ──
  const advisors: AdvisorOption[] = staff
    .filter((s) => s.active && !s.banned && (SALES_ROLES as readonly string[]).includes(s.role))
    .map((s) => ({ value: `u:${s.id}`, label: shortName(s.name) }));
  const advisorValues = new Set(advisors.map((a) => a.value));
  const nameById = new Map(staff.map((s) => [s.id, s.name]));
  const seesVisitors = scopeOf(user, 'leads') !== 'none';
  const meetings = meetingRows
    .map((m) => {
      const status = m.visitId
        ? m.visitStatus === 'confirmed'
          ? 'confirmed'
          : m.visitStatus === 'scheduled'
            ? 'requested'
            : 'closed'
        : m.status === 'requested' || m.status === 'confirmed'
          ? m.status
          : 'closed';
      const at = m.visitAt ?? m.at;
      const agentId = m.visitId ? m.visitAgentId : m.advisorUserId;
      const adv = agentId ? `u:${agentId}` : '';
      // A day-only request (About asks for a day): the advisor agrees the time, the visit holds the day meanwhile.
      const dayOnly = !m.at && status === 'requested';
      const abroad =
        m.type === 'video' && m.timeZone && m.timeZone !== 'Africa/Addis_Ababa' && at && !dayOnly
          ? visitorWhen(at, m.timeZone)
          : null;
      const when = !at
        ? 'Day to agree'
        : dayOnly
          ? `${weekdayDate(at, now)} · time to agree`
          : (abroad ?? `${weekdayDate(at, now)} · ${hhmm(at)}`);
      const view: MeetingView = {
        id: m.id,
        n: seesVisitors ? m.name : initials(m.name),
        lead: m.leadId,
        topic: m.topic,
        type: MEETING_MODES[m.type],
        when,
        adv,
        advLabel:
          adv && !advisorValues.has(adv) ? shortName(nameById.get(agentId!) ?? '') : !adv && m.team ? m.team : '',
        ok: status === 'confirmed',
        visit:
          m.visitId && m.visitAt
            ? {
                id: m.visitId,
                at: m.visitAt.toISOString(),
                date: addisDate(m.visitAt),
                time: hhmm(m.visitAt),
                minutes: m.visitMinutes ?? 60,
                href: scheduleHref({ week: weekKey(addisDate(m.visitAt)), visit: m.visitId }),
              }
            : null,
      };
      return { view, open: status !== 'closed', at: at?.getTime() ?? Number.MAX_SAFE_INTEGER };
    })
    .filter((m) => m.open)
    .sort((a, b) => a.at - b.at || a.view.id - b.view.id)
    .map((m) => m.view);

  return {
    tab,
    menu,
    quick,
    figures,
    years,
    leaders,
    roles,
    applications,
    meetings,
    advisors,
    perms: {
      edit: can(user, 'content.edit'),
      confirm: can(user, 'visits.edit'),
      reassign: can(user, 'visits.manage'),
    },
  };
}
