// The frame of the CRM screens that have no design (sign-in, two-step login, invitation, password reset, no access):
// one centred `.card` built only from the CRM's own classes (crm-tokens.css + crm-ui.css) and inline layout, in the
// CRM's dark or light theme. (crm-ui.css has no box-sizing reset: the screens' own CSS adds it, so these set it inline.)
import type { ReactNode } from 'react';
import { MediaImage } from '@/components/site/media-image';
import { crmTheme } from '../crm-document';
import { CrmThemeToggle } from '../theme-toggle';

export async function AuthCard({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <main
      className="content"
      style={{
        flex: '1 1 100%',
        minHeight: '100vh',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
      }}
    >
      <section
        className="card"
        aria-labelledby="auth-h"
        style={{ width: 'min(440px, 100%)', gap: 20, boxSizing: 'border-box' }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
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
            <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: '.3em', color: 'var(--k-A3ACC6)' }}>
              CRM · CMS
            </span>
          </span>
          <CrmThemeToggle initial={await crmTheme()} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h1 id="auth-h" className="disp" style={{ margin: 0, fontSize: 24, fontWeight: 400 }}>
            {title}
          </h1>
          {intro && <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: 'var(--k-C9D0E6)' }}>{intro}</p>}
        </div>
        {children}
      </section>
    </main>
  );
}
