'use client';
// Follow-ups & visits' top-bar search (design/CrmSchedule.dc.html `label.search`, "Search visits, customers, units…"):
// it narrows the week's visits and the follow-up tasks through the URL (`?q=`: the lead's name or ID, the visit's ID,
// the unit, the project; a task's title), keeping the other filters. "/" focuses it, as in the other CRM top bars.
import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { parseScheduleQuery, scheduleHref, type ScheduleQuery } from '@/lib/crm/schedule';

const SR = { position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)' } as const;
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export function ScheduleSearch({ query }: { query: ScheduleQuery }) {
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
    if (q === query.q) return;
    // The URL's own state: a picked card has moved `?visit=` on since the server rendered `query`.
    const now = parseScheduleQuery(new URLSearchParams(window.location.search));
    router.replace(scheduleHref({ ...now, q }), { scroll: false });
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
      <span style={SR}>Search</span>
      <input
        ref={input}
        type="search"
        placeholder="Search visits, customers, units…"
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
