// Home & pages' API (design/CrmWebsite.dc.html). Each handler declares its permission (crmRoute answers 401/403 first;
// Website content & media: Super Admin, Marketing and Content Editor edit); the services (src/server/website/publish.ts)
// write in one transaction with the audit event and refresh the website after the commit. Listed in CRM_ENDPOINTS for
// the role × endpoint test.
import 'server-only';
import { PHOTO_MAX_BYTES } from '@/lib/crm/listings';
import { crmRoute } from '@/server/auth/guards';
import { saveCopy } from '@/server/copy/manage';
import { readBody, TooLarge } from '@/server/leads/http';
import { saveMediaAlt } from '@/server/media/library';
import { readForm } from '@/server/media/upload';
import { saveContact } from '@/server/website/contact';
import { saveLayout } from '@/server/website/layout';
import { runLinksCheck } from '@/server/website/links-check';
import { saveSocial } from '@/server/website/social';
import { saveList } from '@/server/website/lists';
import { savePeople } from '@/server/website/people';
import { publishHome, uploadHomePhoto, type PublishOutcome } from '@/server/website/publish';

function answer(r: PublishOutcome): Response {
  if (r.ok) return Response.json({ ...r, status: undefined }, { status: r.status ?? 200 });
  return Response.json(
    { ok: false, error: r.error, message: r.message, ...(r.errors && { errors: r.errors }) },
    { status: r.status },
  );
}

/** POST /api/crm/website/home {hero, seo, photos, sections}: "Publish N changes". */
export const publishHomeRoute = crmRoute('content.edit', async (request, { db, user }) =>
  answer(await publishHome(db, user, await request.json().catch(() => null))),
);

/** POST /api/crm/website/photos (multipart: `file`, `alt`): a Home photo for the draft (201). */
export const homePhotoRoute = crmRoute('content.edit', async (request, { db, user }) => {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
    return Response.json(
      { ok: false, error: 'unsupported_media_type', message: 'Send the photo as a form upload.' },
      { status: 415 },
    );
  }
  const limit = PHOTO_MAX_BYTES + 64 * 1024;
  let form: Awaited<ReturnType<typeof readForm>>;
  try {
    form = await readForm(await readBody(request, limit), contentType);
  } catch (e) {
    if (e instanceof TooLarge) {
      return Response.json(
        { ok: false, error: 'too_large', message: 'This photo is too large: 40 MB at most.' },
        { status: 413 },
      );
    }
    return Response.json(
      { ok: false, error: 'invalid', message: 'The upload could not be read: try again.' },
      { status: 400 },
    );
  }
  const portrait = form.fields.kind === 'portrait';
  return answer(await uploadHomePhoto(db, user, form.file, form.fields.alt ?? '', new Date(), portrait));
});

/** POST /api/crm/website/contact {phone, whatsapp, address, hours}: "WhatsApp & phone numbers" saved and published. */
export const contactRoute = crmRoute('content.edit', async (request, { db, user }) =>
  answer(await saveContact(db, user, await request.json().catch(() => null))),
);

/** POST /api/crm/website/layout {page, hidden?, added?, removed?}: a page's parts hidden, shown, added or removed. */
export const layoutRoute = crmRoute('content.edit', async (request, { db, user }) =>
  answer(await saveLayout(db, user, await request.json().catch(() => null))),
);

/** POST /api/crm/website/media {id, alt}: a library photo's description (its alt text). */
export const mediaAltRoute = crmRoute('content.edit', async (request, { db, user }) =>
  answer(await saveMediaAlt(db, user, await request.json().catch(() => null))),
);

/** POST /api/crm/website/copy {changes: [{text, en?, am?}]}: "Page text" published (the website's wording). */
export const copyRoute = crmRoute('content.edit', async (request, { db, user }) =>
  answer(await saveCopy(db, user, await request.json().catch(() => null))),
);

/**
 * The app's own address for the links check: LINKS_CHECK_ORIGIN when set (tests), else the port it listens on (Next.js
 * sets PORT in development, the Docker image runs on PORT), else the request's origin. The host is the one the server
 * binds: `pnpm start` binds HOSTNAME=localhost (on Windows that is ::1, which 127.0.0.1 never reaches); Docker binds
 * 0.0.0.0 and `next dev` every address, where 127.0.0.1 works.
 */
const selfOrigin = (request: Request) =>
  process.env.LINKS_CHECK_ORIGIN ||
  (process.env.PORT
    ? `http://${process.env.HOSTNAME === 'localhost' ? 'localhost' : '127.0.0.1'}:${process.env.PORT}`
    : new URL(request.url).origin);

/** POST /api/crm/website/links-check: "Run check now" (crawls the public website, keeps the result). */
export const linksCheckRoute = crmRoute('content.edit', async (request, { db, user }) => {
  const r = await runLinksCheck(db, user, selfOrigin(request));
  if (r.ok) return Response.json(r);
  return Response.json({ ok: false, error: r.error, message: r.message }, { status: r.status });
});

/** POST /api/crm/website/social {facebook, instagram, tiktok, youtube}: "Footer & social links" saved and published. */
export const socialRoute = crmRoute('content.edit', async (request, { db, user }) =>
  answer(await saveSocial(db, user, await request.json().catch(() => null))),
);

/** POST /api/crm/website/people {people}: the people of About › Leadership as edited (Home & pages). */
export const peopleRoute = crmRoute('content.edit', async (request, { db, user }) =>
  answer(await savePeople(db, user, await request.json().catch(() => null))),
);

/** POST /api/crm/website/lists {list, items}: one of the website's card groups as edited (Home & pages). */
export const listsRoute = crmRoute('content.edit', async (request, { db, user }) =>
  answer(await saveList(db, user, await request.json().catch(() => null))),
);

export const WEBSITE_ENDPOINTS = {
  'POST /api/crm/website/home': publishHomeRoute,
  'POST /api/crm/website/photos': homePhotoRoute,
  'POST /api/crm/website/contact': contactRoute,
  'POST /api/crm/website/copy': copyRoute,
  'POST /api/crm/website/layout': layoutRoute,
  'POST /api/crm/website/lists': listsRoute,
  'POST /api/crm/website/media': mediaAltRoute,
  'POST /api/crm/website/people': peopleRoute,
  'POST /api/crm/website/links-check': linksCheckRoute,
  'POST /api/crm/website/social': socialRoute,
};
