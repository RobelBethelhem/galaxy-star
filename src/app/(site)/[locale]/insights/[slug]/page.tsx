/** @jsxImportSource @/lib/copy */
// Article page (`/insights/addis-ababa-homes-market-q3-2026-review`, `/am/insights/…`): the full-screen article reader
// of docs/design-handoff/design/Insights.dc.html (HANDOFF §5 "Article reader"), which the design opened over the
// Insights list, as a page of its own. The design draws one reader for every article; each published article renders
// through it with its own data (src/server/queries/article.ts).
//
// Page structure: the reader stands alone, as the design shows it (docs/porting.md "Sheets that become pages", the
// project page's pattern). Its `div.pv` is a fixed, full-viewport sheet with its own scroll (gs-web.css, unchanged)
// that covers the site header, footer and menu; so the page renders the sheet only, with no chrome hidden behind it
// (one h1). Its bar's back and close controls lead to the Insights list (back to it as the visitor left it, when they
// came from it), where the menu is. The sheet is the page's main landmark and takes focus on load, so the keyboard
// scrolls it. The reading-progress bar (`.rd-prog`) is the design's CSS: a scroll-driven animation of the sheet's own
// scroll, no JavaScript; like every animation it is off under reduced motion, as in the design.
//
// Rendering: static. The published articles are prerendered at build (both locales); any other slug renders on its
// first request (dynamicParams) and is cached; the data is one cached read per article, revalidated by tag
// (`articles`, `pages`, `projects`, `listings`, `settings`) when the CRM publishes, and within the hour (scheduled
// articles, times read). The Docker build has no database (PRERENDER=0): nothing is prerendered and each article
// renders on its first request. Slugs are lower-case (`/insights/Some-Slug` redirects); unknown and unpublished slugs
// are 404s.
//
// Client islands: the two "Copy link" buttons (one small context), the back and close links, the aside's monthly
// brief; everything else is server-rendered.
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { loadSiteCopy } from '@/lib/copy/server';
import { PageParts } from '@/components/site/page-parts';
import { getPageLayout } from '@/server/queries/layout';
import { KeepReading, ReaderArticle, ReaderAside, ReaderBar, ReaderHero } from '@/components/site/article/sections';
import { ArticleShare } from '@/components/site/article/share';
import { prerenderAtBuild } from '@/lib/build-flags';
import { absoluteUrl, shareLinks } from '@/lib/site/article-page';
import { articleHref } from '@/lib/site/articles';
import { localizeHref, type Locale } from '@/lib/site/l10n';
import { routing } from '@/i18n/routing';
import { getArticlePage, getPublishedArticleSlugs } from '@/server/queries/article';

/** Scheduled articles reaching their time and the times read ("Keep reading" order) refresh within the hour. */
export const revalidate = 3600;

const siteUrl = () => process.env.SITE_URL ?? 'http://localhost:3000';

export async function generateStaticParams(): Promise<{ slug: string }[]> {
  if (!prerenderAtBuild()) return [];
  return (await getPublishedArticleSlugs()).map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: PageProps<'/[locale]/insights/[slug]'>): Promise<Metadata> {
  const { locale, slug } = await params;
  const data = await getArticlePage(slug.toLowerCase(), locale as Locale);
  if (!data) return {};
  const a = data.article;
  const title = a.seoTitle || a.title;
  const description = a.seoDescription || a.excerpt;
  return {
    title,
    description,
    alternates: {
      canonical: localizeHref(articleHref(a.slug), locale as Locale),
      languages: Object.fromEntries(routing.locales.map((l) => [l, localizeHref(articleHref(a.slug), l)])),
    },
    openGraph: {
      type: 'article',
      url: localizeHref(articleHref(a.slug), locale as Locale),
      title,
      description,
      publishedTime: a.publishedTime,
      ...(a.author && { authors: [a.author] }),
      ...(a.image && {
        images: [
          {
            url: a.image.url,
            ...(a.image.width && a.image.height && { width: a.image.width, height: a.image.height }),
            alt: a.title,
          },
        ],
      }),
    },
  };
}

export default async function ArticlePage({ params }: PageProps<'/[locale]/insights/[slug]'>) {
  const { locale: param, slug } = await params;
  setRequestLocale(param);
  await loadSiteCopy(param);
  const locale = param as Locale;
  const canonical = slug.toLowerCase();
  if (slug !== canonical) permanentRedirect(localizeHref(`/insights/${encodeURIComponent(canonical)}`, locale));
  const [data, layout] = await Promise.all([getArticlePage(canonical, locale), getPageLayout('article')]);
  if (!data) notFound();
  const a = data.article;
  // Shares and copies carry the page's canonical address (SITE_URL), never the address it was opened under.
  const url = absoluteUrl(siteUrl(), localizeHref(articleHref(a.slug), locale));
  const share = shareLinks(a.title, url);

  return (
    <ArticleShare url={url}>
      {/* tabIndex -1: the sheet takes focus on load (sheet-focus.ts), so the keyboard scrolls it; never in Tab order. */}
      <div className="pv" role="main" tabIndex={-1} style={{ outline: 'none' }} data-lenis-prevent="1">
        <PageParts
          page="article"
          locale={locale}
          layout={layout}
          parts={{
            bar: (
              <>
                <ReaderBar article={a} share={share} locale={locale} />
                <div className="rd-prog" aria-hidden="true" />
              </>
            ),
            hero: <ReaderHero article={a} />,
            body: (
              <div className="rd-body">
                <ReaderArticle data={data} locale={locale} whatsapp={share.whatsapp} />
                <ReaderAside article={a} locale={locale} />
              </div>
            ),
            more: <KeepReading data={data} locale={locale} />,
          }}
        />
      </div>
    </ArticleShare>
  );
}
