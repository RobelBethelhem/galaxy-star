// After a change to a unit commits (its status, its reservation, its visibility, new units), the public pages that
// show it are refreshed at once: their cached data carries the `listings` and `projects` tags (src/server/queries/*:
// the Properties grid, quick view and compare, the property page, Home's carousel, the Projects list and the project
// page with their availability counts), and `revalidateTag(tag, { expire: 0 })` makes the next request read MySQL
// again instead of serving the old page (docs/plan.md §4: "refreshes the website cache").
//
// Outside a Next.js request (the database tests, scripts) there is nothing to refresh; tests swap the revalidator to
// see which tags a change refreshes.
import 'server-only';
import { revalidateTag } from 'next/cache';

/** The cache tags of every public page that shows a unit's status, price or availability. */
export const WEBSITE_TAGS = ['listings', 'projects'] as const;

type Revalidator = (tags: readonly string[]) => void;

const nextRevalidator: Revalidator = (tags) => {
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch (e) {
      // No request store: a script or a test. In the app this would be a real failure, so say so.
      if (!process.env.VITEST)
        console.warn(`[inventory] could not refresh "${tag}":`, e instanceof Error ? e.message : e);
    }
  }
};

let revalidator: Revalidator = nextRevalidator;

/** Refreshes the website's cached pages after a committed change. */
export function refreshWebsite(): void {
  revalidator(WEBSITE_TAGS);
}

/** Tests: record the refreshes instead (pass nothing to restore Next.js's). */
export function setWebsiteRevalidator(fn?: Revalidator): void {
  revalidator = fn ?? nextRevalidator;
}
