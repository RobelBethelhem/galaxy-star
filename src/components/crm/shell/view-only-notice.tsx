// The "view only" notice (an approved addition, `data-qa-extra`; 17 Nov 2026, found by the owner's own test): on a
// screen whose records the signed-in role can look at but not add or change, the buttons that would change something
// are switched off, and the designs don't style a switched-off button differently. A Sales Agent who clicked
// "+ New listing" saw nothing happen. This line, under the top bar, says why and who can.
// Its look is the designs' `.banner` (crm-ui.css, CrmDashboard), written inline because most screens' stylesheets
// don't have the class. The design comparison runs as a Super Admin, who never sees it.
import type { CSSProperties } from 'react';

const NOTICE: CSSProperties = {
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

/** "a Super Admin, Sales Manager or Content Editor" */
const oneOf = (roles: string[]): string =>
  roles.length < 2 ? (roles[0] ?? '') : `${roles.slice(0, -1).join(', ')} or ${roles[roles.length - 1]}`;

export function viewOnlyText(role: string, who: string[]): string {
  return (
    `View only: your role (${role}) can look at this screen but not add or change anything on it, ` +
    `so the buttons that would are switched off.` +
    (who.length ? ` A ${oneOf(who)} can.` : '')
  );
}

export function ViewOnlyNotice({ role, who }: { role: string; who: string[] }) {
  return (
    <div className="banner" role="note" data-qa-extra="view-only" style={NOTICE}>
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
        <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"></path>
      </svg>
      <span style={{ flex: '1 1 260px' }}>{viewOnlyText(role, who)}</span>
    </div>
  );
}
