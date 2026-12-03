// A one-off check against a running production build (`NEXT_DIST_DIR=.next-build PORT=3250 pnpm start`): the public
// pages are cached there (unstable_cache + the full route cache), so this proves a status change reaches them at once
// through revalidateTag. Reserves GS-P-0142's unit through the CRM API, reads the property page and the Projects list,
// releases it, reads them again. Run: `PROD_URL=http://localhost:3250 pnpm exec tsx tests/support/prod-revalidate-check.ts`.
import { and, eq } from 'drizzle-orm';
import { connect, databaseUrl } from '../../scripts/lib/db';
import * as t from '../../src/server/db/schema';
import { makeStaff, sessionCookie } from './crm-auth';

const BASE = process.env.PROD_URL || 'http://localhost:3250';
const conn = connect(databaseUrl('dev'));
try {
  const manager = await makeStaff(conn.db, 'sales_manager', { name: 'Prod Check' });
  const c = await sessionCookie(conn.db, manager.id);
  const cookie = `${c.name}=${c.value}`;
  const [u] = await conn.db
    .select()
    .from(t.units)
    .where(and(eq(t.units.code, 'B-1204'), eq(t.units.projectId, 'bole')));
  const page = async (path: string) => (await fetch(`${BASE}${path}`)).text();
  const status = (html: string) => /class="st st-(av|rs|sd)"[^>]*>(Available|Reserved|Sold)</.exec(html)?.[2];
  const left = (html: string) => /Bole Sky Residences[\s\S]*?(\d+ of 144)/.exec(html)?.[1];
  const show = async (label: string) => {
    const [property, projects] = await Promise.all([
      page('/properties/GS-P-0142'),
      page('/projects?status=ready-to-move'),
    ]);
    console.log(label.padEnd(10), 'property page:', status(property), '· Bole Sky units left:', left(projects));
  };
  await show('before');
  await show('cached');
  const lead = await fetch(`${BASE}/api/leads`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE, 'x-real-ip': '198.51.100.77' },
    body: JSON.stringify({
      form: 'request_info',
      locale: 'en',
      page: '/properties/GS-P-0142',
      fields: { name: 'Prod Check', phone: `0919 ${String(Date.now()).slice(-6)}` },
      context: { listingId: 'GS-P-0142' },
      website: '',
    }),
  });
  const leadId = ((await lead.json()) as { reference: string }).reference;
  const today = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
  const week = new Date(Date.now() + 7 * 86_400_000 + 3 * 3_600_000).toISOString().slice(0, 10);
  const post = (action: string, body: unknown) =>
    fetch(`${BASE}/api/crm/inventory/units/${u!.id}/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(body),
    });
  console.log(
    'reserve',
    (await post('reserve', { lead: leadId, startsOn: today, expiresOn: week, agent: `u:${manager.id}` })).status,
  );
  await show('reserved');
  console.log('release', (await post('release', { reason: 'Production cache check' })).status);
  await show('released');
} finally {
  await conn.close();
}
