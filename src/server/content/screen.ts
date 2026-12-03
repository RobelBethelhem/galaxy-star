// Insights & newsroom (design/CrmContent.dc.html): everything the screen shows, from MySQL.
// - Articles: every article (draft, in review, scheduled, published) with its category, byline, publication day and
//   time (Addis Ababa), cover, excerpt, body blocks, call to action (its body's CTA block, else `articles.cta`),
//   featured / Amharic / monthly-brief flags and SEO; views and CTA clicks from content_stats_daily (the website's own
//   journey figures); leads sent from the article (`leads.form_data.articleId`, the lead intake's) in the user's lead
//   scope ("—" for a role without lead access, as Website listings does).
// - Subscribers: the monthly brief's sign-ups (`subscribers`, the website's form): the active total, per topic, the six
//   newest (contacts masked, as the design shows them), new sign-ups per month for the six months before this one.
// - The monthly brief: this month's issue (`newsletter_issues`) and the articles marked for it.
// - Media kit requests (`media_requests`, the press room's form) and the press room's media contact
//   (page_sections `insights`/`press`, as the Insights page shows it).
// The editor's saves go through src/server/content/manage.ts (docs/qa/crm-content/README.md "What saves").
import 'server-only';
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  CTA_DESTINATIONS,
  ST_OF_STATUS,
  editBlockOf,
  type ContentArticle,
  type ContentData,
  type ContentPhoto,
  type ContentSubscriber,
} from '@/lib/crm/content';
import { BRIEF_TOPICS } from '@/lib/capture-options';
import { addisDate, dayMonth, fromAddis, hhmm } from '@/lib/crm/time';
import type { CrmUser } from '@/server/auth/guards';
import { can, maskEmail, maskPhone } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { ArticleBlock, ArticleCta } from '@/server/db/schema';
import type { DbOrTx } from '@/server/db/types';
import { leadsIn, sees, type Lens } from '@/server/reports/kpis';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const articleOfLead = sql<string | null>`json_unquote(json_extract(${t.leads.formData}, '$.articleId'))`;

/** "Projects · Under construction", "Project · Lebu Hillside Villas", "Properties · Penthouses", else the address. */
function destinationLabel(href: string, projectNames: Map<string, string>): string {
  const project = /^\/projects\/([a-z0-9-]+)/.exec(href);
  if (project) return `Project · ${projectNames.get(project[1]!) ?? project[1]}`;
  const type = /^\/properties\?type=([a-z]+)$/.exec(href);
  if (type) return `Properties · ${type[1]![0]!.toUpperCase()}${type[1]!.slice(1)}s`;
  return href;
}

/** Where a subscriber signed up ("Article · Paying in USD", "Insights · subscribe", "Projects · Sarbet Heights"). */
function signedUpOn(
  page: string | null,
  articleTitle: string | null,
  projectNames: Map<string, string>,
  articleTitles: Map<string, string>,
): string {
  if (articleTitle) return `Article · ${articleTitle}`;
  if (!page) return '—';
  const path = page.replace(/[?#].*$/, '').replace(/^\/am(?=\/|$)/, '') || '/';
  if (path === '/') return 'Home';
  if (path === '/insights') return 'Insights · subscribe';
  if (path === '/diaspora') return 'Diaspora page';
  const article = /^\/insights\/([a-z0-9-]+)$/.exec(path);
  if (article && articleTitles.has(article[1]!)) return `Article · ${articleTitles.get(article[1]!)}`;
  const project = /^\/projects\/([a-z0-9-]+)$/.exec(path);
  if (project) return `Projects · ${projectNames.get(project[1]!) ?? project[1]}`;
  return path;
}

/** "Market reports, buyer guides" (the brief's topic labels); "All topics" when none was picked. */
function topicsText(topics: string[] | null): string {
  const labels = (topics ?? [])
    .map((k) => BRIEF_TOPICS[k as keyof typeof BRIEF_TOPICS])
    .filter((l): l is (typeof BRIEF_TOPICS)[keyof typeof BRIEF_TOPICS] => !!l);
  if (!labels.length) return 'All topics';
  return labels.map((l, i) => (i ? l[0]!.toLowerCase() + l.slice(1) : l)).join(', ');
}

/** The first day of the Addis Ababa month `offset` months from `now`'s, as "YYYY-MM-01". */
function monthStart(now: Date, offset: number): string {
  const [y, m] = addisDate(now).split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + offset, 1));
  return d.toISOString().slice(0, 10);
}

