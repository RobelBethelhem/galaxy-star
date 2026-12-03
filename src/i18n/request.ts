import { hasLocale } from 'next-intl';
import { getRequestConfig } from 'next-intl/server';
import en from '../../messages/en.json';
import { routing } from './routing';

type Messages = Record<string, Record<string, string>>;

/** Amharic strings fall back to English, key by key, until the client supplies translations (HANDOFF §10). */
function withEnglishFallback(messages: Messages): Messages {
  const merged: Messages = {};
  for (const [namespace, strings] of Object.entries(en as Messages)) {
    merged[namespace] = { ...strings, ...messages[namespace] };
  }
  return merged;
}

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;
  const messages =
    locale === 'en' ? en : withEnglishFallback((await import(`../../messages/${locale}.json`)).default as Messages);
  return { locale, messages };
});
