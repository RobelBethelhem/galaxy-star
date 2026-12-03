// What Marketing does in Lead capture & campaigns (design/CrmLeadGen.dc.html; docs/lead-attribution.md §4, §6):
// switch a capture form on or off, create and edit campaigns (the registry every link and report picks from), enter
// spend per campaign per month, save the UTM builder's link as a short tracked link (`/go/<code>`) for one placement,
// and edit or archive tracked links. Each one checks "Campaigns & sources" (Super Admin and Marketing: full; Sales
// Manager and Viewer: view only), writes in one transaction with its audit event and answers with the line the screen
// shows. Unit statuses and leads are never changed here.
import 'server-only';
import { and, eq, ne, sql } from 'drizzle-orm';
import * as z from 'zod';
import {
  CAMPAIGN_OBJECTIVES,
  CODE_PATTERN,
  LINK_MEDIUMS,
  LINK_SOURCES,
  MONTH_PATTERN,
  codeOf,
  isInventoryForm,
  monthLabel,
  utmQuery,
  utmSlug,
  etbText,
} from '@/lib/crm/lead-gen';
import { CAPTURE_FORMS } from '@/lib/capture-forms';
import { isSitePath } from '@/server/attribution/go';
import { LINK_CODE } from '@/server/attribution/record';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database } from '@/server/db/types';
import { FORBIDDEN, conflict, invalid, type Refused } from '@/server/leads/manage';
import { shortLink } from './screen';

export type Saved = { ok: true; message: string; status?: 200 | 201; id?: number; code?: string; short?: string };
export type LeadGenOutcome = Saved | Refused;

const NOT_FOUND = (what: string): Refused => ({
  ok: false,
  status: 404,
  error: 'not_found',
  message: `This ${what} no longer exists.`,
});
const fieldErrors = (error: z.ZodError): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? 'form');
    out[key] ??= issue.message;
  }
  return out;
};
const firstError = (errors: Record<string, string>) => Object.values(errors)[0] ?? 'Check the highlighted fields.';

// ── Capture forms ───────────────────────────────────────────────────────────────────────────────────────────────

/** A capture point's switch ("Pause …" / "Activate …"): the website's form refuses submissions while it is off. */
export async function setFormEnabled(
  db: Database,
  user: CrmUser,
  key: string,
  input: unknown,
  now = new Date(),
): Promise<LeadGenOutcome> {
  if (!can(user, 'campaigns.edit')) return FORBIDDEN;
  if (!isInventoryForm(key)) return NOT_FOUND('form');
  const parsed = z.object({ enabled: z.boolean() }).safeParse(input);
  if (!parsed.success) return invalid('Say whether the form is on or off.');
  const { enabled } = parsed.data;
  const label = CAPTURE_FORMS[key].label;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ enabled: t.formSettings.enabled })
      .from(t.formSettings)
      .where(eq(t.formSettings.formKey, key))
      .for('update');
    const before = row?.enabled !== false;
    await tx
      .insert(t.formSettings)
      .values({ formKey: key, enabled, updatedAt: now })
      .onDuplicateKeyUpdate({ set: { enabled, updatedAt: now } });
    if (before !== enabled) {
      await audit(tx, {
        actorId: user.actor.id,
        action: 'capture_form.changed',
        entity: 'capture_form',
        entityId: key,
        before: { name: label, enabled: before },
        after: { name: label, enabled },
        ip: user.ip,
        at: now,
      });
    }
    return {
      ok: true,
      message: enabled ? `${label} is live on the website` : `${label} paused · the website’s form is closed`,
    };
  });
}

// ── Campaigns ───────────────────────────────────────────────────────────────────────────────────────────────────

const blank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const optionalText = (max: number, message: string) =>
  z.preprocess((v) => (blank(v) ? null : v), z.string().trim().max(max, message).nullable());
