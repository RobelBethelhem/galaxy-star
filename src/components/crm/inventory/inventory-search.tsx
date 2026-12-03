'use client';
// Units & reservations' top-bar search (design/CrmInventory.dc.html `label.search`, "Search unit, project, floor…"):
// it narrows the units table through the URL (`?q=`: the unit's code, building, floor, type, or its project's name or
// area), keeping the project and status filters and the selection. "/" focuses it, as in the other CRM top bars.
import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { inventoryHref, parseInventoryQuery, type InventoryQuery } from '@/lib/crm/inventory';

const SR = { position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)' } as const;
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

export function InventorySearch({ query }: { query: InventoryQuery }) {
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
    // The URL's own state: a picked unit has moved `?unit=` on since the server rendered `query`.
    const now = parseInventoryQuery(new URLSearchParams(window.location.search));
    if (q === now.q) return;
    router.replace(inventoryHref({ ...now, q, page: 1, act: '' }), { scroll: false });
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
      <span style={SR}>Search units</span>
      <input
        ref={input}
        type="search"
        placeholder="Search unit, project, floor…"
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
