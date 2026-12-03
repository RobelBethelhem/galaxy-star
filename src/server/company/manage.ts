// What "Menu, about & careers" saves (design/CrmCompany.dc.html; docs/qa/crm-company/README.md "Saving"):
// - "Publish changes": the page's drafts, merged into what the website reads, in one transaction with an audit event per
//   changed record: the top menu (`menu_items`: order, visibility, English label, the dropdowns' links with their
//   destinations, the photo card's label and title), the phone drawer's quick links (site_settings
//   `nav.phone_quick_links`), About's figures, timeline and leadership (`about.figures`, `about.timeline`,
//   `about.leadership`) and the open roles (`job_roles`: "On the site", "+ Add role"). What the editor doesn't show is
//   kept (Amharic labels, icons, photos, stats, links). After the commit the website's cache is refreshed by tag
//   (`menu`, `settings`, `careers`), so the header, mega menu, phone drawer, About and Home change at once on / and /am.
// - "Move to …": an application's stage.
// Both need "Website content & media" create & edit (Super Admin, Marketing, Content Editor).
import 'server-only';
import { and, asc, eq, inArray, max } from 'drizzle-orm';
import { revalidateTag } from 'next/cache';
import * as z from 'zod';
import {
  APPLICATION_STAGE_KEYS,
  APPLICATION_STAGE_LABELS,
  OPENS_OPTIONS,
  PUBLISHED,
  QUICK_DESTINATIONS,
  QUICK_OPTIONS,
  initials,
} from '@/lib/crm/company';
import { destinationToHref } from '@/lib/destinations';
import { isMenuIcon } from '@/lib/site/menu-icons';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can, contactVisible } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, Tx } from '@/server/db/types';
import { FORBIDDEN, conflict, invalid, type Refused } from '@/server/leads/manage';
import { NEW_LINK_ICON, en, mergeFigures, mergeLeadership, mergeTimeline, sameJson, withEnglish } from './merge';

export type CompanySaved = { ok: true; message: string; published?: string[] };
export type CompanyOutcome = CompanySaved | Refused;

// ── The website's cache ─────────────────────────────────────────────────────────────────────────────────────────

type Revalidator = (tags: readonly string[]) => void;
const nextRevalidator: Revalidator = (tags) => {
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch (e) {
      // No request store: a script or a test. In the app this would be a real failure, so say so.
      if (!process.env.VITEST)
        console.warn(`[company] could not refresh "${tag}":`, e instanceof Error ? e.message : e);
    }
  }
};
let revalidator: Revalidator = nextRevalidator;
/** Tests: record the refreshed tags instead (pass nothing to restore Next.js's). */
export function setCompanyRevalidator(fn?: Revalidator): void {
  revalidator = fn ?? nextRevalidator;
}

// ── Input ───────────────────────────────────────────────────────────────────────────────────────────────────────

const text = (maxLength: number, message: string) => z.string({ error: message }).trim().max(maxLength, message);
const required = (maxLength: number, message: string) => text(maxLength, message).min(1, message);
const linkInput = z.object({
  label: required(60, 'Every link needs a label (60 characters at most).'),
  sub: text(120, 'A link’s description is 120 characters at most.'),
  to: z.string().max(40),
  href: z.string().max(255).optional().default(''),
  icon: z.string().max(24).optional(),
});
const menuInput = z
  .array(
    z.object({
      id: z.number().int().positive(),
      label: required(40, 'Every menu item needs a label (40 characters at most).'),
      vis: z.boolean(),
      fk: text(60, 'The photo card label is 60 characters at most.'),
      ft: text(120, 'The photo card title is 120 characters at most.'),
      imageId: z.string().max(36).nullable().optional(),
      cols: z.array(z.object({ links: z.array(linkInput).max(12, 'A column holds 12 links at most.') })).max(6),
    }),
  )
  .max(20);