const optionalEnum = <T extends readonly [string, ...string[]]>(values: T, message: string) =>
  z.preprocess((v) => (blank(v) ? null : v), z.enum(values, { error: message }).nullable());
const optionalDate = z.preprocess((v) => (blank(v) ? null : v), z.iso.date({ error: 'Pick a date.' }).nullable());
const optionalEtb = z.preprocess(
  (v) => (blank(v) ? null : typeof v === 'string' ? Number(v.replace(/[\s,]/g, '')) : v),
  z
    .number({ error: 'Enter an amount in ETB.' })
    .int('Enter a whole amount in ETB.')
    .min(0, 'Enter an amount in ETB.')
    .max(100_000_000_000, 'This amount is too large.')
    .nullable(),
);

const OBJECTIVES = Object.keys(CAMPAIGN_OBJECTIVES) as [string, ...string[]];
const campaignFields = {
  name: z
    .string({ error: 'Name the campaign.' })
    .trim()
    .min(2, 'Name the campaign.')
    .max(160, 'Keep the name under 160 characters.'),
  platform: optionalEnum(t.LEAD_SOURCES, 'Choose a platform.'),
  channel: optionalEnum(t.LEAD_CHANNELS, 'Choose a channel.'),
  channelLabel: optionalText(80, 'Keep the channel under 80 characters.'),
  projectId: optionalText(32, 'Choose a project.'),
  objective: optionalEnum(OBJECTIVES, 'Choose an objective.'),
  live: z.boolean().optional(),
  budget: optionalEtb,
  startsOn: optionalDate,
  endsOn: optionalDate,
};
const createSchema = z
  .object({
    ...campaignFields,
    utm: z.preprocess(
      (v) => (blank(v) ? undefined : typeof v === 'string' ? utmSlug(v) : v),
      z
        .string()
        .min(2, 'Use letters and digits for the UTM name.')
        .max(120, 'Keep the UTM name under 120 characters.')
        .optional(),
    ),
  })
  .refine((v) => !v.startsOn || !v.endsOn || v.endsOn >= v.startsOn, {
    message: 'The end date is before the start.',
    path: ['endsOn'],
  });
const updateSchema = z.object(campaignFields).partial();

type CampaignInput = z.infer<typeof updateSchema>;

async function checkProject(db: Database, projectId: string | null | undefined): Promise<boolean> {
  if (!projectId) return true;
  const [p] = await db.select({ id: t.projects.id }).from(t.projects).where(eq(t.projects.id, projectId)).limit(1);
  return Boolean(p);
}

const campaignValues = (v: CampaignInput) => ({
  ...(v.name !== undefined && { name: v.name }),
  ...(v.platform !== undefined && { platform: v.platform as t.LeadSource | null }),
  ...(v.channel !== undefined && { channel: v.channel as t.LeadChannel | null }),
  ...(v.channelLabel !== undefined && { channelLabel: v.channelLabel }),
  ...(v.projectId !== undefined && { projectId: v.projectId }),
  ...(v.objective !== undefined && { objective: v.objective }),
  ...(v.live !== undefined && { status: v.live ? ('live' as const) : ('paused' as const) }),
  ...(v.budget !== undefined && { budgetEtb: v.budget }),
  ...(v.startsOn !== undefined && { startsOn: v.startsOn }),
  ...(v.endsOn !== undefined && { endsOn: v.endsOn }),
});

