// A page's layout for the website: the parts the CRM hid and the parts it added (Home & pages; page_sections). One
// cached read per page; the CRM refreshes the `layout` tag when it publishes a page's parts
// (src/server/website/layout.ts).
import 'server-only';
import { unstable_cache } from 'next/cache';
import type { LayoutPage } from '@/lib/site/page-layout';
import { db } from '@/server/db/client';
import { LAYOUT_TAG, readLayout } from '@/server/website/layout-store';

export const getPageLayout = unstable_cache((page: LayoutPage) => readLayout(db, page), ['site-layout'], {
  tags: [LAYOUT_TAG],
});
