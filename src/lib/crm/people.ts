// The people of About › Leadership (at the owner's request, 10 Nov 2026): each person has their own title, name,
// line of text and photo, and people are added, removed and put in order in Home & pages › About us › Leadership
// ("Publish" sends the whole list: POST /api/crm/website/people, src/server/website/people.ts).
// Stored in site_settings `about.leadership`, as before: [{ role, name, responsibility, photo }], `role` and
// `responsibility` per language, `name` one text (the "[Full name]" placeholder until the client supplies it),
// `photo` a media id. Menu, about & careers still edits the names of the same list.
// No server imports: the website's query, the CRM's screen and the editor share this.

export type PersonText = { en: string; am: string };
/** A person as stored: the title, the name ('' = the placeholder), the line under it, the portrait's media id. */
export type StoredPerson = { role: PersonText; name: string; text: PersonText; photo: string | null };
/** A person's portrait as the screens show it. */
export type PersonPhoto = { id: string; url: string; alt: string; width: number | null; height: number | null };
/** A person in the editor (`key`: the row's identity while editing). */
export type PersonView = Omit<StoredPerson, 'photo'> & { key: string; photo: PersonPhoto | null };
/** POST /api/crm/website/people's body: the whole list, in order. */
export type PeopleBody = { people: StoredPerson[] };

export const PEOPLE_LIMITS = { people: 24, role: 80, name: 120, text: 300 } as const;
/** HANDOFF §10: shown until the client supplies the person's name. */
export const NAME_PLACEHOLDER = '[Full name]';
/** An empty name, or a bracketed placeholder ("[Full name]"). */
export const isNamePlaceholder = (name: string): boolean => !name.trim() || /^\[.*\]$/.test(name.trim());

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const l10n = (v: unknown): PersonText =>
  typeof v === 'string' ? { en: v, am: '' } : isObject(v) ? { en: str(v.en), am: str(v.am) } : { en: '', am: '' };

/**
 * The stored list as people. `legacyPortraits`: the About page's `team` section held the portraits by position for a
 * few hours on 10 Nov 2026 (before people could be added or removed); they are read until the list is first
 * published from the editor, which stores each person's `photo` and clears them.
 */
export function storedPeople(content: unknown, legacyPortraits?: unknown): StoredPerson[] {
  const list = (Array.isArray(content) ? content : []).filter(isObject);
  const legacy = Array.isArray(legacyPortraits) && !list.some((l) => 'photo' in l) ? legacyPortraits : [];
  return list.map((l, i) => {
    const name = str(l.name);
    return {
      role: l10n(l.role),
      name: isNamePlaceholder(name) ? '' : name,
      text: l10n(l.responsibility),
      photo: str(l.photo) || str(legacy[i]) || null,
    };
  });
}

/** A person's text in a language: Amharic falls back to English. */
export const personText = (text: PersonText, lang: string): string => (lang === 'am' && text.am ? text.am : text.en);

/** What the editor's list would store. */
export const peopleBody = (people: readonly PersonView[]): PeopleBody => ({
  people: people.map((p) => ({
    role: { en: p.role.en.trim(), am: p.role.am.trim() },
    name: isNamePlaceholder(p.name) ? '' : p.name.trim(),
    text: { en: p.text.en.trim(), am: p.text.am.trim() },
    photo: p.photo?.id ?? null,
  })),
});
/** Does the editor's list differ from the published one? */
export const peopleChanged = (draft: readonly PersonView[], published: readonly PersonView[]): boolean =>
  JSON.stringify(peopleBody(draft)) !== JSON.stringify(peopleBody(published));
