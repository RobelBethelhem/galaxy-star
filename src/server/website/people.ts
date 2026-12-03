// The people of About › Leadership, from Home & pages (src/lib/crm/people.ts; at the owner's request, 10 Nov 2026).
// - `readPeople`: the list as the editor shows it (each person's title, name, text and portrait).
// - `savePeople` (POST /api/crm/website/people): the whole list as edited: people added, removed, put in order, each
//   with their own title, name, text and photo. One transaction, audited (`company_setting.changed` on
//   `about.leadership`, as Menu, about & careers audits the same list), for Website content & media edit; the
//   website's About page is refreshed (`settings`, `pages`).
import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';
import { revalidateTag } from 'next/cache';
import * as z from 'zod';
import {
  NAME_PLACEHOLDER,
  PEOPLE_LIMITS,
  storedPeople,
  type PersonPhoto,
  type PersonView,
  type StoredPerson,
} from '@/lib/crm/people';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx } from '@/server/db/types';
import { FORBIDDEN, invalid } from '@/server/leads/manage';
import type { PublishOutcome } from './publish';

export const PEOPLE_KEY = 'about.leadership';
/** The About page's cache tags this list is part of (src/server/queries/about.ts). */
export const PEOPLE_TAGS = ['settings', 'pages'] as const;

type Revalidator = (tags: readonly string[]) => void;
const nextRevalidator: Revalidator = (tags) => {
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch (e) {
      if (!process.env.VITEST) console.warn(`[people] could not refresh "${tag}":`, e instanceof Error ? e.message : e);
    }
  }
};
let revalidator: Revalidator = nextRevalidator;
/** Tests: record the refreshes instead (pass nothing to restore Next.js's). */
export function setPeopleRevalidator(fn?: Revalidator): void {
  revalidator = fn ?? nextRevalidator;
}

const teamSection = and(eq(t.pageSections.pageKey, 'about'), eq(t.pageSections.key, 'team'));
const legacyPortraits = (content: unknown): unknown =>
  content && typeof content === 'object' ? (content as { portraits?: unknown }).portraits : undefined;

/** The stored list (with the portraits the `team` section held by position before the list was first published). */
export async function storedPeopleOf(db: DbOrTx): Promise<{ people: StoredPerson[]; content: unknown }> {
  const [[setting], [team]] = await Promise.all([
    db.select({ content: t.siteSettings.content }).from(t.siteSettings).where(eq(t.siteSettings.key, PEOPLE_KEY)),
    db.select({ content: t.pageSections.content }).from(t.pageSections).where(teamSection),
  ]);
  return {
    people: storedPeople(setting?.content, legacyPortraits(team?.content)),
    content: setting?.content ?? null,
  };
}

/** The people as the editor shows them. */
export async function readPeople(db: DbOrTx): Promise<PersonView[]> {
  const { people } = await storedPeopleOf(db);
  const ids = [...new Set(people.map((p) => p.photo).filter((id): id is string => !!id))];
  const rows = ids.length
    ? await db
        .select({ id: t.media.id, url: t.media.url, alt: t.media.alt, width: t.media.width, height: t.media.height })
        .from(t.media)
        .where(inArray(t.media.id, ids))
    : [];
  const photos = new Map<string, PersonPhoto>(
    rows.map((m) => [m.id, { id: m.id, url: m.url, alt: m.alt?.en ?? '', width: m.width, height: m.height }]),
  );
  return people.map((p, i) => ({ ...p, key: `p${i}`, photo: (p.photo && photos.get(p.photo)) || null }));
}

const clean = (s: string) =>
  s
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
const line = (max: number, message: string) => z.string().transform(clean).pipe(z.string().max(max, message));
const personSchema = z
  .object({
    role: z
      .object({
        en: line(PEOPLE_LIMITS.role, `A title can have ${PEOPLE_LIMITS.role} characters at most.`),
        am: line(PEOPLE_LIMITS.role, `A title can have ${PEOPLE_LIMITS.role} characters at most.`),
      })
      .strict(),
    name: line(PEOPLE_LIMITS.name, `A name can have ${PEOPLE_LIMITS.name} characters at most.`),
    text: z
      .object({
        en: line(PEOPLE_LIMITS.text, `A person’s text can have ${PEOPLE_LIMITS.text} characters at most.`),
        am: line(PEOPLE_LIMITS.text, `A person’s text can have ${PEOPLE_LIMITS.text} characters at most.`),
      })
      .strict(),
    photo: z
      .string()
      .regex(/^[0-9a-f-]{36}$/i)
      .nullable(),
  })
  .strict();
const peopleSchema = z
  .object({
    people: z
      .array(personSchema)
      .min(1, 'Keep at least one person, or hide Leadership with its switch.')
      .max(PEOPLE_LIMITS.people, `Leadership can have ${PEOPLE_LIMITS.people} people at most.`),
  })
  .strict();

