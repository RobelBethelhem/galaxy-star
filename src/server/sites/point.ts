// A project's site's point on the map, for the queries that place a project (src/lib/site/geo.ts `placeOf`: its own
// GPS location, else its site's point). Spread into a select that reads from `projects`.
import 'server-only';
import { sql } from 'drizzle-orm';
import { projects } from '@/server/db/schema';

export const SITE_POINT = {
  siteLat: sql<number | null>`(select s.lat from sites s where s.id = ${projects.siteId})`,
  siteLng: sql<number | null>`(select s.lng from sites s where s.id = ${projects.siteId})`,
};
