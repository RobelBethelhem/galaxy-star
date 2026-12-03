import { defineRouting } from 'next-intl/routing';

/**
 * English is unprefixed (/properties?type=villa, as HANDOFF §6 suggests); Amharic lives under /am.
 * The CRM (/admin) is English only and is not routed through next-intl.
 */
export const routing = defineRouting({
  locales: ['en', 'am'],
  defaultLocale: 'en',
  localePrefix: 'as-needed',
  // Visitors pick the language with the EN/አማ switch. Most pages have no Amharic copy yet (HANDOFF §10),
  // so the browser language never redirects anyone.
  localeDetection: false,
});

export type Locale = (typeof routing.locales)[number];
