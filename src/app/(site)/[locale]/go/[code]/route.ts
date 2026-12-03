import { hasLocale } from 'next-intl';
import { routing } from '@/i18n/routing';
import { db } from '@/server/db/client';
import { handleGo } from '@/server/attribution/go';

/**
 * Short tracked links (docs/lead-attribution.md §4): /go/<code> (English) and /am/go/<code> (Amharic) redirect to the
 * link's page with its UTM tags and count the click. src/server/attribution/go.ts has the rules.
 */
async function go(request: Request, { params }: RouteContext<'/[locale]/go/[code]'>) {
  const { locale, code } = await params;
  if (!hasLocale(routing.locales, locale)) return new Response('Not found', { status: 404 });
  return handleGo(db, request, code, locale);
}

export const GET = go;
export const HEAD = go;