/** "New campaign": a registry entry. Its UTM name (`utm_campaign`) is fixed once saved, so reports never split. */
export async function createCampaign(
  db: Database,
  user: CrmUser,
  input: unknown,
  now = new Date(),
): Promise<LeadGenOutcome> {
  if (!can(user, 'campaigns.create')) return FORBIDDEN;
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return invalid(firstError(errors), errors);
  }
  const v = parsed.data;
  const utm = v.utm ?? utmSlug(v.name);
  if (utm.length < 2) return invalid('Use letters and digits for the UTM name.', { utm: 'Use letters and digits.' });
  if (!(await checkProject(db, v.projectId))) return invalid('Choose a project.', { projectId: 'Choose a project.' });
  return db.transaction(async (tx) => {
    const [taken] = await tx
      .select({ id: t.campaigns.id })
      .from(t.campaigns)
      .where(eq(t.campaigns.utmCampaign, utm))
      .limit(1);
    if (taken) {
      return {
        ...conflict('exists', `A campaign already uses “${utm}”: pick it from the list, or name this one differently.`),
        errors: { utm: 'Already used by another campaign.' },
      };
    }
    const values = { ...campaignValues(v), name: v.name, utmCampaign: utm, createdAt: now, updatedAt: now };
    const [row] = await tx.insert(t.campaigns).values(values).$returningId();
    await audit(tx, {
      actorId: user.actor.id,
      action: 'campaign.created',
      entity: 'campaign',
      entityId: String(row!.id),
      after: { name: v.name, utm, status: values.status ?? 'live' },
      ip: user.ip,
      at: now,
    });
    return { ok: true, status: 201, id: row!.id, message: `${v.name} added · UTM ${utm}` };
  });
}

/** The campaign editor's "Save": only the fields sent; the UTM name stays. */
export async function updateCampaign(
  db: Database,
  user: CrmUser,
  id: number,
  input: unknown,
  now = new Date(),
): Promise<LeadGenOutcome> {
  if (!can(user, 'campaigns.edit')) return FORBIDDEN;
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return invalid(firstError(errors), errors);
  }
  const v = parsed.data;
  if (!(await checkProject(db, v.projectId))) return invalid('Choose a project.', { projectId: 'Choose a project.' });
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(t.campaigns).where(eq(t.campaigns.id, id)).for('update');
    if (!c) return NOT_FOUND('campaign');
    const starts = v.startsOn !== undefined ? v.startsOn : c.startsOn;
    const ends = v.endsOn !== undefined ? v.endsOn : c.endsOn;
    if (starts && ends && ends < starts) {
      return invalid('The end date is before the start.', { endsOn: 'The end date is before the start.' });
    }
    const values = campaignValues(v);
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const [k, value] of Object.entries(values)) {
      const old = (c as Record<string, unknown>)[k] ?? null;
      if (old !== value) {
        before[k] = old;
        after[k] = value;
      }
    }
    if (!Object.keys(after).length) return { ok: true, message: 'No changes to save' };
    await tx
      .update(t.campaigns)
      .set({ ...values, updatedAt: now })
      .where(eq(t.campaigns.id, id));
    await audit(tx, {
      actorId: user.actor.id,
      action: 'campaign.updated',
      entity: 'campaign',
      entityId: String(id),
      before,
      after: { ...after, name: values.name ?? c.name },
      ip: user.ip,
      at: now,
    });
    return { ok: true, id, message: `${values.name ?? c.name} saved` };
  });
}

const spendSchema = z.object({
  month: z.string({ error: 'Pick a month.' }).regex(MONTH_PATTERN, 'Pick a month.'),
  amount: optionalEtb,
});

/**
 * Spend for one month, entered by hand (`origin: 'manual'`; an import for the same month, later, takes precedence in
 * the reports). An empty amount removes the hand entry. `campaigns.spend_etb` keeps the total.
 */
