'use client';
// Home & pages: the page editor's state, shared by the top bar, the preview and the panels (all rendered inside
// CrmShell, as siblings). Everything typed or switched is a draft here until "Publish N changes" sends it:
// - Home's hero copy, search title and description, and photos (POST /api/crm/website/home);
// - each page's parts hidden, shown, added, changed or removed (POST /api/crm/website/layout);
// - the people of About › Leadership (POST /api/crm/website/people);
// - the card groups of the pages: steps, value cards, questions… (POST /api/crm/website/lists, one call a group);
// - the website's wordings, per language (POST /api/crm/website/copy).
// The count on the button is what differs from the website (draftChanges, src/lib/crm/website.ts).
import { useRouter } from 'next/navigation';
import { createContext, useContext, useState, type ReactNode } from 'react';
import type { Draft } from '@/lib/crm/page-text';
import type { ListItemView } from '@/lib/crm/lists';
import type { PersonView } from '@/lib/crm/people';
import type { ListKey } from '@/lib/site/content-lists';
import {
  draftChanges,
  type ContactDetails,
  type HeroCopy,
  type Lang,
  type LinksCheck,
  type PhotoSlot,
  type SlotPhoto,
  type WebsiteData,
} from '@/lib/crm/website';
import type { AddedPart, LayoutPage } from '@/lib/site/page-layout';
import { SOCIAL_NETWORKS, type SocialLinks, type SocialNetwork } from '@/lib/site/social';

export type Tone = 'ok' | 'warn' | 'err';
export type Notice = { at: string; text: string; tone: Tone } | null;
export const TONE_COLOR: Record<Tone, string> = {
  ok: 'var(--k-4BE39A)',
  warn: 'var(--k-F7C25A)',
  err: 'var(--k-FF9C9C)',
};

/** The editor's pages: the website's, and "Contact & social" (the contact details and the footer's accounts). */
export type EditorPage = LayoutPage | 'contact';

export type State = {
  data: WebsiteData;
  page: EditorPage;
  /** The part open in the panel (its key), or null. */
  part: string | null;
  lang: Lang;
  device: 'desktop' | 'phone';
  hero: Record<Lang, HeroCopy>;
  seo: Record<Lang, [string, string]>;
  photos: Record<PhotoSlot, SlotPhoto | null>;
  /** Photos uploaded in this page (offered in every picker). */
  uploaded: SlotPhoto[];
  alts: Partial<Record<PhotoSlot, string>>;
  hidden: Partial<Record<LayoutPage, Record<string, boolean>>>;
  added: Partial<Record<LayoutPage, AddedPart[]>>;
  texts: Draft;
  /** The people of About › Leadership as edited (null: as published). */
  people: PersonView[] | null;
  /** The card groups as edited (a group not touched is not here). */
  lists: Partial<Record<ListKey, ListItemView[]>>;
  /** "Contact details" and "Social links": their drafts ('' = the placeholder link). */
  contact: ContactDetails;
  social: Record<SocialNetwork, string>;
  /** The last links check, and a run in progress. */
  check: LinksCheck | null;
  checking: boolean;
  busy: boolean;
  uploading: PhotoSlot | null;
  /** Just published: the button says so until the next change. */
  published: boolean;
  /** Changes when the preview must load the page again (after a publish). */
  previewAt: number;
  notice: Notice;
};
export type Ctx = {
  s: State;
  set: (patch: Partial<State> | ((s: State) => Partial<State>)) => void;
  /** A change to the draft: also takes "Published ✓" and the top bar's answer away. */
  edit: (patch: (s: State) => Partial<State>) => void;
  publish: () => Promise<void>;
};
const WebsiteCtx = createContext<Ctx | null>(null);
export const useWebsite = () => useContext(WebsiteCtx)!;

const socialDraft = (links: SocialLinks) =>
  Object.fromEntries(SOCIAL_NETWORKS.map(([k]) => [k, links[k] ?? ''])) as Record<SocialNetwork, string>;

/** The fields that follow the server's copy (on load, and after a publish refreshes the data). */
const fromData = (data: WebsiteData) => ({
  data,
  hero: data.hero,
  seo: data.seo,
  photos: data.photos,
  people: null,
  lists: {},
  alts: {},
  contact: data.contact,
  social: socialDraft(data.social),
});

