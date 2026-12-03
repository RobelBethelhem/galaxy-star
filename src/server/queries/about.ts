// Everything the About page (About.dc.html) shows from the database, in one cached read per locale:
// - the headline figures (companyFigures(): the founding year, and projects delivered, homes handed over and on-time
//   handovers calculated from the projects, as the Projects list's hero)
// - the company content CrmCompany edits (site_settings `about.timeline`, `about.values`, `about.leadership`,
//   `about.process`): the milestones with their photos, stats and links, the four values, the six leadership roles
//   (names stay "[Full name]" until the client supplies them) and the seven steps of "How we build"
// - the open roles (`job_roles`, `open`), in order
// - its page sections (page_sections, page `about`): the hero and story photos, the story's figure and the days
//   "Book a meeting" offers (scripts/seed-mappings.ts ABOUT_SECTIONS)
// The sales gallery's address, hours and number are the chrome's contact setting (getChromeSettings()). The CRM
// revalidates the tags it changes: `settings` (company content, figures), `pages` (sections), `careers` (roles), and
// the projects' tags move the calculated figures.
import 'server-only';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import { db } from '@/server/db/client';
import { jobRoles, media, pageSections, siteSettings, type L10n } from '@/server/db/schema';
import { DEFAULT_VALUE_ICON, type MeetingRules } from '@/lib/site/about';
import { isSiteIcon } from '@/lib/site/icons';
import type { Weekday } from '@/lib/site/diaspora-booking';
import { NAME_PLACEHOLDER, personText, storedPeople } from '@/lib/crm/people';
import { pickL10n, type Locale } from '@/lib/site/l10n';
import { companyFigures, type CompanyFigures } from './company';
import type { MediaRef } from './menu';
import { PROJECTS_TAGS } from './projects';

/** The CRM calls revalidateTag('careers') when it opens, closes, edits or reorders a role. */
export const CAREERS_TAG = 'careers';
export const ABOUT_TAGS = [...new Set([...PROJECTS_TAGS, 'settings', 'pages', CAREERS_TAG])];

/** A photo with the alt text the page gives it (the content's own, else media.alt). */
export type AboutImage = MediaRef & { alt: string };

/** A milestone of the timeline (`years` / `yr`). */
export type AboutYear = {
  year: string;
  /** The rail's short label: "Founded". */
  label: string;
  title: string;
  text: string;
  image: AboutImage | null;
  stats: { value: string; label: string }[];
  /** English route, e.g. "/projects/bole-atlas-residences". */
  href: string;
  linkLabel: string;
};

export type AboutRole = { id: number; title: string; team: string; location: string; type: string };

export type AboutData = {
  hero: AboutImage | null;
  figures: CompanyFigures;
  story: { image: AboutImage | null; figure: { value: string; label: string } | null };
  timeline: AboutYear[];
  values: { number: string; icon: string; title: string; text: string }[];
  /** The people of Leadership (src/lib/crm/people.ts): `photo` is the person's portrait, when one is set. */
  leadership: { role: string; name: string; responsibility: string; photo: AboutImage | null }[];
  process: { title: string; text: string }[];
  roles: AboutRole[];
  meeting: MeetingRules;
};

type Content = Record<string, unknown>;
const WEEKDAYS: readonly Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const SETTING_KEYS = ['about.timeline', 'about.values', 'about.leadership', 'about.process'];
const isObject = (v: unknown): v is Content => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const list = (v: unknown): Content[] => (Array.isArray(v) ? v.filter(isObject) : []);
const l10n = (v: unknown): L10n | null => (isObject(v) && typeof v.en === 'string' ? (v as L10n) : null);

