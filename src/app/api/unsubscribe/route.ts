// The "stop this brief" link of the monthly brief's emails (src/server/content/brief.ts): GET shows a page with one
// button (link scanners that open every link in an email don't unsubscribe anyone), its POST unsubscribes. The link is
// signed (the contact), so nobody can unsubscribe someone else.
import { unsubscribe, verifyUnsubscribe } from '@/server/content/brief';
import { db } from '@/server/db/client';

export const dynamic = 'force-dynamic';

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function page(title: string, body: string, status = 200): Response {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escape(title)} · Galaxy Star</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0A0F24;color:#EDF0F7;font:16px/1.6 Manrope,Arial,sans-serif}main{max-width:460px;padding:32px 24px}h1{font-size:22px;margin:0 0 12px}button{min-height:44px;padding:10px 20px;border-radius:999px;border:0;background:#D9AE5F;color:#0A0F24;font:700 15px Manrope,Arial,sans-serif;cursor:pointer}a{color:#F3D48C}</style></head><body><main>${body}</main></body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
  );
}

const read = (url: URL) => ({ c: url.searchParams.get('c') ?? '', s: url.searchParams.get('s') ?? '' });

const invalidLink = () =>
  page(
    'Link not valid',
    '<h1>This link is not valid</h1><p>Open the link from your latest brief, or reply to it and we will stop the brief.</p>',
    400,
  );

export async function GET(request: Request) {
  const url = new URL(request.url);
  const { c, s } = read(url);
  if (!verifyUnsubscribe(c, s)) return invalidLink();
  return page(
    'Stop the monthly brief',
    `<h1>Stop the monthly brief?</h1><p>We will no longer email ${escape(c)} the Galaxy Star brief.</p><form method="post" action="${escape(url.pathname + url.search)}"><button type="submit">Unsubscribe</button></form>`,
  );
}

export async function POST(request: Request) {
  const { c, s } = read(new URL(request.url));
  if (!verifyUnsubscribe(c, s)) return invalidLink();
  if (!(await unsubscribe(db, c))) return invalidLink();
  return page(
    'Unsubscribed',
    '<h1>Unsubscribed</h1><p>You will no longer get the monthly brief. You can subscribe again on the Insights page at any time.</p><p><a href="/insights">Galaxy Star insights</a></p>',
  );
}
