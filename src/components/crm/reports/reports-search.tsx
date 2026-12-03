'use client';
// The Reports top bar's search (design/CrmReports.dc.html `label.search`: "Search reports, users, audit events…").
// Enter opens the report whose name or description has every word typed, and narrows the users table and the audit
// log to them (`?q=`; the audit log back to its first page); an empty search shows everything again. "/" focuses it,
// as on the other CRM screens.
import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { REPORTS, reportsHref, type ReportsQuery } from '@/lib/crm/reports';

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export function ReportsSearch({ query }: { query: ReportsQuery }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target)) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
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
        name="q"
        placeholder="Search reports, users, audit events…"
        defaultValue={query.q}
        key={query.q}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          const q = e.currentTarget.value.trim().slice(0, 100);
          const words = q.toLowerCase().split(/\s+/).filter(Boolean);
          const hit = words.length
            ? REPORTS.find((r) => words.every((w) => `${r.title} ${r.desc}`.toLowerCase().includes(w)))
            : undefined;
          router.replace(reportsHref({ ...query, q, aup: 1, ...(hit && { report: hit.key }) }), { scroll: false });
        }}
      />
    </label>
  );
}