export type Answer = { ok: boolean; message?: string; photo?: SlotPhoto; check?: LinksCheck };
export async function send(url: string, body: FormData | object): Promise<Answer> {
  try {
    const form = body instanceof FormData;
    const res = await fetch(url, {
      method: 'POST',
      headers: form ? undefined : { 'content-type': 'application/json' },
      body: form ? body : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as Answer | null;
    return json ?? { ok: false, message: `The server answered ${res.status}: try again.` };
  } catch {
    return { ok: false, message: 'The server could not be reached: check the connection and try again.' };
  }
}

export function WebsiteState({ data, children }: { data: WebsiteData; children: ReactNode }) {
  const router = useRouter();
  const [s, setS] = useState<State>(() => ({
    ...fromData(data),
    page: 'home',
    part: null,
    lang: 'en',
    device: 'desktop',
    uploaded: [],
    hidden: {},
    added: {},
    texts: {},
    check: data.linksCheck,
    checking: false,
    busy: false,
    uploading: null,
    published: false,
    previewAt: 0,
    notice: null,
  }));
  // New server data (after a publish): follow it, keeping the page's place and its status line.
  if (s.data !== data) {
    setS((prev) => (prev.data.version === data.version ? { ...prev, data } : { ...prev, ...fromData(data) }));
  }
  const set: Ctx['set'] = (patch) =>
    setS((prev) => ({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) }));
  const edit: Ctx['edit'] = (patch) =>
    setS((prev) => ({
      ...prev,
      ...patch(prev),
      published: false,
      notice: prev.notice?.at === 'top' ? null : prev.notice,
    }));

  const publish = async () => {
    if (s.busy) return;
    const { body, layouts, texts, people, lists, count } = draftChanges(s);
    if (!count) {
      set({ notice: { at: 'top', tone: 'ok', text: 'Nothing to publish: the website already shows this.' } });
      return;
    }
    set({ busy: true, notice: null });
    // What was published before a part of it failed is on the website: say so, and show it.
    const said: string[] = [];
    const failed = (r: Answer) => {
      const text = `${said.join(' ')} Not published: ${r.message ?? 'try again.'}`.trim();
      set({
        busy: false,
        notice: { at: 'top', tone: 'err', text },
        ...(said.length && { previewAt: Date.now() }),
      });
      if (said.length) router.refresh();
    };
    if (Object.keys(body).length) {
      const r = await send('/api/crm/website/home', body);
      if (!r.ok) return failed(r);
      said.push(r.message ?? 'Published.');
    }
    for (const layout of layouts) {
      const r = await send('/api/crm/website/layout', layout);
      if (!r.ok) return failed(r);
      said.push(r.message ?? 'Published.');
    }
    if (people) {
      const r = await send('/api/crm/website/people', people);
      if (!r.ok) return failed(r);
      said.push(r.message ?? 'Published.');
    }
    for (const list of lists) {
      const r = await send('/api/crm/website/lists', list);
      if (!r.ok) return failed(r);
      said.push(r.message ?? 'Published.');
    }
    if (texts.length) {
      const r = await send('/api/crm/website/copy', { changes: texts });
      if (!r.ok) return failed(r);
      said.push(`Published: ${texts.length === 1 ? '1 text' : `${texts.length} texts`}.`);
    }
    set({
      busy: false,
      published: true,
      previewAt: Date.now(),
      notice: { at: 'top', tone: 'ok', text: said.join(' ') },
    });
    router.refresh();
  };
  return <WebsiteCtx.Provider value={{ s, set, edit, publish }}>{children}</WebsiteCtx.Provider>;
}

/** The answer of an action. */
export function NoticeLine({ at }: { at: string }) {
  const { s } = useWebsite();
  if (s.notice?.at !== at) return null;
  return (
    <span
      role="status"
      data-qa-extra="status"
      className="sub"
      style={{ color: TONE_COLOR[s.notice.tone], fontWeight: 800, lineHeight: 1.5 }}
    >
      {s.notice.text}
    </span>
  );
}
