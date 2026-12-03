import { crmScreen, type CrmSlug } from '@/lib/crm-screens';
import { requireScreen } from '@/server/auth/guards';
import { CrmBell } from './bell';
import { crmTheme } from './crm-document';
import { CrmShell } from './shell/crm-shell';
import { CrmThemeToggle } from './theme-toggle';

/**
 * Stand-in until the screen is ported from its design (the phase is in src/lib/crm-screens.ts): signed-in users who
 * may open the screen see the CRM frame and a note; everyone else is sent to sign-in or the "no access" page.
 */
export async function CrmPlaceholder({ slug }: { slug: CrmSlug }) {
  const user = await requireScreen(slug);
  const screen = crmScreen(slug);
  return (
    <CrmShell
      screen={slug}
      user={user}
      header={
        <header className="top">
          <span style={{ flex: 1 }}></span>
          <CrmThemeToggle initial={await crmTheme()} />
          <CrmBell user={user} />
        </header>
      }
    >
      <main className="content">
        <h1 className="disp" style={{ margin: 0, fontSize: 'clamp(22px, 2.2vw, 30px)', fontWeight: 400 }}>
          {screen.title}
        </h1>
        <p className="sub" style={{ fontSize: 13 }}>
          Not ported yet: <code>design/{screen.design}.dc.html</code>, Phase {screen.phase}.
        </p>
      </main>
    </CrmShell>
  );
}
