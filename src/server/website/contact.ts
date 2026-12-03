// Home & pages' "WhatsApp & phone numbers" (design/CrmWebsite.dc.html, Global): the contact details the website shows in
// the phone menu, Home's and About's contact sections, the Diaspora desk banner and the project pages' sales gallery
// (site_settings `contact`: phone, WhatsApp, address, opening hours; read by getChromeSettings(), tag `settings`). Until
// someone saves them the website shows the placeholders ("+251 [00 000 0000]", "[Street address]").
// `saveContact` writes the four fields at once (only when one changed), audited as `contact_details.changed` with the
// actor, then refreshes the website's `settings` tag. Website content & media edit (Super Admin, Marketing, Content
// Editor); "View as" is read-only.
import 'server-only';
import { eq } from 'drizzle-orm';
import { revalidateTag } from 'next/cache';
import * as z from 'zod';
import type { ContactDetails } from '@/lib/crm/website';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx } from '@/server/db/types';
import { FORBIDDEN, invalid } from '@/server/leads/manage';
import type { PublishOutcome } from './publish';

/** What the website shows before the client's details are saved (src/server/queries/menu.ts). */
export const CONTACT_PLACEHOLDERS: ContactDetails = {
  phone: '+251 [00 000 0000]',
  whatsapp: '+251 [00 000 0000]',
  address: '[Street address]',
  hours: '[Opening hours]',
};
const FIELD_NAME: Record<keyof ContactDetails, string> = {
  phone: 'phone',
  whatsapp: 'WhatsApp',
  address: 'address',
  hours: 'opening hours',
};

type Revalidator = (tags: readonly string[]) => void;
const nextRevalidator: Revalidator = (tags) => {
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch (e) {
      if (!process.env.VITEST)
        console.warn(`[website] could not refresh "${tag}":`, e instanceof Error ? e.message : e);
    }
  }
};
let revalidator: Revalidator = nextRevalidator;
/** Tests: record the refreshes instead (pass nothing to restore Next.js's). Also the social links' (./social.ts). */
export function setContactRevalidator(fn?: Revalidator): void {
  revalidator = fn ?? nextRevalidator;
}
/** Refreshes the website's chrome settings (`settings`: contact details, social links). */
export function refreshSettings(): void {
  revalidator(['settings']);
}

const field = (max: number, label: string) =>
  z.string().trim().min(1, `Write the ${label}.`).max(max, `The ${label} can have ${max} characters at most.`);
const phone = (label: string) =>
  field(40, label).regex(/^[+0-9 ()[\]./-]+$/, `The ${label} can have digits, spaces, + ( ) - . / only.`);
const contactSchema = z
  .object({
    phone: phone('phone number'),
    whatsapp: phone('WhatsApp number'),
    address: field(120, 'address'),
    hours: field(80, 'opening hours'),
  })
  .strict();

/** The contact details as the website shows them (saved, else the placeholders). */
export async function contactDetails(db: DbOrTx): Promise<ContactDetails> {
  const [row] = await db
    .select({ content: t.siteSettings.content })
    .from(t.siteSettings)
    .where(eq(t.siteSettings.key, 'contact'));
  const saved = (row?.content ?? {}) as Partial<ContactDetails>;
  const pick = (k: keyof ContactDetails) =>
    typeof saved[k] === 'string' && saved[k] ? saved[k] : CONTACT_PLACEHOLDERS[k];
  return { phone: pick('phone'), whatsapp: pick('whatsapp'), address: pick('address'), hours: pick('hours') };
}

/** "Save & publish": the four contact details, audited, then the website refreshed. */
export async function saveContact(
  db: Database,
  user: CrmUser,
  body: unknown,
  now = new Date(),
): Promise<PublishOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const parsed = contactSchema.safeParse(body ?? {});
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[issue.path.join('.')] ??= issue.message;
    const first = Object.values(errors)[0];
    return invalid(first && !/^Invalid|^Unrecognized/.test(first) ? first : 'These details could not be read.', errors);
  }
  const next = parsed.data;
  const changed = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ content: t.siteSettings.content })
      .from(t.siteSettings)
      .where(eq(t.siteSettings.key, 'contact'))
      .for('update');
    const before = await contactDetails(tx);
    const fields = (Object.keys(FIELD_NAME) as (keyof ContactDetails)[]).filter((k) => before[k] !== next[k]);
    if (!fields.length) return [];
    const content = { ...((row?.content ?? {}) as object), ...next };
    await tx
      .insert(t.siteSettings)
      .values({ key: 'contact', content, updatedBy: user.actor.id, createdAt: now, updatedAt: now })
      .onDuplicateKeyUpdate({ set: { content, draft: null, updatedBy: user.actor.id, updatedAt: now } });
    await audit(tx, {
      actorId: user.actor.id,
      action: 'contact_details.changed',
      entity: 'site_setting',
      entityId: 'contact',
      before: Object.fromEntries(fields.map((k) => [k, before[k]])),
      after: { fields: fields.map((k) => FIELD_NAME[k]), ...Object.fromEntries(fields.map((k) => [k, next[k]])) },
      ip: user.ip,
      at: now,
    });
    return fields;
  });
  if (!changed.length) {
    return { ok: true, unchanged: true, message: 'Nothing to publish: the website already shows these details.' };
  }
  refreshSettings();
  const names = changed.map((k) => FIELD_NAME[k]);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return { ok: true, message: `Published to the website: ${list}.` };
}