export async function loadContent(db: DbOrTx, user: CrmUser, now = new Date()): Promise<ContentData> {
  const lens: Lens = { user, agentId: null };
  const leadsVisible = sees(lens, 'leads');
  const thisMonth = monthStart(now, 0);
  const monthFrom = fromAddis(thisMonth, '00:00')!;
  const growthFrom = monthStart(now, -6);
  const growthSince = fromAddis(growthFrom, '00:00')!;

  const [
    rows,
    stats,
    leadRows,
    projectRows,
    sectionRows,
    subTotals,
    recentSubs,
    growthRows,
    issues,
    mediaRows,
    wasPublished,
  ] = await Promise.all([
    db
      .select({
        id: t.articles.id,
        slug: t.articles.slug,
        category: t.articles.category,
        status: t.articles.status,
        publishAt: t.articles.publishAt,
        title: t.articles.title,
        excerpt: t.articles.excerpt,
        body: t.articles.body,
        amStatus: t.articles.amStatus,
        author: t.articles.author,
        featured: t.articles.featured,
        includeInBrief: t.articles.includeInBrief,
        readMinutes: t.articles.readMinutes,
        cta: t.articles.cta,
        seoTitle: t.articles.seoTitle,
        seoDescription: t.articles.seoDescription,
        updatedAt: t.articles.updatedAt,
        coverId: t.media.id,
        coverUrl: t.media.url,
        coverWidth: t.media.width,
        coverHeight: t.media.height,
      })
      .from(t.articles)
      .leftJoin(t.media, eq(t.media.id, t.articles.coverMediaId))
      .orderBy(sql`${t.articles.publishAt} is null`, desc(t.articles.publishAt), t.articles.id),
    db
      .select({
        id: t.contentStatsDaily.entityId,
        views: sql<number>`sum(${t.contentStatsDaily.views})`.mapWith(Number),
        clicks: sql<number>`sum(${t.contentStatsDaily.ctaClicks})`.mapWith(Number),
        clicksMonth:
          sql<number>`sum(if(${t.contentStatsDaily.day} >= ${thisMonth}, ${t.contentStatsDaily.ctaClicks}, 0))`.mapWith(
            Number,
          ),
      })
      .from(t.contentStatsDaily)
      .where(eq(t.contentStatsDaily.entityType, 'article'))
      .groupBy(t.contentStatsDaily.entityId),
    leadsVisible
      ? db
          .select({
            id: articleOfLead,
            n: count(),
            month: sql<number>`sum(${t.leads.createdAt} >= ${monthFrom})`.mapWith(Number),
          })
          .from(t.leads)
          .leftJoin(t.teams, eq(t.teams.id, t.leads.assignedTeamId))
          .where(and(leadsIn(lens), isNotNull(articleOfLead)))
          .groupBy(articleOfLead)
      : Promise.resolve([]),
    db.select({ slug: t.projects.slug, name: t.projects.name }).from(t.projects),
    db
      .select({ content: t.pageSections.content })
      .from(t.pageSections)
      .where(and(eq(t.pageSections.pageKey, 'insights'), eq(t.pageSections.key, 'press'))),
    db
      .select({
        total: count(),
        ...Object.fromEntries(
          Object.keys(BRIEF_TOPICS).map((k) => [
            k,
            sql<number>`sum(json_contains(coalesce(${t.subscribers.topics}, json_array()), ${JSON.stringify(k)}))`.mapWith(
              Number,
            ),
          ]),
        ),
      })
      .from(t.subscribers)
      .where(isNull(t.subscribers.unsubscribedAt)),
    db
      .select({
        contact: t.subscribers.contact,
        contactType: t.subscribers.contactType,
        topics: t.subscribers.topics,
        frequency: t.subscribers.frequency,
        sourcePage: t.subscribers.sourcePage,
        articleTitle: sql<string | null>`json_unquote(json_extract(${t.articles.title}, '$.en'))`,
        createdAt: t.subscribers.createdAt,
      })
      .from(t.subscribers)
      .leftJoin(t.articles, eq(t.articles.id, t.subscribers.sourceArticleId))
      .where(isNull(t.subscribers.unsubscribedAt))
      .orderBy(desc(t.subscribers.createdAt), desc(t.subscribers.id))
      .limit(6),
    db
      .select({ createdAt: t.subscribers.createdAt })
      .from(t.subscribers)
      .where(and(gte(t.subscribers.createdAt, growthSince), sql`${t.subscribers.createdAt} < ${monthFrom}`)),
    db
      .select({
        status: t.newsletterIssues.status,
        articleIds: t.newsletterIssues.articleIds,
        at: t.newsletterIssues.scheduledAt,
      })
      .from(t.newsletterIssues)
      .where(inArray(t.newsletterIssues.status, ['draft', 'scheduled']))
      .orderBy(desc(t.newsletterIssues.id))
      .limit(1),
    db.select().from(t.mediaRequests).orderBy(desc(t.mediaRequests.createdAt), desc(t.mediaRequests.id)),
    db
      .selectDistinct({ id: t.auditEvents.entityId })
      .from(t.auditEvents)
      .where(and(eq(t.auditEvents.entity, 'article'), eq(t.auditEvents.action, 'article.published'))),
  ]);

  const projectNames = new Map(projectRows.map((p) => [p.slug, p.name]));
  const statsOf = new Map(stats.map((s) => [s.id, s]));
  const leadsOf = new Map(leadRows.map((l) => [l.id, l]));
  const articleTitles = new Map(rows.map((r) => [r.slug, r.title.en]));
  const published = new Set(wasPublished.map((p) => p.id));

  const articles: ContentArticle[] = rows.map((r) => {
    const body = r.body?.en ?? [];
    const ctaBlock = body.find((b): b is Extract<ArticleBlock, { type: 'cta' }> => b.type === 'cta');
    const cta: ArticleCta | null = ctaBlock ?? r.cta ?? null;
    const s = statsOf.get(r.id);
    const l = leadsOf.get(r.id);
    return {
      id: r.id,
      slug: r.slug,
      slugFixed: r.status === 'published' || published.has(r.id),
      version: r.updatedAt.toISOString(),
      cat: r.category,
      st: ST_OF_STATUS[r.status],
      date: r.publishAt ? addisDate(r.publishAt) : '',
      time: r.publishAt ? hhmm(r.publishAt) : '',
      img:
        r.coverId && r.coverUrl ? { id: r.coverId, url: r.coverUrl, width: r.coverWidth, height: r.coverHeight } : null,
      title: r.title.en,
      excerpt: r.excerpt?.en ?? '',
      author: r.author ?? '',
      blocks: body.map(editBlockOf),
      readMinutes: r.readMinutes,
      ctaBtn: cta?.button ?? '',
      ctaTo: cta?.href ?? '',
      feat: r.featured,
      am: r.amStatus === 'ready',
      brief: r.includeInBrief,
      seoTitle: r.seoTitle?.en ?? '',
      seoDescription: r.seoDescription?.en ?? '',
      views: s?.views ?? 0,
      ctaClicks: s?.clicks ?? 0,
      ctaClicksMonth: s?.clicksMonth ?? 0,
      leads: leadsVisible ? Number(l?.n ?? 0) : null,
      leadsMonth: leadsVisible ? Number(l?.month ?? 0) : null,
    };
  });

  // The cover choices: every article's cover, once: the published articles' first (newest first), then the others'.
  const covers: ContentPhoto[] = [];
  const byPublished = [...articles.filter((a) => a.st === 'pub'), ...articles.filter((a) => a.st !== 'pub')];
  for (const a of byPublished) if (a.img && !covers.some((c) => c.url === a.img!.url)) covers.push(a.img);

  const ctaOptions = [...CTA_DESTINATIONS];
  for (const a of articles) {
    if (a.ctaTo && !ctaOptions.some(([v]) => v === a.ctaTo))
      ctaOptions.push([a.ctaTo, destinationLabel(a.ctaTo, projectNames)]);
  }

  const totals = (subTotals[0] ?? { total: 0 }) as { total: number } & Record<string, number>;
  const recent: ContentSubscriber[] = recentSubs.map((s) => ({
    c: s.contactType === 'phone' ? maskPhone(s.contact) : maskEmail(s.contact),
    t: topicsText(s.topics),
    f: s.frequency === 'every_article' ? 'Every article' : 'Monthly',
    p: signedUpOn(s.sourcePage, s.articleTitle, projectNames, articleTitles),
    d: dayMonth(s.createdAt, now),
  }));

  // New sign-ups in each of the six months before this one (the design's May–Oct bars in November).
  const months = Array.from({ length: 6 }, (_, i) => monthStart(now, i - 6));
  const perMonth = months.map(
    (m) => growthRows.filter((g) => addisDate(g.createdAt).slice(0, 7) === m.slice(0, 7)).length,
  );
  const max = Math.max(...perMonth);
  const short = (m: string) => MONTHS[Number(m.slice(5, 7)) - 1]!.slice(0, 3);
  const growth = months.map((m, i) => ({
    h: max ? Math.round((perMonth[i]! / max) * 100) : 0,
    label: `${short(m)}: ${perMonth[i]}`,
  }));

  // This month's brief goes out on the 1st of the next month at 08:00 (the design's "on 1 Dec at 08:00").
  const issue = issues[0];
  const next = monthStart(now, 1);
  const included = issue?.articleIds?.length ?? articles.filter((a) => a.brief).length;
  const when = issue?.at ? `${dayMonth(issue.at, now)} at ${hhmm(issue.at)}` : `1 ${short(next)} at 08:00`;

  const press = (sectionRows[0]?.content ?? {}) as {
    mediaContact?: { name?: string; role?: { en?: string }; email?: string };
  };
  const mc = press.mediaContact ?? {};
  const mediaContact = [mc.name || '[Name]', mc.role?.en || 'Communications', mc.email || '[press@email-address]'].join(
    ' · ',
  );

  const fullContacts = can(user, 'content.edit');
  const media = mediaRows.map((m) => ({
    id: m.id,
    n: m.name,
    e: fullContacts ? m.email : maskEmail(m.email),
    pub: m.publication || '—',
    d: dayMonth(m.createdAt, now),
    sent: m.status === 'sent',
  }));

  const featured = articles.find((a) => a.feat);
  return {
    perms: { create: can(user, 'content.create'), edit: fullContacts },
    articles,
    selected: featured?.id ?? articles[0]?.id ?? null,
    covers,
    ctaOptions,
    subs: {
      total: totals.total,
      topics: Object.entries(BRIEF_TOPICS).map(([k, label]) => ({ label, n: Number(totals[k] ?? 0) })),
      recent,
      growth,
      growthFrom: short(months[0]!),
      growthTo: short(months[5]!),
    },
    brief: {
      month: MONTHS[Number(thisMonth.slice(5, 7)) - 1]!,
      scheduled: issue?.status === 'scheduled',
      included,
      when,
    },
    media,
    mediaContact,
  };
}