export async function setCampaignSpend(
  db: Database,
  user: CrmUser,
  id: number,
  input: unknown,
  now = new Date(),
): Promise<LeadGenOutcome> {
  if (!can(user, 'campaigns.edit')) return FORBIDDEN;
  const parsed = spendSchema.safeParse(input);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return invalid(firstError(errors), errors);
  }
  const { month, amount } = parsed.data;
  const day = `${month}-01`;
  return db.transaction(async (tx) => {
    const [c] = await tx
      .select({ id: t.campaigns.id, name: t.campaigns.name })
      .from(t.campaigns)
      .where(eq(t.campaigns.id, id))
      .for('update');
    if (!c) return NOT_FOUND('campaign');
    const where = and(
      eq(t.campaignSpend.campaignId, id),
      eq(t.campaignSpend.month, day),
      eq(t.campaignSpend.origin, 'manual'),
    );
    const [old] = await tx.select({ amount: t.campaignSpend.amountEtb }).from(t.campaignSpend).where(where);
    const before = old ? Number(old.amount) : null;
    if (before === amount) return { ok: true, id, message: 'No changes to save' };
    if (amount === null) await tx.delete(t.campaignSpend).where(where);
    else
      await tx
        .insert(t.campaignSpend)
        .values({ campaignId: id, month: day, amountEtb: amount, enteredBy: user.actor.id, origin: 'manual' })
        .onDuplicateKeyUpdate({ set: { amountEtb: amount, enteredBy: user.actor.id, updatedAt: now } });
    // The total: per month, the import if there is one, else the hand entry.
    await tx.execute(sql`update ${t.campaigns} set spend_etb = (
      select sum(coalesce(i.amount_etb, m.amount_etb)) from (select distinct month from campaign_spend where campaign_id = ${id}) mo
      left join campaign_spend i on i.campaign_id = ${id} and i.month = mo.month and i.origin = 'import'
      left join campaign_spend m on m.campaign_id = ${id} and m.month = mo.month and m.origin = 'manual'
    ), updated_at = ${now} where id = ${id}`);
    await audit(tx, {
      actorId: user.actor.id,
      action: 'campaign.spend_changed',
      entity: 'campaign',
      entityId: String(id),
      before: { name: c.name, month, amountEtb: before },
      after: { name: c.name, month, amountEtb: amount },
      ip: user.ip,
      at: now,
    });
    return {
      ok: true,
      id,
      message:
        amount === null
          ? `${c.name} · ${monthLabel(month)} spend removed`
          : `${c.name} · ${monthLabel(month)} spend ${etbText(amount)}`,
    };
  });
}

// ── Tracked links ───────────────────────────────────────────────────────────────────────────────────────────────

const destination = z
  .string({ error: 'Pick the page the link opens.' })
  .trim()
  .min(1, 'Pick the page the link opens.')
  .max(255, 'This page address is too long.')
  .refine((p) => isSitePath(p) && !/^\/(am|go)(\/|$)/.test(p), 'Use a page of this website, e.g. /projects/….');
const linkSchema = z.object({
  page: destination,
  source: z.enum(LINK_SOURCES, { error: 'Choose a source.' }),
  medium: z.enum(LINK_MEDIUMS, { error: 'Choose a medium.' }),
  /** A campaign's UTM name or name, from the registry; empty for an agent's or partner's own link. */
  campaign: z.string().trim().max(160).optional().default(''),
  content: z.string().trim().max(120, 'Keep the content under 120 characters.').optional().default(''),
  placement: z.string().trim().max(160, 'Keep the placement under 160 characters.').optional().default(''),
  code: z
    .string()
    .trim()
    .toLowerCase()
    .max(40, 'Keep the short code under 40 characters.')
    .optional()
    .default('')
    .refine((c) => !c || CODE_PATTERN.test(c), 'Use 2–40 letters, digits, “-” or “_” for the short code.'),
});

/** A registry campaign by its UTM name, its name, or the slug of what was typed ("Sky Living" → sky_living). */
async function findCampaign(db: Database, text: string) {
  const typed = text.trim();
  if (!typed) return null;
  const slug = utmSlug(typed);
  const [c] = await db
    .select({ id: t.campaigns.id, name: t.campaigns.name, utm: t.campaigns.utmCampaign })
    .from(t.campaigns)
    .where(
      sql`${t.campaigns.utmCampaign} = ${typed} or ${t.campaigns.utmCampaign} = ${slug} or lower(${t.campaigns.name}) = ${typed.toLowerCase()}`,
    )
    .limit(1);
  return c ?? null;
}

