'use client';
// The Pipeline's top-bar search (design/CrmPipeline.dc.html `label.search`, "Search leads"): it filters the board and
// the list as the design's `setQ` does, through the URL (`?q=`, src/lib/crm/pipeline.ts), keeping the other filters.
// Name, ID, listing, project, campaign; phone and email for the roles that see them (searchWhere in inbox.ts).
import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { pipelineHref, type PipelineQuery } from '@/lib/crm/pipeline';

const SR = { position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)' } as const;
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export function PipelineSearch({ query }: { query: PipelineQuery }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    // "/" focuses the search, as in the other CRM top bars.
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
    if (q !== query.q) router.replace(pipelineHref({ ...query, q }), { scroll: false });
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
      <span style={SR}>Search leads</span>
      <input
        ref={input}
        type="search"
        placeholder="Search by name, phone, ID or property…"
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
    </label>
  );
}
