// The "stop these updates" link of a project's follower emails (src/server/projects/updates.ts): GET shows a page with
// one button (link scanners that open every link in an email don't unsubscribe anyone), its POST stops the updates.
// The link is signed (project + contact), so nobody can unfollow someone else.
import { db } from '@/server/db/client';
import { unfollow, verifyUnfollow } from '@/server/projects/updates';

export const dynamic = 'force-dynamic';

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function page(title: string, body: string, status = 200): Response {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escape(title)} · Galaxy Star</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0A0F24;color:#EDF0F7;font:16px/1.6 Manrope,Arial,sans-serif}main{max-width:460px;padding:32px 24px}h1{font-size:22px;margin:0 0 12px}button{min-height:44px;padding:10px 20px;border-radius:999px;border:0;background:#D9AE5F;color:#0A0F24;font:700 15px Manrope,Arial,sans-serif;cursor:pointer}a{color:#F3D48C}</style></head><body><main>${body}</main></body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
  );
}

function read(url: URL) {
  return { p: url.searchParams.get('p') ?? '', c: url.searchParams.get('c') ?? '', s: url.searchParams.get('s') ?? '' };
}

const invalidLink = () =>
  page(
    'Link not valid',
    '<h1>This link is not valid</h1><p>Open the link from your latest update email, or reply to it and we will stop the updates.</p>',
    400,
  );

export async function GET(request: Request) {
  const url = new URL(request.url);
  const { p, c, s } = read(url);
  if (!verifyUnfollow(p, c, s)) return invalidLink();
  return page(
    'Stop project updates',
    `<h1>Stop these construction updates?</h1><p>We will no longer email ${escape(c)} about this project.</p><form method="post" action="${escape(url.pathname + url.search)}"><button type="submit">Stop the updates</button></form>`,
  );
}

export async function POST(request: Request) {
  const { p, c, s } = read(new URL(request.url));
  if (!verifyUnfollow(p, c, s)) return invalidLink();
  const name = await unfollow(db, p, c);
  if (!name) return invalidLink();
  return page(
    'Updates stopped',
    `<h1>Updates stopped</h1><p>You will no longer get ${escape(name)} construction updates. You can follow the project again on its page at any time.</p><p><a href="/projects">Galaxy Star projects</a></p>`,
  );
}