/** The link's landing URL, relative to the site: the page with its UTM tags (the builder's link). */
const landingUrl = (page: string, l: { source: string; medium: string; campaign: string; content: string }) => {
  const [path, hash = ''] = page.split('#');
  const [base, query = ''] = path!.split('?');
  const extra = new URLSearchParams(query);
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']) extra.delete(k);
  const kept = extra.toString();
  const utm = utmQuery(l).slice(1);
  return `${base}?${kept ? `${kept}&` : ''}${utm}${hash ? `#${hash}` : ''}`;
};

/**
 * "Save to campaign": the builder's link as a tracked link for one placement, with its short code (given, or made
 * from the placement; a number is added when it is taken). The campaign must be in the registry (or empty, for an
 * agent's or partner's own link): a typed name that isn't one is refused, so a report can't split.
 */
export async function createLink(
  db: Database,
  user: CrmUser,
  input: unknown,
  now = new Date(),
): Promise<LeadGenOutcome> {
  if (!can(user, 'campaigns.create')) return FORBIDDEN;
  const parsed = linkSchema.safeParse(input);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return invalid(firstError(errors), errors);
  }
  const v = parsed.data;
  const campaign = await findCampaign(db, v.campaign);
  if (v.campaign && !campaign) {
    const message = `“${v.campaign}” isn’t a campaign yet: pick one from the list, or add it with New campaign.`;
    return invalid(message, { campaign: 'Pick a campaign from the list.' });
  }
  const content = utmSlug(v.content);
  const placement = v.placement || null;
  const base =
    v.code ||
    codeOf(placement?.replace(/\[[^\]]*\]/g, '') || `${v.source}-${content || v.medium}`) ||
    `${v.source}-${v.medium}`.replace(/_/g, '-');
  return db.transaction(async (tx) => {
    let code = base.slice(0, 40);
    for (let n = 2; ; n++) {
      const [taken] = await tx
        .select({ id: t.campaignLinks.id })
        .from(t.campaignLinks)
        .where(eq(t.campaignLinks.code, code))
        .limit(1);
      if (!taken) break;
      if (v.code) {
        return {
          ...conflict('exists', `The short link /go/${code} is taken: choose another code.`),
          errors: { code: 'Already used by another link.' },
        };
      }
      code = `${base.slice(0, 36)}-${n}`;
      if (n > 999) return conflict('exists', 'Choose a short code for this link.');
    }
    if (!LINK_CODE.test(code)) return invalid('Choose a short code for this link.', { code: 'Choose a short code.' });
    const url = landingUrl(v.page, {
      source: v.source,
      medium: v.medium,
      campaign: campaign?.utm ?? '',
      content,
    });
    const [row] = await tx
      .insert(t.campaignLinks)
      .values({
        campaignId: campaign?.id ?? null,
        code,
        placement,
        destination: v.page,
        page: v.page,
        url: campaign ? url : url.replace(/&?utm_campaign=campaign/, ''),
        utmSource: v.source,
        utmMedium: v.medium,
        utmContent: content || null,
        createdBy: user.actor.id,
        createdAt: now,
        updatedAt: now,
      })
      .$returningId();
    await audit(tx, {
      actorId: user.actor.id,
      action: 'tracked_link.created',
      entity: 'tracked_link',
      entityId: String(row!.id),
      after: {
        code,
        placement,
        destination: v.page,
        source: v.source,
        medium: v.medium,
        campaign: campaign?.utm ?? null,
        content: content || null,
      },
      ip: user.ip,
      at: now,
    });
    const short = shortLink(code);
    return { ok: true, status: 201, id: row!.id, code, short, message: `Saved · ${short.replace(/^https?:\/\//, '')}` };
  });
}

