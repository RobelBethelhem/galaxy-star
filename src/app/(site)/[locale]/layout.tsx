/** @jsxImportSource @/lib/copy */
// Root layout for the public website (all 7 pages, both locales).
// Stylesheets exactly as the website designs load them: gs-web.css, then the page <style> (body{margin:0}).
// The fonts replace the designs' Google Fonts link (self-hosted, same families and weights) in three tiers
// (scripts/fonts.ts): the critical weights in fonts/site.css, Noto Sans Ethiopic per locale inline in <head> (a glyph
// subset for the locale's UI copy), and the weights used only below the fold, declared after the first paint.
import '@/styles/fonts/site.css';
import '@/styles/site/gs-web.css';
import '@/styles/site/page.css';

import type { Metadata } from 'next';
import { preload } from 'react-dom';
import { notFound } from 'next/navigation';
import { hasLocale } from 'next-intl';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { routing } from '@/i18n/routing';
import { CopyProvider } from '@/lib/copy/provider';
import { siteCopyEntries } from '@/lib/copy/server';
import { prerenderAtBuild } from '@/lib/build-flags';
import { FONT_PRELOADS, SITE_ETHIOPIC_CSS } from '@/lib/fonts.generated';
import { SITE_FONTS_SCRIPT } from '@/lib/site-fonts';
import { SITE_THEME_SCRIPT } from '@/lib/theme';
import { CurrencyOffer } from '@/components/site/chrome/currency-select';
import { InlineScript } from '@/components/site/chrome/inline-script';
import { SiteRoot } from '@/components/site/chrome/site-root';
import { getPublicRates } from '@/server/queries/rates';

export function generateStaticParams() {
  return prerenderAtBuild() ? routing.locales.map((locale) => ({ locale })) : [];
}

export async function generateMetadata({ params }: LayoutProps<'/[locale]'>): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Metadata' });
  return {
    metadataBase: new URL(process.env.SITE_URL ?? 'http://localhost:3000'),
    title: { default: t('siteName'), template: `%s · ${t('siteName')}` },
  };
}

export default async function SiteLayout({ children, params }: LayoutProps<'/[locale]'>) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  // The wordings published from the CRM (Home & pages › "Page text"), for the Client Components.
  const copy = await siteCopyEntries(locale);
  // The currencies staff switched on for the website (Currencies & rates): the header's currency list.
  const currencies = (await getPublicRates()).map((r) => r.code);

  // Faces used above the fold (scripts/fonts.ts). React hoists these into <head>.
  for (const href of [...FONT_PRELOADS.site, ...(locale === 'am' ? FONT_PRELOADS['site-am'] : [])]) {
    preload(href, { as: 'font', type: 'font/woff2', crossOrigin: '' });
  }
  return (
    <html lang={locale}>
      <head>
        {/* Noto Sans Ethiopic for this locale (its UI-copy subset + the full files), and the deferred weights. */}
        <style dangerouslySetInnerHTML={{ __html: SITE_ETHIOPIC_CSS[locale] }} />
        <InlineScript code={SITE_FONTS_SCRIPT} />
      </head>
      <body>
        {/* The design's root element: class "gs <theme>", Manrope, ink colour (Main.dc.html). The inline script, its
            first child, applies the saved theme before the first paint; SiteRoot keeps the class after hydration. */}
        <SiteRoot>
          <InlineScript code={SITE_THEME_SCRIPT} />
          <CopyProvider entries={copy}>
            <CurrencyOffer codes={currencies}>{children}</CurrencyOffer>
          </CopyProvider>
        </SiteRoot>
      </body>
    </html>
  );
}
