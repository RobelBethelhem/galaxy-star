// 404 for URLs that match no route. It bypasses every layout, so it loads the website stylesheets itself.
// The designs have no 404 page; this uses only existing gs-web.css classes and tokens.
import '@/styles/fonts/site.css';
import '@/styles/site/gs-web.css';
import '@/styles/site/page.css';

import type { Metadata } from 'next';
import Link from 'next/link';
import { SITE_THEME_SCRIPT } from '@/lib/theme';

export const metadata: Metadata = { title: 'Page not found · Galaxy Star Real Estate' };

export default function GlobalNotFound() {
  return (
    <html lang="en">
      <body>
        <div
          className="gs dark"
          style={{ fontFamily: 'Manrope, system-ui, sans-serif', color: 'var(--ink)', minHeight: '100vh' }}
          suppressHydrationWarning
        >
          <script dangerouslySetInnerHTML={{ __html: SITE_THEME_SCRIPT }} />
          <main style={{ padding: '120px 24px', maxWidth: 1240, margin: '0 auto' }}>
            <h1 className="disp" style={{ margin: 0, fontWeight: 400 }}>
              Page not found
            </h1>
            <p style={{ color: 'var(--body)' }}>
              <Link href="/" style={{ color: 'var(--gold-ink)' }}>
                Go to the home page
              </Link>
            </p>
          </main>
        </div>
      </body>
    </html>
  );
}
