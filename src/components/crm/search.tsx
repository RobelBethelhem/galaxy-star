'use client';
// The CRM top bar's search (`label.search` with the "/" key hint, CrmLeads, CrmDashboard, CrmPipeline…). "/" focuses
// it; Enter searches the Leads inbox (name, ID, listing, project, campaign; phone and email for the sales roles).
// Listings, projects and articles join the search when their screens are ported.
import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { inboxHref } from '@/lib/crm/leads-query';

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/** The visually hidden label as CrmLead writes it (its stylesheet has no `.sr` class). */
const SR_INLINE = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
} as const;

/**
 * `placeholder` and `kbd` follow the design's top bar; `inlineLabel` writes the hidden label with inline styles (CrmLead,
 * whose stylesheet has no `.sr`).
 */
export function CrmSearch({
  placeholder = 'Search leads, listings, projects, articles…',
  kbd = true,
  inlineLabel = false,
}: { placeholder?: string; kbd?: boolean; inlineLabel?: boolean } = {}) {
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
      {inlineLabel ? <span style={SR_INLINE}>Search</span> : <span className="sr">Search</span>}
      <input
        ref={input}
        type="search"
        placeholder={placeholder}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          router.push(inboxHref({ q: e.currentTarget.value.trim(), status: 'all' }));
        }}
      />
      {kbd && <span className="kbd">/</span>}
    </label>
  );
}

/** The top bar's gold "New lead" button: opens the Leads inbox's "New lead" form. */
export function NewLeadLink({ href }: { href: string }) {
  const router = useRouter();
  return (
    <a
      className="btn btn-gold"
      href={href}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        router.push(href);
      }}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M12 5v14M5 12h14"></path>
      </svg>
      New lead
    </a>
  );
}