const figureText = text(20, 'A figure is 20 characters at most.');
const publishInput = z.object({
  menu: menuInput.optional(),
  quick: z.array(z.enum(QUICK_OPTIONS)).max(QUICK_OPTIONS.length).optional(),
  figures: z
    .object({
      auto: z.boolean(),
      values: z
        .object({
          founded: figureText.refine((v) => !v || /^(19|20)\d\d$/.test(v), 'Enter the founding year, e.g. 2017.'),
          projectsDelivered: figureText,
          homesHandedOver: figureText,
          onTimeHandovers: figureText,
        })
        .partial(),
    })
    .optional(),
  years: z
    .array(
      z.object({
        y: required(12, 'Every timeline year needs its year (12 characters at most).'),
        s: text(40, 'A short label is 40 characters at most.'),
        t: text(160, 'A title is 160 characters at most.'),
        x: text(1200, 'A year’s text is 1,200 characters at most.'),
      }),
    )
    .max(40)
    .optional(),
  leaders: z
    .array(z.object({ role: z.string().max(120), name: text(120, 'A name is 120 characters at most.') }))
    .max(30)
    .optional(),
  roles: z
    .array(
      z.object({
        id: z.number().int(),
        on: z.boolean(),
        t: required(120, 'A role needs a title (120 characters at most).'),
        team: required(80, 'A role needs a team (80 characters at most).'),
        loc: required(120, 'A role needs a location (120 characters at most).'),
        type: required(40, 'A role needs a type (40 characters at most).'),
      }),
    )
    .max(100)
    .optional(),
});
type PublishInput = z.infer<typeof publishInput>;

/** A refusal thrown inside the transaction, so nothing of the publish is written. */
class Refusal extends Error {
  constructor(readonly refused: Refused) {
    super(refused.message);
  }
}
const STALE = () =>
  new Refusal(conflict('stale', 'This page is out of date: someone changed it meanwhile. Reload it and try again.'));

// ── Publish ─────────────────────────────────────────────────────────────────────────────────────────────────────

type Part = keyof typeof PUBLISHED;
type Ctx = { tx: Tx; user: CrmUser; now: Date };

/** "Publish changes": every part of the page with a draft, in one transaction; refreshes the website after the commit. */
export async function publishCompany(
  db: Database,
  user: CrmUser,
  input: unknown,
  now = new Date(),
): Promise<CompanyOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const parsed = publishInput.safeParse(input ?? {});
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? 'Check the highlighted fields.');
  const body = parsed.data;
  let outcome: { parts: Set<Part>; tags: Set<string> };
  try {
    outcome = await db.transaction(async (tx) => {
      const ctx: Ctx = { tx, user, now };
      const parts = new Set<Part>();
      const tags = new Set<string>();
      if (body.menu && (await publishMenu(ctx, body.menu))) {
        parts.add('menu');
        tags.add('menu');
      }
      if (body.quick && (await publishQuickLinks(ctx, body.quick))) {
        parts.add('menu');
        tags.add('settings');
      }
      if (await publishAbout(ctx, body)) {
        parts.add('about');
        tags.add('settings');
      }
      if (body.roles && (await publishRoles(ctx, body.roles))) {
        parts.add('careers');
        tags.add('careers');
      }
      return { parts, tags };
    });
  } catch (e) {
    if (e instanceof Refusal) return e.refused;
    throw e;
  }
  if (outcome.tags.size) revalidator([...outcome.tags]);
  const published = [...outcome.parts];
  return {
    ok: true,
    message: published.length ? published.map((p) => PUBLISHED[p]).join(' · ') : 'No changes to publish',
    published,
  };
}

