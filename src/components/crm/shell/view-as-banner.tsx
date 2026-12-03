'use client';
// The read-only banner of "View as" (an approved addition, `data-qa-extra`): on every CRM screen while a Super Admin
// views the CRM as another role or person, so it is always clear why edits are refused, with the way back. Its look
// is the designs' `.banner` (crm-ui.css, CrmDashboard), written inline because most screens' stylesheets don't have
// the class.
import { useRouter } from 'next/navigation';
import { useState, useTransition, type CSSProperties } from 'react';
import { stopViewAsAction } from '@/server/auth/actions';

const BANNER: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '12px',
  alignItems: 'center',
  margin: '16px clamp(16px, 2.5vw, 32px) 0',
  padding: '12px 16px',
  borderRadius: '12px',
  background: 'rgb(var(--r-159-176-255) / .08)',
  border: '1px solid rgb(var(--r-159-176-255) / .3)',
  color: 'var(--k-C9D2FF)',
  fontSize: '13px',
  fontWeight: '600',
};
const BUTTON: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minHeight: '40px',
  padding: '0 14px',
  borderRadius: '10px',
  font: '700 13px Manrope, sans-serif',
  cursor: 'pointer',
  whiteSpace: 'nowrap',
  color: 'var(--k-EDF0F7)',
  background: 'var(--k-111A3A)',
  border: '1px solid var(--k-26326A)',
};

export function ViewAsBanner({ label }: { label: string }) {
  const router = useRouter();
  const [stopping, setStopping] = useState(false);
  const [, startTransition] = useTransition();
  const [error, setError] = useState(false);
  const stop = async () => {
    setStopping(true);
    setError(false);
    const res = await stopViewAsAction();
    if (res.ok) startTransition(() => router.refresh());
    else {
      setStopping(false);
      setError(true);
    }
  };
  return (
    <div className="banner" role="status" data-qa-extra="view-as" style={BANNER}>
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"></path>
      </svg>
      <span style={{ flex: '1 1 260px' }}>
        Viewing as {label}: read-only. Nothing can be changed until you stop; starting and stopping are recorded in the
        audit trail.
        {error && <span role="alert"> Stopping didn’t work: try again.</span>}
      </span>
      <button type="button" style={BUTTON} onClick={stop} disabled={stopping}>
        Stop viewing as
      </button>
    </div>
  );
}
