// The website's published wordings (site_settings `copy`; CRM › Home & pages › "Page text"). One cached read for
// every page; the CRM refreshes the `copy` tag when it publishes a wording (src/server/copy/manage.ts).
import 'server-only';
import { unstable_cache } from 'next/cache';
import { COPY_TAG, readCopyStore } from '@/server/copy/store';
import { db } from '@/server/db/client';

export const getSiteCopy = unstable_cache(() => readCopyStore(db), ['site-copy'], { tags: [COPY_TAG] });
