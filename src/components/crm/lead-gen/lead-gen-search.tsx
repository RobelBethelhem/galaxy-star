'use client';
// Lead capture & campaigns' top-bar search (design/CrmLeadGen.dc.html `label.search`, "Search forms, campaigns,
// UTM…"): it narrows the capture points, the campaigns and the tracked links through the URL (`?q=`). "/" focuses it,
// as in the other CRM top bars.
import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { leadGenHref, parseLeadGenQuery, type LeadGenQuery } from '@/lib/crm/lead-gen';

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export function LeadGenSearch({ query }: { query: LeadGenQuery }) {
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
    const now = parseLeadGenQuery(Object.fromEntries(new URLSearchParams(window.location.search)));
    if (q === now.q) return;
    router.replace(leadGenHref({ ...now, q }), { scroll: false });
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
      <span style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
        Search
      </span>
      <input
        ref={input}
        type="search"
        placeholder="Search forms, campaigns, UTM…"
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