const linkUpdateSchema = z
  .object({
    destination: destination.optional(),
    placement: z.string().trim().max(160, 'Keep the placement under 160 characters.').optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change.');

/**
 * A tracked link's destination and placement (its label), or archive / restore it. The code, source, medium and
 * campaign stay: they are printed and posted, and its leads are counted by them. Archived links keep redirecting.
 */
export async function updateLink(
  db: Database,
  user: CrmUser,
  id: number,
  input: unknown,
  now = new Date(),
): Promise<LeadGenOutcome> {
  if (!can(user, 'campaigns.edit')) return FORBIDDEN;
  const parsed = linkUpdateSchema.safeParse(input);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return invalid(firstError(errors), errors);
  }
  const v = parsed.data;
  return db.transaction(async (tx) => {
    const [l] = await tx
      .select({
        id: t.campaignLinks.id,
        code: t.campaignLinks.code,
        destination: t.campaignLinks.destination,
        placement: t.campaignLinks.placement,
        source: t.campaignLinks.utmSource,
        medium: t.campaignLinks.utmMedium,
        content: t.campaignLinks.utmContent,
        archivedAt: t.campaignLinks.archivedAt,
        campaign: t.campaigns.utmCampaign,
      })
      .from(t.campaignLinks)
      .leftJoin(t.campaigns, eq(t.campaigns.id, t.campaignLinks.campaignId))
      .where(eq(t.campaignLinks.id, id))
      .for('update');
    if (!l) return NOT_FOUND('link');
    const set: Partial<typeof t.campaignLinks.$inferInsert> = {};
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    if (v.destination !== undefined && v.destination !== l.destination) {
      set.destination = v.destination;
      set.page = v.destination;
      const url = landingUrl(v.destination, {
        source: l.source,
        medium: l.medium,
        campaign: l.campaign ?? '',
        content: l.content ?? '',
      });
      set.url = l.campaign ? url : url.replace(/&?utm_campaign=campaign/, '');
      before.destination = l.destination;
      after.destination = v.destination;
    }
    const placement = v.placement === undefined ? undefined : v.placement || null;
    if (placement !== undefined && placement !== l.placement) {
      set.placement = placement;
      before.placement = l.placement;
      after.placement = placement;
    }
    const wasArchived = l.archivedAt !== null;
    if (v.archived !== undefined && v.archived !== wasArchived) {
      set.archivedAt = v.archived ? now : null;
    }
    if (!Object.keys(set).length) return { ok: true, id, message: 'No changes to save' };
    await tx
      .update(t.campaignLinks)
      .set({ ...set, updatedAt: now })
      .where(eq(t.campaignLinks.id, id));
    if (Object.keys(after).length) {
      await audit(tx, {
        actorId: user.actor.id,
        action: 'tracked_link.updated',
        entity: 'tracked_link',
        entityId: String(id),
        before: { code: l.code, ...before },
        after: { code: l.code, ...after },
        ip: user.ip,
        at: now,
      });
    }
    if (set.archivedAt !== undefined) {
      await audit(tx, {
        actorId: user.actor.id,
        action: v.archived ? 'tracked_link.archived' : 'tracked_link.restored',
        entity: 'tracked_link',
        entityId: String(id),
        before: { code: l.code, archived: wasArchived },
        after: { code: l.code, archived: v.archived },
        ip: user.ip,
        at: now,
      });
    }
    const name = `/go/${l.code}`;
    return {
      ok: true,
      id,
      message:
        set.archivedAt !== undefined
          ? v.archived
            ? `${name} archived · it keeps redirecting`
            : `${name} restored`
          : `${name} saved`,
    };
  });
}

/** For the tests: a code not taken yet. */
export async function codeTaken(db: Database, code: string, exceptId?: number): Promise<boolean> {
  const [row] = await db
    .select({ id: t.campaignLinks.id })
    .from(t.campaignLinks)
    .where(and(eq(t.campaignLinks.code, code), exceptId ? ne(t.campaignLinks.id, exceptId) : undefined))
    .limit(1);
  return Boolean(row);
}
