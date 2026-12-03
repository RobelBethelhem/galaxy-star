// The request's published wordings for Server Components (./runtime.ts reads them on every host element with text).
// A page loads them once, before its markup: `await loadSiteCopy(locale)` after setRequestLocale(). An element
// rendered before that (the layout renders beside the page) waits for the same load.
import 'server-only';
import { getLocale } from 'next-intl/server';
import { getSiteCopy } from '@/server/queries/copy';
import { requestCopy, setCopyLoader } from './runtime';
import { copyEntriesFor, wordingOf, type CopyEntries, type CopyLocale, type CopyMap } from './text';

const localeOf = (locale: string): CopyLocale => (locale === 'am' ? 'am' : 'en');

/** The wordings a language shows, as entries (for the browser's provider). */
export async function siteCopyEntries(locale: string): Promise<CopyEntries> {
  return copyEntriesFor(await getSiteCopy(), localeOf(locale));
}

/** Loads the request's wordings (once per render) and returns them. */
export function loadSiteCopy(locale: string): Promise<CopyMap> {
  const request = requestCopy();
  request.loading ??= siteCopyEntries(locale).then((entries) => (request.map = new Map(entries)));
  return request.loading;
}

setCopyLoader(async () => loadSiteCopy(await getLocale()));

/** A text outside the markup (a page's title or description) as published. */
export async function siteText(locale: string, text: string): Promise<string> {
  return wordingOf(await loadSiteCopy(locale), text);
}