async function loadAbout(locale: Locale): Promise<AboutData> {
  const [settingRows, sectionRows, roleRows, figures] = await Promise.all([
    db
      .select({ key: siteSettings.key, content: siteSettings.content })
      .from(siteSettings)
      .where(inArray(siteSettings.key, SETTING_KEYS)),
    db
      .select({ key: pageSections.key, content: pageSections.content })
      .from(pageSections)
      .where(and(eq(pageSections.pageKey, 'about'), eq(pageSections.visible, true))),
    db
      .select({
        id: jobRoles.id,
        title: jobRoles.title,
        team: jobRoles.team,
        location: jobRoles.location,
        type: jobRoles.type,
      })
      .from(jobRoles)
      .where(eq(jobRoles.open, true))
      .orderBy(asc(jobRoles.sort), asc(jobRoles.id)),
    companyFigures(),
  ]);
  const setting = new Map(settingRows.map((r) => [r.key, r.content]));
  const section = new Map(sectionRows.map((s) => [s.key, isObject(s.content) ? s.content : {}]));
  const s = (key: string): Content => section.get(key) ?? {};
  /** A translatable text (L10n, or a plain string the CRM saved) in the page's locale. */
  const text = (v: unknown) => (typeof v === 'string' ? v : pickL10n(l10n(v), locale));

  const years = list(setting.get('about.timeline'));
  const people = storedPeople(setting.get('about.leadership'), s('team').portraits);
  const mediaIds = [
    str(s('hero').image),
    str(s('story').image),
    ...years.map((y) => str(y.image)),
    ...people.map((p) => p.photo),
  ].filter((id): id is string => !!id);
  const mediaRows = mediaIds.length
    ? await db
        .select({ id: media.id, url: media.url, width: media.width, height: media.height, alt: media.alt })
        .from(media)
        .where(inArray(media.id, [...new Set(mediaIds)]))
    : [];
  const byId = new Map(mediaRows.map((m) => [m.id, m]));
  /** The photo of `content.image`, with `content.imageAlt` or the photo's own alt. */
  const image = (content: Content): AboutImage | null => {
    const m = byId.get(str(content.image) ?? '');
    if (!m) return null;
    const alt = content.imageAlt !== undefined ? text(content.imageAlt) : pickL10n(m.alt, locale);
    return { url: m.url, width: m.width, height: m.height, alt };
  };

  const figure = s('story').figure;
  const visit = s('visit');
  const meetingDays = (Array.isArray(visit.meetingDays) ? visit.meetingDays : []).filter((d): d is Weekday =>
    WEEKDAYS.includes(d as Weekday),
  );
  return {
    hero: image(s('hero')),
    figures,
    story: {
      image: image(s('story')),
      figure: isObject(figure) && str(figure.value) ? { value: str(figure.value)!, label: text(figure.label) } : null,
    },
    timeline: years
      .filter((y) => str(y.year))
      .map((y) => ({
        year: str(y.year)!,
        label: text(y.label),
        title: text(y.title),
        text: text(y.text),
        image: image(y),
        stats: list(y.stats).map((k) => ({ value: text(k.value), label: text(k.label) })),
        href: str(y.href) ?? '/projects',
        linkLabel: text(y.linkLabel),
      })),
    values: list(setting.get('about.values')).map((v) => ({
      number: str(v.number) ?? '',
      icon: isSiteIcon(v.icon) ? v.icon : DEFAULT_VALUE_ICON,
      title: text(v.title),
      text: text(v.text),
    })),
    leadership: people.map((p) => {
      const portrait = byId.get(p.photo ?? '');
      return {
        role: personText(p.role, locale),
        // HANDOFF §10: the placeholder stays until the client supplies the name.
        name: p.name || NAME_PLACEHOLDER,
        responsibility: personText(p.text, locale),
        photo: portrait
          ? { url: portrait.url, width: portrait.width, height: portrait.height, alt: pickL10n(portrait.alt, locale) }
          : null,
      };
    }),
    process: list(setting.get('about.process')).map((p) => ({ title: text(p.title), text: text(p.text) })),
    roles: roleRows,
    meeting: {
      meetingDays: meetingDays.length ? meetingDays : ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
      daysShown:
        typeof visit.daysShown === 'number' && visit.daysShown > 0 ? Math.min(Math.floor(visit.daysShown), 14) : 6,
    },
  };
}

/** The About page's data in `locale`, cached across requests and builds until the CRM revalidates one of ABOUT_TAGS. */
export const getAboutPage = unstable_cache(loadAbout, ['site-about'], { tags: ABOUT_TAGS });