async function publishMenu({ tx, user, now }: Ctx, menu: NonNullable<PublishInput['menu']>): Promise<boolean> {
  const rows = await tx.select().from(t.menuItems).orderBy(asc(t.menuItems.sort), asc(t.menuItems.id)).for('update');
  const byId = new Map(rows.map((r) => [r.id, r]));
  if (menu.length !== rows.length || new Set(menu.map((m) => m.id)).size !== rows.length) throw STALE();
  if (menu.some((m) => !byId.has(m.id))) throw STALE();
  const projects = await tx.select({ id: t.projects.id, slug: t.projects.slug }).from(t.projects);
  const slugs = new Map(projects.map((p) => [p.id, p.slug]));
  const codes = new Set(OPENS_OPTIONS.map(([code]) => code));
  const routeOf = (code: string): string | null => {
    if (!codes.has(code)) return null;
    try {
      return destinationToHref(code, { projectSlug: (id) => slugs.get(id), articleSlug: () => undefined });
    } catch {
      return null;
    }
  };
  let changed = false;
  for (const [sort, m] of menu.entries()) {
    const row = byId.get(m.id)!;
    const next = {
      label: withEnglish(row.label, m.label) as t.L10n,
      visible: m.vis,
      sort,
      columns: row.columns,
      featureCard: row.featureCard,
    };
    if (row.kind === 'dropdown') {
      const cols = row.columns ?? [];
      if (m.cols.length !== cols.length) throw STALE();
      const stored = new Set(cols.flatMap((c) => c.links.map((l) => l.href)));
      next.columns = cols.map((c, ci) => ({
        title: c.title,
        links: m.cols[ci]!.links.map((l) => {
          const href = l.to ? routeOf(l.to) : stored.has(l.href) ? l.href : null;
          if (!href) throw new Refusal(invalid(`Pick the page “${l.label}” opens.`));
          const icon = isMenuIcon(l.icon) ? l.icon : NEW_LINK_ICON[l.to.split('|')[0] ?? ''];
          return { label: l.label, ...(l.sub && { sub: l.sub }), href, ...(icon && { icon }) };
        }),
      }));
      if (row.featureCard) {
        next.featureCard = { ...row.featureCard, kicker: m.fk, title: m.ft };
        if (m.imageId && m.imageId !== row.featureCard.imageMediaId) {
          // A photo uploaded on the page (photos.ts): an image of the media library that may be on the website.
          const [photo] = await tx
            .select({ id: t.media.id })
            .from(t.media)
            .where(and(eq(t.media.id, m.imageId), eq(t.media.kind, 'image'), eq(t.media.private, false)));
          if (!photo) throw new Refusal(invalid(`The photo for “${m.label}” is no longer in the media library.`));
          const { image: _url, ...card } = next.featureCard;
          next.featureCard = { ...card, imageMediaId: photo.id };
        }
      }
    }
    const keys = (['label', 'visible', 'sort', 'columns', 'featureCard'] as const).filter(
      (k) => !sameJson(row[k], next[k]),
    );
    if (!keys.length) continue;
    changed = true;
    await tx
      .update(t.menuItems)
      .set({ ...next, draft: null, updatedAt: now })
      .where(eq(t.menuItems.id, row.id));
    await audit(tx, {
      actorId: user.actor.id,
      action: 'menu_item.changed',
      entity: 'menu_item',
      entityId: String(row.id),
      before: { name: en(row.label), ...Object.fromEntries(keys.map((k) => [k, row[k]])) },
      after: { name: m.label, ...Object.fromEntries(keys.map((k) => [k, next[k]])) },
      ip: user.ip,
      at: now,
    });
  }
  return changed;
}

/** Writes one company setting when it changed, with its audit event; answers whether it changed. */
async function writeSetting({ tx, user, now }: Ctx, key: string, before: unknown, content: unknown): Promise<boolean> {
  if (sameJson(before, content)) return false;
  await tx
    .insert(t.siteSettings)
    .values({ key, content, updatedBy: user.actor.id, updatedAt: now })
    .onDuplicateKeyUpdate({ set: { content, draft: null, updatedBy: user.actor.id, updatedAt: now } });
  await audit(tx, {
    actorId: user.actor.id,
    action: 'company_setting.changed',
    entity: 'site_setting',
    entityId: key,
    before: before ?? null,
    after: content,
    ip: user.ip,
    at: now,
  });
  return true;
}

async function settingsFor(tx: Tx, keys: string[]): Promise<Map<string, unknown>> {
  const rows = await tx
    .select({ key: t.siteSettings.key, content: t.siteSettings.content })
    .from(t.siteSettings)
    .where(inArray(t.siteSettings.key, keys))
    .for('update');
  return new Map(rows.map((r) => [r.key, r.content]));
}

async function publishQuickLinks(ctx: Ctx, quick: NonNullable<PublishInput['quick']>): Promise<boolean> {
  const key = 'nav.phone_quick_links';
  const stored = (await settingsFor(ctx.tx, [key])).get(key);
  const on = new Set(quick);
  const content = QUICK_OPTIONS.filter((label) => on.has(label)).map((label) => ({
    label,
    href: destinationToHref(QUICK_DESTINATIONS[label], { projectSlug: () => undefined, articleSlug: () => undefined }),
  }));
  return writeSetting(ctx, key, stored, content);
}

