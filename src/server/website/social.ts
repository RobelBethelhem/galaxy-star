// Home & pages' "Footer & social links" (design/CrmWebsite.dc.html, Global): the addresses of the social accounts behind
// Home's footer icons (site_settings `social`, read by getChromeSettings(), tag `settings`; src/lib/site/social.ts).
// An empty address puts the icon back on the design's placeholder link (the contact section). `saveSocial` writes the
// four at once (only when one changed), audited as `social_links.changed` with the actor, then refreshes the website's
// `settings` tag. Website content & media edit (Super Admin, Marketing, Content Editor); "View as" is read-only.
import 'server-only';
import { eq } from 'drizzle-orm';
import * as z from 'zod';
import { SOCIAL_NETWORKS, socialLinksOf, socialUrl, type SocialLinks, type SocialNetwork } from '@/lib/site/social';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx } from '@/server/db/types';
import { FORBIDDEN, invalid } from '@/server/leads/manage';
import { refreshSettings } from './contact';
import type { PublishOutcome } from './publish';

const NAMES = Object.fromEntries(SOCIAL_NETWORKS) as Record<SocialNetwork, string>;

const address = (name: string) =>
  z
    .string()
    .trim()
    .max(300, `The ${name} address can have 300 characters at most.`)
    .refine((v) => !v || socialUrl(v) !== null, `The ${name} address must start with https://.`);
const socialSchema = z
  .object(Object.fromEntries(SOCIAL_NETWORKS.map(([k, name]) => [k, address(name).optional()])))
  .strict();

/** The saved account addresses (only usable ones). */
export async function socialLinks(db: DbOrTx): Promise<SocialLinks> {
  const [row] = await db
    .select({ content: t.siteSettings.content })
    .from(t.siteSettings)
    .where(eq(t.siteSettings.key, 'social'));
  return socialLinksOf(row?.content);
}

/** "Save & publish": the four addresses ('' = the placeholder link), audited, then the website refreshed. */
export async function saveSocial(
  db: Database,
  user: CrmUser,
  body: unknown,
  now = new Date(),
): Promise<PublishOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const parsed = socialSchema.safeParse(body ?? {});
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[issue.path.join('.')] ??= issue.message;
    const first = Object.values(errors)[0];
    return invalid(
      first && !/^Invalid|^Unrecognized/.test(first) ? first : 'These addresses could not be read.',
      errors,
    );
  }
  const next: SocialLinks = socialLinksOf(parsed.data);
  const changed = await db.transaction(async (tx) => {
    await tx
      .select({ key: t.siteSettings.key })
      .from(t.siteSettings)
      .where(eq(t.siteSettings.key, 'social'))
      .for('update');
    const before = await socialLinks(tx);
    const keys = SOCIAL_NETWORKS.map(([k]) => k).filter((k) => (before[k] ?? '') !== (next[k] ?? ''));
    if (!keys.length) return [];
    await tx
      .insert(t.siteSettings)
      .values({ key: 'social', content: next, updatedBy: user.actor.id, createdAt: now, updatedAt: now })
      .onDuplicateKeyUpdate({ set: { content: next, draft: null, updatedBy: user.actor.id, updatedAt: now } });
    await audit(tx, {
      actorId: user.actor.id,
      action: 'social_links.changed',
      entity: 'site_setting',
      entityId: 'social',
      before: Object.fromEntries(keys.map((k) => [k, before[k] ?? null])),
      after: { fields: keys.map((k) => NAMES[k]), ...Object.fromEntries(keys.map((k) => [k, next[k] ?? null])) },
      ip: user.ip,
      at: now,
    });
    return keys;
  });
  if (!changed.length) {
    return { ok: true, unchanged: true, message: 'Nothing to publish: the website already links these accounts.' };
  }
  refreshSettings();
  const names = changed.map((k) => NAMES[k]);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return { ok: true, message: `Published to the website: ${list}.` };
}