const nameOf = (p: StoredPerson) => p.name || p.role.en;
const list = (names: string[]) => names.map((n) => `“${n}”`).join(', ');
/** "added “Head of Finance”; removed “Head of Legal & Title”; changed 2 people; new order". */
function describe(before: StoredPerson[], after: StoredPerson[]): string {
  const same = (x: StoredPerson, y: StoredPerson) => JSON.stringify(x) === JSON.stringify(y);
  // A person is the one who was there as they are, else the one with the same title, else (a new title in the same
  // place) the one who was at that position; anyone else is new, and those not found again were removed.
  const left = new Set(before.map((_, i) => i));
  const from: (number | null)[] = after.map(() => null);
  const take = (at: number, i: number) => {
    from[at] = i;
    left.delete(i);
  };
  const match = (test: (was: StoredPerson, now: StoredPerson, i: number, at: number) => boolean) => {
    after.forEach((p, at) => {
      if (from[at] !== null) return;
      const i = [...left].find((n) => test(before[n]!, p, n, at));
      if (i !== undefined) take(at, i);
    });
  };
  match(same);
  match((was, now) => was.role.en === now.role.en);
  match((_was, _now, i, at) => i === at);
  const added = after.filter((_, at) => from[at] === null);
  const removed = [...left].map((i) => before[i]!);
  const changed = after.filter((p, at) => from[at] !== null && !same(before[from[at]!]!, p)).length;
  const order = from.filter((i): i is number => i !== null);
  const parts: string[] = [];
  if (added.length) parts.push(`added ${list(added.map(nameOf))}`);
  if (removed.length) parts.push(`removed ${list(removed.map(nameOf))}`);
  if (changed) parts.push(changed === 1 ? 'changed 1 person' : `changed ${changed} people`);
  if (order.some((n, i) => i > 0 && n < order[i - 1]!)) parts.push('new order');
  return parts.join('; ') || 'changed';
}

/** "Publish": the people of Leadership as edited, audited, then the website refreshed. */
export async function savePeople(
  db: Database,
  user: CrmUser,
  body: unknown,
  now = new Date(),
): Promise<PublishOutcome> {
  if (!can(user, 'content.edit')) return FORBIDDEN;
  const parsed = peopleSchema.safeParse(body ?? {});
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[issue.path.join('.')] ??= issue.message;
    const first = Object.values(errors)[0];
    return invalid(
      first && !/^Invalid|^Unrecognized|^Too /.test(first) ? first : 'The people could not be read.',
      errors,
    );
  }
  const people: StoredPerson[] = parsed.data.people;
  for (const [i, p] of people.entries()) {
    if (!p.role.en) {
      return invalid(
        `Write the title of person ${i + 1} (in English), for example “Head of Finance”, or remove the person.`,
        { [`people.${i}.role.en`]: 'Required.' },
      );
    }
  }
  const photoIds = [...new Set(people.map((p) => p.photo).filter((id): id is string => !!id))];

  let summary = '';
  const outcome = await db.transaction(async (tx) => {
    if (photoIds.length) {
      const found = await tx
        .select({ id: t.media.id })
        .from(t.media)
        .where(
          and(
            inArray(t.media.id, photoIds),
            eq(t.media.kind, 'image'),
            eq(t.media.private, false),
            eq(t.media.approvedForWeb, true),
          ),
        );
      if (found.length !== photoIds.length) return 'missing' as const;
    }
    const [setting] = await tx
      .select({ content: t.siteSettings.content })
      .from(t.siteSettings)
      .where(eq(t.siteSettings.key, PEOPLE_KEY))
      .for('update');
    const [team] = await tx.select({ content: t.pageSections.content }).from(t.pageSections).where(teamSection);
    const before = storedPeople(setting?.content, legacyPortraits(team?.content));
    // (The same people, but their portraits still held by position: stored with the people now.)
    const moved = legacyPortraits(team?.content) !== undefined;
    if (JSON.stringify(before) === JSON.stringify(people) && !moved) return 'same' as const;
    const content = people.map((p) => ({
      role: p.role.am ? p.role : { en: p.role.en },
      // HANDOFF §10: the placeholder stays until the client supplies the name.
      name: p.name || NAME_PLACEHOLDER,
      responsibility: p.text.am ? p.text : { en: p.text.en },
      photo: p.photo,
    }));
    await tx
      .insert(t.siteSettings)
      .values({ key: PEOPLE_KEY, content, updatedBy: user.actor.id, updatedAt: now })
      .onDuplicateKeyUpdate({ set: { content, draft: null, updatedBy: user.actor.id, updatedAt: now } });
    // Each person holds their portrait now: the positions the `team` section held are done with.
    if (moved) {
      const { portraits: _moved, ...rest } = team!.content as Record<string, unknown>;
      await tx.update(t.pageSections).set({ content: rest, updatedAt: now }).where(teamSection);
    }
    summary = describe(before, people);
    await audit(tx, {
      actorId: user.actor.id,
      action: 'company_setting.changed',
      entity: 'site_setting',
      entityId: PEOPLE_KEY,
      before: setting?.content ?? null,
      after: content,
      ip: user.ip,
      at: now,
    });
    return 'saved' as const;
  });
  if (outcome === 'missing') {
    return invalid('A chosen photo is no longer in the media library: choose another.', { photo: 'missing' });
  }
  if (outcome === 'same') {
    return { ok: true, unchanged: true, message: 'Nothing to publish: the website already shows these people.' };
  }
  revalidator(PEOPLE_TAGS);
  return { ok: true, message: `Published on About us: Leadership (${summary}).` };
}