async function publishAbout(ctx: Ctx, body: PublishInput): Promise<boolean> {
  if (!body.figures && !body.years && !body.leaders) return false;
  const stored = await settingsFor(ctx.tx, ['about.figures', 'about.timeline', 'about.leadership']);
  let changed = false;
  if (body.figures) {
    const before = stored.get('about.figures');
    changed = (await writeSetting(ctx, 'about.figures', before, mergeFigures(before, body.figures))) || changed;
  }
  if (body.years) {
    const before = stored.get('about.timeline');
    const next = mergeTimeline(before, body.years);
    if (!next) throw STALE();
    changed = (await writeSetting(ctx, 'about.timeline', before, next)) || changed;
  }
  if (body.leaders) {
    const before = stored.get('about.leadership');
    const next = mergeLeadership(before, body.leaders);
    if (!next) throw STALE();
    changed = (await writeSetting(ctx, 'about.leadership', before, next)) || changed;
  }
  return changed;
}

async function publishRoles({ tx, user, now }: Ctx, roles: NonNullable<PublishInput['roles']>): Promise<boolean> {
  const rows = await tx.select().from(t.jobRoles).for('update');
  const byId = new Map(rows.map((r) => [r.id, r]));
  const [{ top } = { top: 0 }] = await tx.select({ top: max(t.jobRoles.sort) }).from(t.jobRoles);
  let sort = top ?? 0;
  let changed = false;
  for (const r of roles) {
    if (r.id > 0) {
      const row = byId.get(r.id);
      if (!row) throw STALE();
      if (row.open === r.on) continue;
      changed = true;
      await tx.update(t.jobRoles).set({ open: r.on, updatedAt: now }).where(eq(t.jobRoles.id, row.id));
      await audit(tx, {
        actorId: user.actor.id,
        action: 'job_role.changed',
        entity: 'job_role',
        entityId: String(row.id),
        before: { name: row.title, open: row.open },
        after: { name: row.title, open: r.on },
        ip: user.ip,
        at: now,
      });
      continue;
    }
    changed = true;
    const values = { title: r.t, team: r.team, location: r.loc, type: r.type, open: r.on, sort: ++sort };
    const [created] = await tx.insert(t.jobRoles).values(values).$returningId();
    await audit(tx, {
      actorId: user.actor.id,
      action: 'job_role.created',
      entity: 'job_role',
      entityId: String(created!.id),
      after: { name: r.t, ...values },
      ip: user.ip,
      at: now,
    });
  }
  return changed;
}

// ── Applications ────────────────────────────────────────────────────────────────────────────────────────────────

/** "Move to …": an application's stage (forward or back), audited. */
export async function moveApplication(
  db: Database,
  user: CrmUser,
  id: number,
  input: unknown,
  now = new Date(),
): Promise<CompanyOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const parsed = z.object({ stage: z.enum(APPLICATION_STAGE_KEYS) }).safeParse(input);
  if (!parsed.success) return invalid('Pick a stage: New, Screening, Interview or Offer.');
  const { stage } = parsed.data;
  const label = APPLICATION_STAGE_LABELS[APPLICATION_STAGE_KEYS.indexOf(stage)];
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: t.applications.id, name: t.applications.name, stage: t.applications.stage })
      .from(t.applications)
      .where(eq(t.applications.id, id))
      .for('update');
    if (!row) return { ok: false, status: 404, error: 'not_found', message: 'This application no longer exists.' };
    const name = contactVisible(user) ? row.name : initials(row.name);
    if (row.stage === stage) return { ok: true, message: `${name} is already in ${label}` };
    await tx.update(t.applications).set({ stage, updatedAt: now }).where(eq(t.applications.id, id));
    await audit(tx, {
      actorId: user.actor.id,
      action: 'application.stage_changed',
      entity: 'application',
      entityId: String(id),
      before: { stage: row.stage },
      after: { stage },
      ip: user.ip,
      at: now,
    });
    return { ok: true, message: `${name} moved to ${label}` };
  });
}
