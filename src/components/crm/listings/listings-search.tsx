'use client';
// Website listings' top-bar search (design/CrmListings.dc.html `label.search`): it narrows the list through the URL
// (`?q=`: the listing's ID or title, its project or building, its area, its unit's code), keeping the type tab and the
// listing in the editor. "/" focuses it, as in the other CRM top bars.
import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { listingsHref, parseListingsQuery, type ListingsQuery } from '@/lib/crm/listings';

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export function ListingsSearch({ query }: { query: ListingsQuery }) {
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
    const now = parseListingsQuery(new URLSearchParams(window.location.search));
    if (q === now.q) return;
    router.replace(listingsHref({ ...now, q, page: 1, add: false }), { scroll: false });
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
