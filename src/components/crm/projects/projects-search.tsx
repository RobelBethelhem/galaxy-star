'use client';
// Projects' top-bar search (design/CrmProjects.dc.html `label.search`): it narrows the list through the URL
// (`?q=`: the project's name, slug, ID or area), keeping the status tab and the project in the editor. "/" focuses
// it, as in the other CRM top bars.
import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { parseProjectsQuery, projectsHref, type ProjectsQuery } from '@/lib/crm/projects';

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export function ProjectsSearch({ query }: { query: ProjectsQuery }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target)) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      clearTimeout(timer.current);
    };
  }, []);
  const search = (q: string) => {
    clearTimeout(timer.current);
    // The URL's own state: a picked listing or tab has moved the URL on since the server rendered `query`.
    const now = parseProjectsQuery(new URLSearchParams(window.location.search));
    if (q === now.q) return;
    router.replace(projectsHref({ ...now, q }), { scroll: false });
  };
  return (
    <label className="search">
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <circle cx="11" cy="11" r="7"></circle>
        <path d="M20 20l-4-4"></path>
      </svg>
      <span className="sr">Search</span>
      <input
        ref={input}
        type="search"
        placeholder="Search leads, listings, projects, articles…"
        defaultValue={query.q}
        onChange={(e) => {
          const q = e.currentTarget.value.trim();
          clearTimeout(timer.current);
          timer.current = setTimeout(() => search(q), 350);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          search(e.currentTarget.value.trim());
        }}
      />
      <span className="kbd">/</span>
    </label>
  );
}
