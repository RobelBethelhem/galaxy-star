'use client';
// Home & pages (`/admin/website`): the page editor. At the owner's request (10 Nov 2026) this screen is no longer the
// design's CrmWebsite layout (its page tree and section list were sample data; docs/qa/crm-website/README.md): it is
// built around the page itself, with the design's own classes (crm-tokens.css, crm-ui.css, website.css).
// - The top bar: the page and its unpublished changes, the editing language (English / አማርኛ: the preview and every
//   field follow it), "Open page ↗", "Publish N changes".
// - The pages, as tabs: every page of the website, and "Contact & social".
// - The editor (page-editor.tsx): the page on the left, its parts on the right.
// - Under it, the tools that are not about one part, each opened by its heading: the page's photos, the search
//   engines' title and description, every text of the page (also the messages a visitor only sees after an action),
//   the links check.
// One state for all of it, held by <WebsiteState> around the shell (website-state.tsx).
import { useState, type ReactNode } from 'react';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { PHOTO_SLOTS, draftChanges } from '@/lib/crm/website';
import { LAYOUT_PAGES, PAGES } from '@/lib/site/page-layout';
import { PageEditor, previewPath } from './page-editor';
import { PageText } from './page-text';
import { LinksCard, PagePhotos, SeoCard } from './website-tools';
import { NoticeLine, useWebsite, type EditorPage } from './website-state';

export { WebsiteState } from './website-state';

const PAGE_TABS: [EditorPage, string][] = [
  ...LAYOUT_PAGES.map((p): [EditorPage, string] => [p, PAGES[p].label]),
  ['contact', 'Contact & social'],
];
const pageLabel = (page: EditorPage) => (page === 'contact' ? 'Contact & social' : PAGES[page].label);

/** The top bar: the page · N unpublished changes, the editing language, Open page, Publish. */
export function WebsiteTop({ theme }: { theme: 'dark' | 'light' }) {
  const { s, set, publish } = useWebsite();
  const { count } = draftChanges(s);
  const href = previewPath(s.page, s.lang, s.data.samples);
  const done = s.published && count === 0;
  return (
    <header className="top">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', flex: '1 1 260px', minWidth: '0' }}>
        <span className="sub" style={{ fontWeight: '800', letterSpacing: '.12em', textTransform: 'uppercase' }}>
          Website CMS
        </span>
        <strong style={{ fontSize: '15px' }}>
          {pageLabel(s.page)} ·{' '}
          {done
            ? 'published just now'
            : count === 0
              ? 'no unpublished changes'
              : `${count} unpublished ${count === 1 ? 'change' : 'changes'}`}
        </strong>
        <NoticeLine at="top" />
      </div>
      <div className="seg" role="group" aria-label="Editing language">
        <button type="button" className={s.lang === 'en' ? 'on' : ''} onClick={() => set({ lang: 'en' })}>
          English
        </button>
        <button type="button" className={s.lang === 'am' ? 'on' : ''} onClick={() => set({ lang: 'am' })}>
          አማርኛ
        </button>
      </div>
      {href && (
        <a className="btn btn-ghost" href={href} target="_blank" rel="noopener">
          Open page ↗
        </a>
      )}
      <button
        type="button"
        className={done ? 'btn btn-ok' : 'btn btn-gold'}
        onClick={() => void publish()}
        disabled={!s.data.canEdit}
        aria-busy={s.busy || undefined}
      >
        {s.busy
          ? 'Publishing…'
          : done
            ? 'Published ✓'
            : count === 0
              ? 'Publish changes'
              : `Publish ${count} ${count === 1 ? 'change' : 'changes'}`}
      </button>
      <CrmThemeToggle initial={theme} />
    </header>
  );
}

/** A tool under the editor: its heading opens it. */
function Tool({
  id,
  title,
  note,
  open,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  note: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }} data-tool={id}>
      <button
        type="button"
        className="tn"
        style={{ minHeight: '52px', background: 'var(--k-0A1028)', border: '1px solid var(--k-18224A)' }}
        onClick={onToggle}
        aria-expanded={open}
      >
        <span style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
          <strong style={{ fontSize: '13px' }}>{title}</strong>
          <span className="sub" style={{ fontWeight: 600 }}>
            {note}
          </span>
        </span>
        <span className="c" aria-hidden="true">
          {open ? 'Close' : 'Open'}
        </span>
      </button>
      {open && children}
    </div>
  );
}

export function WebsiteMain() {
  const { s, set } = useWebsite();
  const [tool, setTool] = useState<string | null>(null);
  const toggle = (id: string) => () => setTool((t) => (t === id ? null : id));
  const textPage = s.page === 'contact' ? 'home' : s.page;
  return (
    <main className="content">
      <div className="tabs" role="tablist" aria-label="Pages of the website">
        {PAGE_TABS.map(([key, label]) => (
          <button
            type="button"
            role="tab"
            aria-selected={key === s.page}
            className={key === s.page ? 'on' : ''}
            onClick={() => set({ page: key, part: key === 'contact' ? 'contact' : null })}
            key={key}
          >
            {label}
          </button>
        ))}
      </div>

      <PageEditor />

      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <strong className="sub" style={{ letterSpacing: '.12em', textTransform: 'uppercase' }}>
          More for this page
        </strong>
        {PHOTO_SLOTS.some((x) => x.page === textPage) && (
          <Tool
            id="photos"
            title="All photos of this page"
            note={
              textPage === 'home'
                ? 'Home’s fixed photos in one place, and the link preview (share image)'
                : 'This page’s fixed photos in one place (each part also shows its own)'
            }
            open={tool === 'photos'}
            onToggle={toggle('photos')}
          >
            <PagePhotos page={textPage} />
          </Tool>
        )}
        {s.page === 'home' && (
          <Tool
            id="seo"
            title="Search engines"
            note="Home’s title and description as Google shows them"
            open={tool === 'seo'}
            onToggle={toggle('seo')}
          >
            <SeoCard />
          </Tool>
        )}
        <Tool
          id="texts"
          title="All texts of this page"
          note="Every wording, also the messages a visitor only sees after an action (errors, confirmations)"
          open={tool === 'texts'}
          onToggle={toggle('texts')}
        >
          <PageText key={textPage} data={s.data.pageText} canEdit={s.data.canEdit} page={textPage} />
        </Tool>
        <Tool
          id="links"
          title="Check links"
          note="Opens every link of the website and lists the broken ones"
          open={tool === 'links'}
          onToggle={toggle('links')}
        >
          <LinksCard />
        </Tool>
      </div>
    </main>
  );
}
