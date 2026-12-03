/**
 * `docker build` has no database, so the image is built with PRERENDER=0: public pages are then rendered on their first
 * request and cached until the CRM revalidates them (docs/plan.md §7). Everywhere else they are prerendered at build.
 */
export const prerenderAtBuild = (): boolean => process.env.PRERENDER !== '0';
