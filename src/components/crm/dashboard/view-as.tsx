'use client';
// The Dashboard top bar's "View as" select (design/CrmDashboard.dc.html; HANDOFF §7 "shows how the interface narrows
// per role"): a Super Admin sees the CRM as another role, read-only, through `viewAsAction` / `stopViewAsAction`
// (src/server/auth/view-as.ts: on the session, audited). Choosing Super Admin again ends it. Sales Agents see only
// their own records, so viewing as one needs a person: the first agent is chosen, and a second select (an addition,
// `data-qa-extra`) switches between them. Everyone else sees the select disabled, on their own role.
import { useRouter } from 'next/navigation';
import { useState, useTransition, type CSSProperties } from 'react';
import { stopViewAsAction, viewAsAction } from '@/server/auth/actions';

const LABEL: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  fontSize: '12px',
  color: 'var(--k-8690B0)',
  fontWeight: '700',
};

type Option = { value: string; label: string };

export function ViewAsSelect({
  options,
  role,
  person,
  people,
  enabled,
}: {
  options: Option[];
  /** The role in effect. */
  role: string;
  /** The person viewed as (Sales Agent), if any. */
  person: string | null;
  /** Active sales agents (Super Admin only). */
  people: { id: string; name: string }[];
  enabled: boolean;
}) {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // The choice shows at once; the server's answer (a fresh render) replaces it.
  const [chosen, setChosen] = useState({ role, person });
  const [base, setBase] = useState({ role, person });
  if (base.role !== role || base.person !== person) {
    setBase({ role, person });
    setChosen({ role, person });
  }

  const apply = (next: { role: string; person: string | null }) => {
    setChosen(next);
    setError(null);
    startTransition(async () => {
      const res = next.role === 'super_admin' ? await stopViewAsAction() : await viewAsAction(next.role, next.person);
      if (res.ok) router.refresh();
      else {
        setChosen({ role, person });
        setError(
          res.error === 'forbidden' ? 'Only a Super Admin can view as another role.' : 'That view isn’t available.',
        );
      }
    });
  };

  return (
    <>
      <label style={LABEL}>
        View as
        <select
          className="sel"
          value={chosen.role}
          disabled={!enabled || busy}
          title={enabled ? undefined : 'Only a Super Admin can view the CRM as another role'}
          onChange={(e) => {
            const next = e.target.value;
            apply({ role: next, person: next === 'sales_agent' ? (people[0]?.id ?? null) : null });
          }}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      {enabled && chosen.role === 'sales_agent' && people.length > 0 && (
        <label style={LABEL} data-qa-extra="view-as-person">
          Agent
          <select
            className="sel"
            value={chosen.person ?? ''}
            disabled={busy}
            onChange={(e) => apply({ role: 'sales_agent', person: e.target.value })}
          >
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && (
        <span role="alert" data-qa-extra="view-as-error" style={{ ...LABEL, color: 'var(--k-FF9C9C)' }}>
          {error}
        </span>
      )}
    </>
  );
}
