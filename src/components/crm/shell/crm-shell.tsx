// The CRM frame shared by the 13 screens: the sidebar (`aside.side`) exactly as the designs build it, filtered to the
// screens the signed-in role may open, with live badge counts and the user block; then `div.main` holding the
// screen's own top bar (`header.top`, which differs per design) and its `main.content`.
//
//   const user = await requireScreen('leads');
//   return (
//     <CrmShell screen="leads" user={user} header={<header className="top">…</header>}>
//       <main className="content">…</main>
//     </CrmShell>
//   );
//
// Rendered inside the screen's root layout (CrmDocument supplies the `.crm` root). The elements the designs don't have
// are marked `data-qa-extra` (ignored by the DOM-parity check): the sign-out button in the user block, while a
// Super Admin uses "View as" the read-only banner under the top bar (./view-as-banner.tsx), on every screen, and for
// a role that can only look at the screen the "view only" notice in the same place (./view-only-notice.tsx).
import type { ReactNode } from 'react';
import type { CrmSlug } from '@/lib/crm-screens';
import { MediaImage } from '@/components/site/media-image';
import { signOutAction } from '@/server/auth/actions';
import type { CrmUser } from '@/server/auth/guards';
import { ROLE_LABELS, can } from '@/server/auth/permissions';
import { canOpenScreen } from '@/server/auth/screens';
import { navBadges } from '@/server/crm/nav-badges';
import { db } from '@/server/db/client';
import { NAV, SCREEN_CHROME, avatarColor, iconPath, initials, viewOnly, type FootVariant, type NavKey } from './nav';
import { ViewAsBanner } from './view-as-banner';
import { ViewOnlyNotice } from './view-only-notice';

export async function CrmShell({
  screen,
  active,
  user,
  header,
  children,
}: {
  screen: CrmSlug;
  /** The sidebar item to highlight when it is not the screen's own (the media library, under Home & pages' rules). */
  active?: NavKey;
  user: CrmUser;
  header?: ReactNode;
  children: ReactNode;
}) {
  const chrome = SCREEN_CHROME[screen];
  const badges = await navBadges(db, user);
  const groups = NAV.map((g) => ({
    ...g,
    items: g.items.filter((it) => canOpenScreen(user, it.screen) && (!it.needs || can(user, it.needs))),
  })).filter((g) => g.items.length > 0);
  // A role that can only look at this screen is told so ("View as" has its own banner, which says read-only).
  const notice = user.viewAs ? null : viewOnly(user.role, active ?? chrome.active);

  return (
    <>
      <aside className="side" aria-label="CRM navigation">
        <a
          href="/admin/dashboard"
          aria-label="Galaxy Star CRM — dashboard"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            gap: 8,
            padding: '4px 8px 12px',
            position: 'relative',
          }}
        >
          <MediaImage
            media="/brand/gs-lockup-dark.min.png"
            className="lg lg-d"
            alt="Galaxy Star Real Estate"
            sizes="182px"
          />
          <MediaImage
            media="/brand/gs-lockup-light.min.png"
            className="lg lg-l"
            alt="Galaxy Star Real Estate"
            sizes="182px"
            fetchPriority="low"
          />
          <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: '.3em', color: 'var(--k-8690B0)' }}>
            CRM · CMS
          </span>
        </a>
        {groups.map((g) => (
          <nav className="ng" aria-label={g.title} key={g.title}>
            <span className="ngt">{g.title}</span>
            {g.items.map((it) => {
              const on = it.key === (active ?? chrome.active);
              const count = it.badge ? badges[it.badge.key] : 0;
              return (
                <a
                  className={on ? 'ni on' : 'ni'}
                  href={it.href}
                  key={it.key}
                  aria-current={on ? 'page' : undefined}
                  data-qa-extra={it.extra ? `nav-${it.key}` : undefined}
                >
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
                    <path d={iconPath(it.icon, chrome.icons)}></path>
                  </svg>
                  <span>{it.label}</span>
                  {it.badge && count > 0 && <span className={it.badge.cls}>{count}</span>}
                </a>
              );
            })}
          </nav>
        ))}
        <UserBlock variant={chrome.foot} user={user} />
      </aside>
      <div className="main">
        {header}
        {user.viewAs && (
          <ViewAsBanner
            label={
              user.viewAs.name
                ? `${user.viewAs.name} (${ROLE_LABELS[user.viewAs.role]})`
                : ROLE_LABELS[user.viewAs.role]
            }
          />
        )}
        {notice && <ViewOnlyNotice role={notice.role} who={notice.who} />}
        {children}
      </div>
    </>
  );
}

function SignOut() {
  return (
    <form action={signOutAction} data-qa-extra="sign-out" style={{ marginLeft: 'auto', display: 'flex' }}>
      <button type="submit" className="ib" aria-label="Sign out" title="Sign out">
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
          <path d="M9 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3M16 17l5-5-5-5M21 12H9"></path>
        </svg>
      </button>
    </form>
  );
}

/** The bottom of the sidebar, in the variant the screen's design uses. Shows the signed-in person and the role in effect. */
function UserBlock({ variant, user }: { variant: FootVariant; user: CrmUser }) {
  const name = user.actor.name;
  const ini = initials(name);
  const role = ROLE_LABELS[user.role];
  const color = avatarColor(user.actor.id);
  const row = {
    marginTop: 'auto',
    display: 'flex',
    gap: 10,
    alignItems: 'center',
    padding: '10px 8px',
    position: 'relative',
  } as const;
  const who = (minWidth: boolean) => (
    <span style={{ display: 'flex', flexDirection: 'column', gap: 2, ...(minWidth ? { minWidth: 0 } : {}) }}>
      <strong style={{ fontSize: 13 }}>{name}</strong>
      <span className="sub">{role}</span>
    </span>
  );

  if (variant === 'live') {
    return (
      <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 10, position: 'relative' }}>
        <a
          href="/"
          style={{
            display: 'flex',
            gap: 10,
            alignItems: 'center',
            padding: 12,
            borderRadius: 12,
            background: 'rgb(var(--r-75-227-154) / .06)',
            border: '1px solid rgb(var(--r-75-227-154) / .25)',
            color: 'var(--k-C9D0E6)',
            fontSize: 12,
          }}
        >
          <span className="live">Live</span>
          <span>Website in sync · view site ↗</span>
        </a>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 8px' }}>
          <span className="av" style={{ width: 36, height: 36, fontSize: 12 }}>
            {ini}
          </span>
          {who(true)}
          <SignOut />
        </div>
      </div>
    );
  }
  if (variant === 'inline') {
    return (
      <div style={row}>
        <span
          style={{
            width: 36,
            height: 36,
            borderRadius: '50%',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: color,
            color: 'var(--k-0A0F24)',
            font: '800 12px Manrope, sans-serif',
          }}
        >
          {ini}
        </span>
        {who(false)}
        <SignOut />
      </div>
    );
  }
  return (
    <div style={row}>
      <span
        className="av"
        style={{ width: 36, height: 36, fontSize: 12, ...(variant === 'colored' ? { background: color } : {}) }}
      >
        {ini}
      </span>
      {who(false)}
      <SignOut />
    </div>
  );
}
