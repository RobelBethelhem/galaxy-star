// Website listings against the test database (plan Phase 3 "CrmListings"; Req §4.2, §6): the screen's data per role;
// "Publish changes" (the listing's fields, its unit's price and size, never its status), the publish and feature
// switches (the same flag as Units & reservations' "On website", audited on the unit); SEO and the readable address;
// photos (upload checks by content, re-encoding without metadata, order and cover, alt text, removal); floor plans
// (room labels and plan files, copied before a shared plan changes); "+ New listing"; the audit wording; scope per role
// (a Content Editor edits and publishes, never changes a unit's status); and the cleanup of uploads nobody kept.
// Rebuilds DATABASE_URL_TEST before it starts.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../../scripts/lib/db';
import { seed } from '../../scripts/seed';
import { DEFAULT_LISTINGS_QUERY, type ListingsQuery } from '../../src/lib/crm/listings';
import { listingIdFromSlug, listingSlug } from '../../src/lib/site/listing-seo';
import type { CrmUser } from '../../src/server/auth/guards';
import type { Role } from '../../src/server/auth/permissions';
import * as t from '../../src/server/db/schema';
import { reserveUnit, releaseReservation, setOnWebsite } from '../../src/server/inventory/transitions';
import { setWebsiteRevalidator } from '../../src/server/inventory/website';
import { intake } from '../../src/server/leads/intake';
import { addPlan, removePlan, savePlanRooms, setPlanFile } from '../../src/server/listings/floor-plans';
import {
  createListing,
  createStandaloneHome,
  deleteListing,
  draftTitle,
  saveListing,
  setListingFeatured,
  setListingPublished,
  uploadListingPhoto,
  type ListingOutcome,
} from '../../src/server/listings/manage';
import { loadListings } from '../../src/server/listings/screen';
import { removeUnusedUploads } from '../../src/server/media/cleanup';
import { checkPlan, drawingFormat, photoFormat, svgSize, type UploadedFile } from '../../src/server/media/upload';
import { auditPage } from '../../src/server/reports/audit-log';
import { DEFAULT_REPORTS_QUERY } from '../../src/lib/crm/reports';
import { makeStaff } from '../support/crm-auth';

const NOW = new Date();
let conn: Connection;
let mediaRoot: string;
let outbox: string;
/** The website refreshes each change asked for (tags), in order. */
const refreshed: string[][] = [];
const mediaBefore = process.env.MEDIA_ROOT;

beforeAll(async () => {
  mediaRoot = mkdtempSync(join(tmpdir(), 'gs-media-listings-'));
  outbox = mkdtempSync(join(tmpdir(), 'gs-mail-listings-'));
  process.env.MEDIA_ROOT = mediaRoot;
  process.env.MAIL_OUTBOX = outbox;
  setWebsiteRevalidator((tags) => refreshed.push([...tags]));
  conn = connect(databaseUrl('test'));
  await dropEverything(conn);
  await runMigrations(conn);
  await seed(conn);
});
afterAll(async () => {
  setWebsiteRevalidator();
  if (mediaBefore === undefined) delete process.env.MEDIA_ROOT;
  else process.env.MEDIA_ROOT = mediaBefore;
  await conn?.close();
  rmSync(mediaRoot, { recursive: true, force: true });
  rmSync(outbox, { recursive: true, force: true });
});
afterEach(() => {
  refreshed.length = 0;
});

const asUser = (u: { id: string; name: string; email: string; role: Role }, readOnly = false): CrmUser => ({
  id: u.id,
  role: u.role,
  readOnly,
  actor: { id: u.id, name: u.name, email: u.email, role: u.role },
  viewAs: null,
  sessionId: 'test',
  twoFactorEnabled: true,
  ip: '127.0.0.1',
});
async function crmUser(role: Role, name?: string): Promise<CrmUser> {
  const u = await makeStaff(conn.db, role, { enrol: false, ...(name && { name }) });
  return asUser({ id: u.id, name: u.name, email: u.email, role });
}
const ok = (r: ListingOutcome | { ok: boolean }) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
  return r as Extract<ListingOutcome, { ok: true }>;
};
const refused = (r: { ok: boolean }, status: number, error?: string) => {
  expect(r, JSON.stringify(r)).toMatchObject({ ok: false, status, ...(error && { error }) });
  return r as Extract<ListingOutcome, { ok: false }>;
};

const listing = async (id: string) => (await conn.db.select().from(t.listings).where(eq(t.listings.id, id)))[0]!;
const unitOf = async (listingId: string) => {
  const l = await listing(listingId);
  return (await conn.db.select().from(t.units).where(eq(t.units.id, l.unitId)))[0]!;
};
const imagesOf = (id: string) =>
  conn.db.select().from(t.listingImages).where(eq(t.listingImages.listingId, id)).orderBy(t.listingImages.sort);
const auditOf = (entity: string, entityId: string, action?: string) =>
  conn.db
    .select()
    .from(t.auditEvents)
    .where(
      and(
        eq(t.auditEvents.entity, entity),
        eq(t.auditEvents.entityId, entityId),
        action ? eq(t.auditEvents.action, action) : undefined,
      ),
    )
    .orderBy(desc(t.auditEvents.id));
const screen = (user: CrmUser, q: Partial<ListingsQuery> = {}) =>
  loadListings(conn.db, user, { ...DEFAULT_LISTINGS_QUERY, ...q }, NOW);

/** A JPEG `width` px wide, with EXIF (camera and GPS) that must not survive the upload. */
async function jpeg(width = 1800, height = 1200): Promise<UploadedFile> {
  const bytes = await sharp({ create: { width, height, channels: 3, background: { r: 120, g: 90, b: 60 } } })
    .jpeg({ quality: 80 })
    .withExif({ IFD0: { Make: 'TestCam', Copyright: 'Owner' }, IFD3: { GPSLatitudeRef: 'N' } })
    .toBuffer();
  return { name: 'living-room.jpg', type: 'image/jpeg', bytes: new Uint8Array(bytes) };
}
const png = async (): Promise<UploadedFile> => ({
  name: 'renamed.jpg',
  type: 'image/jpeg',
  bytes: new Uint8Array(
    await sharp({ create: { width: 1800, height: 1200, channels: 3, background: '#808080' } })
      .png()
      .toBuffer(),
  ),
});

let admin: CrmUser;
let manager: CrmUser;
let agent: CrmUser;
let marketing: CrmUser;
let viewer: CrmUser;
let editor: CrmUser;
beforeAll(async () => {
  admin = await crmUser('super_admin');
  manager = await crmUser('sales_manager', 'Listing Manager');
  agent = await crmUser('sales_agent', 'Listing Agent');
  marketing = await crmUser('marketing');
  viewer = await crmUser('viewer');
  editor = await crmUser('content_editor', 'Hana Content');
});

describe('the screen', () => {
  it('lists every listing in ID order with its figures, the type tabs and GS-P-0142 in the editor', async () => {
    const d = await screen(manager);
    expect(d.rows.map((r) => r.id).slice(0, 4)).toEqual(['GS-P-0142', 'GS-P-0143', 'GS-P-0150', 'GS-P-0151']);
    expect(d.rows).toHaveLength(18);
    expect(d.tabs.map((x) => x.label)).toEqual([
      'All',
      'Apartments',
      'Villas',
      'Townhouses',
      'Penthouses',
      'Studios',
      'Offices',
      'Retail',
    ]);
    expect(d.tabs[0]!.n).toBe(18);
    expect(d.selected).toBe('GS-P-0142');
    const e = d.details['GS-P-0142']!;
    expect(e).toMatchObject({
      title: '3 bed apartment',
      proj: 'Bole Sky Residences',
      area: 'Bole',
      price: 21.4,
      status: 'available',
      beds: 3,
      baths: 2,
      m2: 168,
      compl: 'Ready to move',
      published: true,
      unitCode: 'B-1204',
      publicHref: '/properties/GS-P-0142',
      slug: '3-bed-apartment-bole-sky-residences-0142',
    });
    expect(e.unitHref).toBe('/admin/inventory?unit=B-1204');
    expect(e.photos).toHaveLength(5);
    expect(e.photos[0]!.alt).toBe('Tower exterior');
    // The plans the website shows for Bole Sky's homes: one per unit type.
    const plans = d.plans[e.planGroup]!;
    expect(plans.tabs.map((x) => x.label)).toEqual(expect.arrayContaining(['2 bed', '3 bed']));
    // The seed's sample figures (the design's) and the seeded enquiry about GS-P-0142.
    const r = d.rows.find((x) => x.id === 'GS-P-0142')!;
    expect(r).toMatchObject({ views: 1240, saves: 86, cmps: 31, priceTxt: '21.4M' });
    expect(r.enq).toBeGreaterThanOrEqual(0);
    expect(d.kpis.pub).toBeGreaterThanOrEqual(17);
    expect(d.kpis.saves).toBeGreaterThan(0);
    expect(d.perms).toEqual({ edit: true, create: true, remove: false });
  });

  it('filters by type and search, and keeps the listing the URL names in the editor', async () => {
    const villas = await screen(manager, { type: 'villa', listing: 'GS-P-0142' });
    expect(villas.rows.length).toBeGreaterThan(0);
    expect(villas.rows.every((r) => villas.details[r.id]!.category === 'villa')).toBe(true);
    expect(villas.selected).toBe('GS-P-0142');
    expect(villas.details['GS-P-0142']).toBeDefined();
    const search = await screen(manager, { q: 'Kazanchis' });
    expect(search.rows.map((r) => r.id).sort()).toEqual(['GS-P-0501', 'GS-P-0502']);
    const byCode = await screen(manager, { q: 'B-1204' });
    expect(byCode.rows.map((r) => r.id)).toEqual(['GS-P-0142']);
  });

  it('counts enquiries in the user’s lead scope: all for managers, own for agents, none (—) for Content Editors', async () => {
    const res = await intake(
      conn.db,
      { form: 'brief', locale: 'en', page: '/properties', fields: { name: 'Scope Buyer', phone: '0917 123 456' } },
      { ip: '10.70.0.1', userAgent: 'Mozilla/5.0 Chrome/141', siteHosts: [] },
    );
    const leadId = (res.body as { reference: string }).reference;
    await conn.db
      .update(t.leads)
      .set({ listingId: 'GS-P-0143', assignedUserId: agent.id })
      .where(eq(t.leads.id, leadId));
    const m = (await screen(manager, { listing: 'GS-P-0143' })).details['GS-P-0143']!.stats;
    const a = (await screen(agent, { listing: 'GS-P-0143' })).details['GS-P-0143']!.stats;
    const c = await screen(editor, { listing: 'GS-P-0143' });
    expect(m.enq).toBeGreaterThanOrEqual(1);
    expect(a.enq).toBe(1);
    expect(a.sources).toEqual([{ label: expect.any(String), n: 1 }]);
    expect(c.details['GS-P-0143']!.stats).toMatchObject({ enq: null, sources: null });
    expect(c.kpis.enq).toBeNull();
    expect(c.perms).toEqual({ edit: true, create: true, remove: false });
    expect((await screen(viewer)).perms).toEqual({ edit: false, create: false, remove: false });
  });
});

describe('Publish changes', () => {
  it('saves the listing’s fields, audits them, refreshes the website and moves the readable address', async () => {
    const before = await listing('GS-P-0143');
    const r = ok(
      await saveListing(conn.db, editor, 'GS-P-0143', {
        title: '2 bed apartment with balcony',
        type: 'Duplex',
        desc: 'Bright 2 bed on floor 8 with an open kitchen, a balcony and city views.',
        amen: ['Gym', 'Parking', 'Pool'],
        showOnMap: false,
        allowCompare: false,
        seoTitle: 'Bright 2 bed in Bole Sky',
        seoDescription: 'Floor 8, open kitchen, balcony.',
      }),
    );
    expect(r.message).toBe('GS-P-0143 published · Properties page updated · logged in audit trail');
    const after = await listing('GS-P-0143');
    expect(after).toMatchObject({
      title: { en: '2 bed apartment with balcony' },
      typeLabel: 'Duplex',
      amenities: ['Parking', 'Pool', 'Gym'],
      showOnMap: false,
      allowCompare: false,
      seoTitle: { en: 'Bright 2 bed in Bole Sky' },
      seoDescription: { en: 'Floor 8, open kitchen, balcony.' },
      lastEditedBy: editor.id,
      seoSlug: '2-bed-apartment-with-balcony-bole-sky-residences-0143',
    });
    // Its version moves on (the screen's local answers hold until the server's copy has a new one).
    expect(after.updatedAt.getTime()).not.toBe(before.updatedAt.getTime());
    expect(refreshed).toEqual([['listings', 'projects']]);
    const [event] = await auditOf('listing', 'GS-P-0143', 'listing.updated');
    expect(event).toMatchObject({ userId: editor.id });
    expect((event!.after as { fields: string[] }).fields).toEqual([
      'title',
      'type',
      'description',
      'amenities',
      'shown on the map',
      'compare',
      'SEO title',
      'SEO description',
    ]);
    // Back to the category's own name: stored as NULL.
    ok(await saveListing(conn.db, editor, 'GS-P-0143', { type: 'Apartment' }));
    expect((await listing('GS-P-0143')).typeLabel).toBeNull();
  });

  it('writes the price and size on the unit (audited there) and never its status', async () => {
    const unit = await unitOf('GS-P-0142');
    ok(await saveListing(conn.db, editor, 'GS-P-0142', { price: 22.05, m2: 170 }));
    const after = await unitOf('GS-P-0142');
    expect(after).toMatchObject({ priceEtb: 22_050_000, sizeM2: 170, status: unit.status });
    const [price] = await auditOf('unit', unit.id, 'unit.price_changed');
    expect(price).toMatchObject({
      before: { priceEtb: unit.priceEtb },
      after: { priceEtb: 22_050_000, code: 'B-1204', listingId: 'GS-P-0142' },
    });
    expect(await auditOf('unit', unit.id, 'unit.size_changed')).toHaveLength(1);
    // A status in the changes is refused (the editor's Status is read-only: Units & reservations).
    refused(await saveListing(conn.db, editor, 'GS-P-0142', { status: 'sold' }), 400);
    expect((await unitOf('GS-P-0142')).status).toBe('available');
    ok(await saveListing(conn.db, editor, 'GS-P-0142', { price: 21.4, m2: 168 }));
  });

  it('answers "Nothing to publish" when nothing changed, and refuses bad values field by field', async () => {
    const l = await listing('GS-P-0142');
    expect(ok(await saveListing(conn.db, editor, 'GS-P-0142', { title: l.title.en })).message).toBe(
      'Nothing to publish',
    );
    expect(refreshed).toEqual([]);
    expect(refused(await saveListing(conn.db, editor, 'GS-P-0142', { title: '' }), 400).errors).toHaveProperty('title');
    expect(refused(await saveListing(conn.db, editor, 'GS-P-0142', { price: -1 }), 400).errors).toHaveProperty('price');
    expect(refused(await saveListing(conn.db, editor, 'GS-P-0142', { m2: 0 }), 400).errors).toHaveProperty('m2');
    refused(await saveListing(conn.db, editor, 'GS-P-9999', { title: 'Nope' }), 404, 'not_found');
  });

  it('links the home’s place on the map to its project’s location (Projects › Overview)', async () => {
    const d = await screen(editor, { listing: 'GS-P-0142' });
    expect(d.details['GS-P-0142']).toMatchObject({
      projectHref: '/admin/projects?project=bole-sky-residences&tab=overview',
      projectGps: false,
    });
    // A home's own position is not an editor field any more.
    refused(await saveListing(conn.db, editor, 'GS-P-0142', { pin: { x: 50, y: 50 } }), 400);
  });

  it('sets the completion: the project’s own (NULL), a later off-plan quarter, never "Ready to move" before the project', async () => {
    // Sarbet Heights is off-plan (Q3 2027).
    expect((await screen(manager, { listing: 'GS-P-0207' })).details['GS-P-0207']!.compl).toBe('Off-plan · Q3 2027');
    ok(await saveListing(conn.db, editor, 'GS-P-0207', { compl: 'Off-plan · Q1 2028' }));
    expect((await listing('GS-P-0207')).handoverLabel).toBe('Q1 2028');
    const r = refused(await saveListing(conn.db, editor, 'GS-P-0207', { compl: 'Ready to move' }), 400);
    expect(r.errors).toHaveProperty('compl');
    ok(await saveListing(conn.db, editor, 'GS-P-0207', { compl: 'Off-plan · Q3 2027' }));
    expect((await listing('GS-P-0207')).handoverLabel).toBeNull();
  });
});

describe('SEO and the readable address', () => {
  it('holds the SEO title to 70 and the description to 160 characters; the link preview photo is one of the photos', async () => {
    const t70 = refused(await saveListing(conn.db, editor, 'GS-P-0142', { seoTitle: 'x'.repeat(71) }), 400);
    expect(t70.errors?.seoTitle).toMatch(/70 characters/);
    const d160 = refused(await saveListing(conn.db, editor, 'GS-P-0142', { seoDescription: 'y'.repeat(161) }), 400);
    expect(d160.errors?.seoDescription).toMatch(/160 characters/);
    const [other] = await imagesOf('GS-P-0150');
    const own = await imagesOf('GS-P-0142');
    const notOwn = (await conn.db.select({ id: t.media.id }).from(t.media).where(eq(t.media.folder, 'sample'))).find(
      (m) => !own.some((i) => i.mediaId === m.id),
    )!;
    expect(other).toBeDefined();
    refused(await saveListing(conn.db, editor, 'GS-P-0142', { og: notOwn.id }), 400);
    ok(await saveListing(conn.db, editor, 'GS-P-0142', { og: own[2]!.mediaId }));
    expect((await listing('GS-P-0142')).ogMediaId).toBe(own[2]!.mediaId);
    ok(await saveListing(conn.db, editor, 'GS-P-0142', { og: '' }));
    expect((await listing('GS-P-0142')).ogMediaId).toBeNull();
  });

  it('keeps every slug unique by the ID’s digits, and a slug leads back to its listing', () => {
    expect(listingSlug('3 bed apartment', 'Bole Sky Residences', 'GS-P-0142')).toBe(
      '3-bed-apartment-bole-sky-residences-0142',
    );
    expect(listingSlug('3 bed apartment', 'Bole Sky Residences', 'GS-P-0143')).not.toBe(
      listingSlug('3 bed apartment', 'Bole Sky Residences', 'GS-P-0142'),
    );
    expect(listingIdFromSlug('3-bed-apartment-bole-sky-residences-0142')).toBe('GS-P-0142');
    expect(listingIdFromSlug('an-old-title-0142')).toBe('GS-P-0142');
    expect(listingIdFromSlug('no-digits')).toBeNull();
  });
});

describe('the publish and feature switches', () => {
  it('publishes and hides through the "On website" flag, audited on the unit; Units & reservations reads the same flag', async () => {
    const unit = await unitOf('GS-P-0208');
    expect(ok(await setListingPublished(conn.db, editor, 'GS-P-0208', { published: false })).message).toBe(
      'GS-P-0208 hidden from the website',
    );
    expect((await listing('GS-P-0208')).published).toBe(false);
    expect(refreshed).toEqual([['listings', 'projects']]);
    const [event] = await auditOf('unit', unit.id, 'unit.visibility_changed');
    expect(event).toMatchObject({ userId: editor.id, after: { live: false, code: unit.code, listingId: 'GS-P-0208' } });
    // The inventory switch and the listing's are one flag.
    ok(await setOnWebsite(conn.db, manager, unit.id, { live: true }));
    expect((await listing('GS-P-0208')).published).toBe(true);
    // "Publish changes" with the editor's switch: the same event.
    ok(await saveListing(conn.db, editor, 'GS-P-0208', { published: false }));
    expect((await listing('GS-P-0208')).published).toBe(false);
    expect(await auditOf('unit', unit.id, 'unit.visibility_changed')).toHaveLength(3);
    ok(await setListingPublished(conn.db, editor, 'GS-P-0208', { published: true }));
  });

  it('features on Home at the end of the carousel, audited on the listing', async () => {
    const r = ok(await setListingFeatured(conn.db, editor, 'GS-P-0402', { featured: true }));
    expect(r.message).toBe('GS-P-0402 featured on Home');
    const l = await listing('GS-P-0402');
    const others = await conn.db
      .select({ sort: t.listings.homeSort })
      .from(t.listings)
      .where(and(eq(t.listings.featuredOnHome, true)));
    expect(l.featuredOnHome).toBe(true);
    expect(Math.max(...others.map((o) => o.sort))).toBe(l.homeSort);
    const [event] = await auditOf('listing', 'GS-P-0402', 'listing.featured_changed');
    expect(event).toMatchObject({ after: { featured: true } });
    expect(ok(await setListingFeatured(conn.db, editor, 'GS-P-0402', { featured: false })).message).toBe(
      'GS-P-0402 removed from Home',
    );
  });

  it('refuses to publish a listing without photos', async () => {
    const created = ok(await createListing(conn.db, editor, { unit: await freeUnit('sarbet') }));
    const id = created.id!;
    refused(await setListingPublished(conn.db, editor, id, { published: true }), 409, 'not_ready');
    refused(await saveListing(conn.db, editor, id, { published: true }), 409, 'not_ready');
    expect((await listing(id)).published).toBe(false);
  });
});

/** An available unit of the project without a listing. */
async function freeUnit(projectId: string): Promise<string> {
  const rows = await conn.db
    .select({ id: t.units.id })
    .from(t.units)
    .leftJoin(t.listings, eq(t.listings.unitId, t.units.id))
    .where(and(eq(t.units.projectId, projectId), eq(t.units.status, 'available')));
  const listed = new Set((await conn.db.select({ u: t.listings.unitId }).from(t.listings)).map((l) => l.u));
  return rows.find((r) => !listed.has(r.id))!.id;
}

describe('photos', () => {
  it('checks the content, not the name: a renamed PNG, a PDF called .jpg, a small or oversized photo are refused', async () => {
    refused(await uploadListingPhoto(conn.db, editor, 'GS-P-0142', await png()), 400, 'wrong_type');
    const pdf = { name: 'photo.jpg', type: 'image/jpeg', bytes: new TextEncoder().encode('%PDF-1.7\n%…') };
    refused(await uploadListingPhoto(conn.db, editor, 'GS-P-0142', pdf), 400, 'wrong_type');
    const small = refused(
      await uploadListingPhoto(conn.db, editor, 'GS-P-0142', await jpeg(1200, 800)),
      400,
      'too_small',
    );
    expect(small.message).toBe('This photo is 1200 px wide: upload one at least 1600 px wide.');
    const huge = { name: 'big.jpg', type: 'image/jpeg', bytes: new Uint8Array(41 * 1024 * 1024).fill(0xff) };
    refused(await uploadListingPhoto(conn.db, editor, 'GS-P-0142', huge), 400, 'too_large');
    // A file that starts like a JPEG but isn't one.
    const broken = { name: 'x.jpg', type: 'image/jpeg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0x00, 1, 2, 3]) };
    refused(await uploadListingPhoto(conn.db, editor, 'GS-P-0142', broken), 400);
    expect(photoFormat(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe('webp');
    refused(await uploadListingPhoto(conn.db, viewer, 'GS-P-0142', await jpeg()), 403, 'forbidden');
  });

  it('re-encodes an upload as WebP without its metadata, then "Publish changes" puts it in the gallery with its alt text', async () => {
    const up = ok(await uploadListingPhoto(conn.db, editor, 'GS-P-0143', await jpeg(3200, 2000)));
    expect(up.status).toBe(201);
    const photo = up.photo!;
    expect(photo).toMatchObject({ width: 2560, height: 1600, alt: '', fresh: true });
    const [m] = await conn.db.select().from(t.media).where(eq(t.media.id, photo.id));
    expect(m).toMatchObject({ mime: 'image/webp', folder: 'listings', listingId: 'GS-P-0143', uploadedBy: editor.id });
    const file = join(mediaRoot, ...m!.pathname.split('/'));
    const meta = await sharp(readFileSync(file)).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 2560 });
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(await auditOf('media', photo.id, 'media.uploaded')).toHaveLength(1);
    // Not on the website until it is published.
    expect((await imagesOf('GS-P-0143')).some((i) => i.mediaId === photo.id)).toBe(false);

    const current = await imagesOf('GS-P-0143');
    const gallery = [photo.id, ...current.map((i) => i.mediaId)];
    // Alt text is required.
    const noAlt = refused(
      await saveListing(conn.db, editor, 'GS-P-0143', {
        photos: gallery.map((id) => ({ id, alt: id === photo.id ? '' : 'x' })),
      }),
      400,
    );
    expect(noAlt.errors).toHaveProperty(`photo:${photo.id}`);
    const alts = new Map(current.map((i) => [i.mediaId, 'Kept']));
    ok(
      await saveListing(conn.db, editor, 'GS-P-0143', {
        photos: gallery.map((id) => ({ id, alt: id === photo.id ? 'Living room with a city view' : alts.get(id)! })),
      }),
    );
    const after = await imagesOf('GS-P-0143');
    expect(after.map((i) => i.mediaId)).toEqual(gallery);
    expect((await listing('GS-P-0143')).coverMediaId).toBe(photo.id);
    const [m2] = await conn.db.select().from(t.media).where(eq(t.media.id, photo.id));
    expect(m2!.alt).toEqual({ en: 'Living room with a city view' });
    const [event] = await auditOf('listing', 'GS-P-0143', 'listing.photos_changed');
    expect(event!.after).toMatchObject({ added: 1, removed: 0, cover: true });

    // Reorder (the old cover back first) and remove the upload.
    ok(
      await saveListing(conn.db, editor, 'GS-P-0143', {
        photos: current.map((i) => ({ id: i.mediaId, alt: 'Kept' })),
      }),
    );
    expect((await imagesOf('GS-P-0143')).map((i) => i.mediaId)).toEqual(current.map((i) => i.mediaId));
    expect((await listing('GS-P-0143')).coverMediaId).toBe(current[0]!.mediaId);
    const [removed] = await auditOf('listing', 'GS-P-0143', 'listing.photos_changed');
    expect(removed!.after).toMatchObject({ removed: 1, cover: true });
  });

  it('refuses another listing’s upload, and keeps one photo on a published listing', async () => {
    const up = ok(await uploadListingPhoto(conn.db, editor, 'GS-P-0150', await jpeg()));
    const current = await imagesOf('GS-P-0142');
    refused(
      await saveListing(conn.db, editor, 'GS-P-0142', {
        photos: [...current.map((i) => ({ id: i.mediaId, alt: 'x' })), { id: up.photo!.id, alt: 'Not mine' }],
      }),
      400,
    );
    const empty = refused(await saveListing(conn.db, editor, 'GS-P-0142', { photos: [] }), 400);
    expect(empty.errors).toHaveProperty('photos');
    // Refused means nothing was written: its photos are all still there, in their order.
    expect(await imagesOf('GS-P-0142')).toEqual(current);
  });

  it('deletes uploads nobody kept after a day, with their files', async () => {
    const up = ok(await uploadListingPhoto(conn.db, editor, 'GS-P-0301', await jpeg()));
    const [m] = await conn.db.select().from(t.media).where(eq(t.media.id, up.photo!.id));
    const file = join(mediaRoot, ...m!.pathname.split('/'));
    expect(existsSync(file)).toBe(true);
    expect(await removeUnusedUploads(conn.db, NOW)).toBe(0);
    const removed = await removeUnusedUploads(conn.db, new Date(NOW.getTime() + 2 * 86_400_000));
    expect(removed).toBeGreaterThanOrEqual(1);
    expect(await conn.db.select().from(t.media).where(eq(t.media.id, up.photo!.id))).toHaveLength(0);
    expect(existsSync(file)).toBe(false);
    // Photos in a gallery stay.
    const kept = await imagesOf('GS-P-0143');
    expect(
      await conn.db
        .select()
        .from(t.media)
        .where(
          inArray(
            t.media.id,
            kept.map((i) => i.mediaId),
          ),
        ),
    ).toHaveLength(kept.length);
  });
});

describe('floor plans', () => {
  it('saves room labels on a copy when the plan is shared, so other projects keep theirs', async () => {
    const d = await screen(manager, { listing: 'GS-P-0142' });
    const tab = d.plans[d.details['GS-P-0142']!.planGroup]!.tabs.find((x) => x.label === '2 bed')!;
    expect(tab.planId).toBe('b2');
    const rooms = tab.rooms.map((r, i) => ({ name: i === 0 ? 'Living, dining & kitchen' : r.name, areaM2: r.areaM2 }));
    const r = ok(await savePlanRooms(conn.db, editor, 'GS-P-0142', { plan: tab.key, rooms }));
    const plan = (r as unknown as { plan: { planId: string; rooms: { name: string }[] } }).plan;
    expect(plan.planId).toMatch(/^fp-[0-9a-f]{10}$/);
    expect(plan.rooms[0]!.name).toBe('Living, dining & kitchen');
    const [b2] = await conn.db.select().from(t.floorPlans).where(eq(t.floorPlans.id, 'b2'));
    expect(b2!.rooms[0]!.name).not.toBe('Living, dining & kitchen');
    expect(refreshed).toEqual([['listings', 'projects']]);
    const [event] = await auditOf('floor_plan', plan.planId, 'floor_plan.changed');
    expect(event!.after).toMatchObject({ change: 'rooms', copied: true, listingId: 'GS-P-0142' });
    // Its own now: the next change edits it in place.
    const again = ok(
      await savePlanRooms(conn.db, editor, 'GS-P-0142', {
        plan: tab.key,
        rooms: rooms.map((x) => ({ ...x, areaM2: x.areaM2 + 1 })),
      }),
    );
    expect((again as unknown as { plan: { planId: string } }).plan.planId).toBe(plan.planId);
    refused(
      await savePlanRooms(conn.db, editor, 'GS-P-0142', { plan: tab.key, rooms: [{ name: '', areaM2: 3 }] }),
      400,
    );
    refused(await savePlanRooms(conn.db, editor, 'GS-P-0142', { plan: '999999:0', rooms }), 404);
    refused(await savePlanRooms(conn.db, marketing, 'GS-P-0142', { plan: tab.key, rooms }), 403);
  });

  it('attaches, replaces and removes the plan file (PDF or a clean SVG), deleting the file nobody uses', async () => {
    const d = await screen(manager, { listing: 'GS-P-0207' });
    const tab = d.plans[d.details['GS-P-0207']!.planGroup]!.tabs[0]!;
    const pdf: UploadedFile = {
      name: 'plan.pdf',
      type: 'application/pdf',
      bytes: new TextEncoder().encode('%PDF-1.7\n1 0 obj\n'),
    };
    const r1 = ok(await setPlanFile(conn.db, editor, 'GS-P-0207', { plan: tab.key, file: pdf }));
    expect(r1.message).toBe('Plan attached (PDF) · logged in audit trail');
    const p1 = (r1 as unknown as { plan: { planId: string; file: { url: string; kind: string } } }).plan;
    expect(p1.file).toMatchObject({ kind: 'pdf' });
    const firstFile = join(mediaRoot, ...p1.file.url.replace('/media/', '').split('/'));
    expect(existsSync(firstFile)).toBe(true);

    const evil: UploadedFile = {
      name: 'plan.svg',
      type: 'image/svg+xml',
      bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    };
    refused(await setPlanFile(conn.db, editor, 'GS-P-0207', { plan: tab.key, file: evil }), 400, 'wrong_type');
    expect(checkPlan({ ...evil, bytes: new TextEncoder().encode('<svg onload="x()"></svg>') }).ok).toBe(false);
    const svg: UploadedFile = {
      name: 'plan.svg',
      type: 'image/svg+xml',
      bytes: new TextEncoder().encode(
        '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>\n',
      ),
    };
    const r2 = ok(await setPlanFile(conn.db, editor, 'GS-P-0207', { plan: tab.key, file: svg }));
    expect(r2.message).toBe('Plan replaced (SVG) · logged in audit trail');
    expect(existsSync(firstFile)).toBe(false);
    const r3 = ok(await setPlanFile(conn.db, editor, 'GS-P-0207', { plan: tab.key, file: null, remove: true }));
    expect((r3 as unknown as { plan: { file: unknown } }).plan.file).toBeNull();
    const events = await conn.db
      .select({ after: t.auditEvents.after })
      .from(t.auditEvents)
      .where(eq(t.auditEvents.action, 'floor_plan.changed'))
      .orderBy(desc(t.auditEvents.id))
      .limit(3);
    expect(events.map((e) => (e.after as { change: string }).change)).toEqual([
      'file_removed',
      'file_replaced',
      'file_attached',
    ]);
  });

  it('adds the first plan of a unit type that has none, from a layout; the layout itself stays as it was', async () => {
    // A home made in the CRM (here a stand-alone villa): its unit type has no floor plan.
    const made = ok(
      await createStandaloneHome(conn.db, editor, {
        name: 'Plan villa in Bole',
        category: 'villa',
        site: 'bole',
        bedrooms: 4,
        bathrooms: 3,
        m2: 320,
        price: 45,
        ready: true,
      }),
    );
    const id = made.id!;
    const before = await screen(manager, { listing: id });
    expect(before.details[id]!.hasPlan).toBe(false);
    expect(before.plans[before.details[id]!.planGroup]!.tabs).toEqual([]);
    // The layouts: the indicative plans, never a unit type's own copy; only for a role that can edit.
    expect(before.layouts.map((l) => l.id)).toEqual(expect.arrayContaining(['b1', 'b2', 'studio', 'vg']));
    expect(before.layouts.find((l) => l.id === 'b2')).toEqual({ id: 'b2', name: '2 bed', rooms: 9 });
    expect(before.layouts.every((l) => !l.id.startsWith('fp-'))).toBe(true);
    expect((await screen(viewer, { listing: id })).layouts).toEqual([]);

    refused(await addPlan(conn.db, viewer, id, { layout: 'vg' }), 403);
    refused(await addPlan(conn.db, agent, id, { layout: 'vg' }), 403);
    refused(await addPlan(conn.db, editor, id, {}), 400);
    refused(await addPlan(conn.db, editor, id, { layout: 'no-such' }), 400);
    refused(await addPlan(conn.db, editor, 'GS-P-9999', { layout: 'vg' }), 404);
    expect((await screen(manager, { listing: id })).details[id]!.hasPlan).toBe(false);

    const [vg] = await conn.db.select().from(t.floorPlans).where(eq(t.floorPlans.id, 'vg'));
    refreshed.length = 0;
    const r = ok(await addPlan(conn.db, editor, id, { layout: 'vg' }));
    expect(r.status).toBe(201);
    expect(r.message).toBe(
      'Floor plan added from the “Villa · ground floor” layout · now check its room labels · logged in audit trail',
    );
    expect(refreshed).toEqual([['listings', 'projects']]);
    const after = await screen(manager, { listing: id });
    expect(after.details[id]!.hasPlan).toBe(true);
    const tabs = after.plans[after.details[id]!.planGroup]!.tabs;
    expect(tabs).toHaveLength(1);
    const tab = tabs[0]!;
    expect(tab.planId).toMatch(/^fp-[0-9a-f]{10}$/);
    expect(tab.rooms).toEqual(vg!.rooms);
    expect(tab.file).toBeNull();
    const [event] = await auditOf('floor_plan', tab.planId, 'floor_plan.changed');
    expect(event!.after).toMatchObject({ change: 'added', layout: 'vg', listingId: id });
    const page = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res', q: 'Plan villa in Bole' }, NOW);
    expect(page.rows.map((x) => x.det)).toContain(
      `Floor plan added from the “Villa · ground floor” layout · Plan villa in Bole ${tab.label}`,
    );

    // Its own from the start: the room labels change it in place, and the layout stays as it was.
    const rooms = tab.rooms.map((x, i) => ({ name: i === 0 ? 'Salon' : x.name, areaM2: x.areaM2 }));
    const saved = ok(await savePlanRooms(conn.db, editor, id, { plan: tab.key, rooms }));
    expect((saved as unknown as { plan: { planId: string; rooms: { name: string }[] } }).plan).toMatchObject({
      planId: tab.planId,
    });
    const [still] = await conn.db.select().from(t.floorPlans).where(eq(t.floorPlans.id, 'vg'));
    expect(still!.rooms).toEqual(vg!.rooms);

    // One plan per unit type: a second one is refused, and so is one for a unit type that has its plan.
    refused(await addPlan(conn.db, editor, id, { layout: 'vf' }), 409, 'has_plan');
    expect((await screen(manager, { listing: 'GS-P-0142' })).details['GS-P-0142']!.hasPlan).toBe(true);
    refused(await addPlan(conn.db, editor, 'GS-P-0142', { layout: 'b2' }), 409, 'has_plan');
  });

  it('takes the home’s own drawing: a picture laid on white, shown in place of the room diagram; a PDF stays for staff', async () => {
    /** A see-through PNG with a dark square on it: a drawing as an architect exports it. */
    const png = async (width = 900, height = 600): Promise<UploadedFile> => ({
      name: 'plan.png',
      type: 'image/png',
      bytes: new Uint8Array(
        await sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
          .composite([
            {
              input: await sharp({ create: { width: 40, height: 40, channels: 3, background: '#111111' } })
                .png()
                .toBuffer(),
              left: 100,
              top: 100,
            },
          ])
          .png()
          .toBuffer(),
      ),
    });
    const pdf: UploadedFile = {
      name: 'plan.pdf',
      type: 'application/pdf',
      bytes: new TextEncoder().encode('%PDF-1.7\n1 0 obj\n'),
    };
    const onDisk = (url: string) => join(mediaRoot, ...url.replace('/media/', '').split('/'));
    expect(drawingFormat((await png()).bytes)).toBe('png');
    expect(photoFormat((await png()).bytes)).toBeNull();
    const svgBytes = (text: string) => new TextEncoder().encode(text);
    expect(svgSize(svgBytes('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600.4"></svg>'))).toEqual({
      width: 800,
      height: 600,
    });
    expect(svgSize(svgBytes('<svg xmlns="http://www.w3.org/2000/svg" width="320px" height="200"></svg>'))).toEqual({
      width: 320,
      height: 200,
    });
    expect(svgSize(svgBytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();

    // A home made in the CRM: its first plan is the drawing alone (no layout, no rooms).
    const made = ok(
      await createStandaloneHome(conn.db, editor, {
        name: 'Drawing villa in Bole',
        category: 'villa',
        site: 'bole',
        bedrooms: 3,
        bathrooms: 2,
        m2: 240,
        price: 38,
        ready: true,
      }),
    );
    const id = made.id!;
    refused(await addPlan(conn.db, viewer, id, null, await png()), 403);
    const small = refused(await addPlan(conn.db, editor, id, null, await png(500, 400)), 400, 'too_small');
    expect(small.message).toBe('This drawing is 500 px wide: upload one at least 600 px wide.');
    const alone = refused(await addPlan(conn.db, editor, id, null, pdf), 400);
    expect(alone.message).toMatch(/^A PDF can’t be shown on the page: upload the drawing as a picture/);
    expect((await screen(manager, { listing: id })).details[id]!.hasPlan).toBe(false);

    refreshed.length = 0;
    const added = ok(await addPlan(conn.db, editor, id, null, await png()));
    expect(added.message).toBe(
      'Floor plan added with your drawing · the home’s page shows it now · logged in audit trail',
    );
    expect(refreshed).toEqual([['listings', 'projects']]);
    const d = await screen(manager, { listing: id });
    expect(d.details[id]!.hasPlan).toBe(true);
    const tab = d.plans[d.details[id]!.planGroup]!.tabs[0]!;
    expect(tab.rooms).toEqual([]);
    expect(tab.file).toMatchObject({ kind: 'image', width: 900, height: 600 });
    expect(tab.file!.url).toMatch(/^\/media\/plans\/[0-9a-f-]{36}\.webp$/);
    // Stored as WebP without transparency: the see-through sheet is white now.
    // Read into memory first: sharp would keep the file open, and the replacement below deletes it.
    const stored = sharp(readFileSync(onDisk(tab.file!.url)));
    expect(await stored.metadata()).toMatchObject({ format: 'webp', width: 900, height: 600, hasAlpha: false });
    const { data: pixels } = await stored.raw().toBuffer({ resolveWithObject: true });
    expect([pixels[0], pixels[1], pixels[2]].every((v) => v! >= 250)).toBe(true);
    const [event] = await auditOf('floor_plan', tab.planId, 'floor_plan.changed');
    expect(event!.after).toMatchObject({ change: 'added', drawing: true, format: 'webp', listingId: id });
    const page = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res', q: 'Drawing villa in Bole' }, NOW);
    expect(page.rows.map((x) => x.det)).toContain(
      `Floor plan added with its drawing · Drawing villa in Bole ${tab.label}`,
    );

    // The plan is its drawing alone: it is replaced (the old file goes), never just removed.
    const first = onDisk(tab.file!.url);
    refused(await setPlanFile(conn.db, editor, id, { plan: tab.key, file: null, remove: true }), 400);
    expect(existsSync(first)).toBe(true);
    const replaced = ok(await setPlanFile(conn.db, editor, id, { plan: tab.key, file: await png(1200, 800) }));
    expect(replaced.message).toBe('Drawing replaced · the home’s page shows it now · logged in audit trail');
    expect((replaced as unknown as { plan: { file: { width: number } } }).plan.file.width).toBe(1200);
    expect(existsSync(first)).toBe(false);

    // A plan with its room diagram: the drawing is added on top of it, a PDF takes its place as a staff file, and
    // with the file removed the diagram is what is left.
    const seeded = await screen(manager, { listing: 'GS-P-0207' });
    const own = seeded.plans[seeded.details['GS-P-0207']!.planGroup]!.tabs[0]!;
    const drawn = ok(await setPlanFile(conn.db, editor, 'GS-P-0207', { plan: own.key, file: await png() }));
    expect(drawn.message).toBe('Drawing added · the home’s page shows it now · logged in audit trail');
    const withDrawing = (drawn as unknown as { plan: { rooms: unknown[]; file: { kind: string } } }).plan;
    expect(withDrawing.file.kind).toBe('image');
    expect(withDrawing.rooms).toHaveLength(own.rooms.length);
    const asPdf = ok(await setPlanFile(conn.db, editor, 'GS-P-0207', { plan: own.key, file: pdf }));
    expect(asPdf.message).toBe('Plan replaced (PDF) · logged in audit trail');
    ok(await setPlanFile(conn.db, editor, 'GS-P-0207', { plan: own.key, file: null, remove: true }));
  });
});

describe('removing a floor plan and deleting a listing made by mistake', () => {
  const home = (name: string) =>
    createStandaloneHome(conn.db, editor, {
      name,
      category: 'villa',
      site: 'bole',
      bedrooms: 3,
      bathrooms: 2,
      m2: 240,
      price: 38,
      ready: true,
    });
  const planOf = async (id: string) => {
    const d = await screen(manager, { listing: id });
    return d.plans[d.details[id]!.planGroup]!.tabs[0]!;
  };

  it('removes a plan made in the CRM with its file, so another can be added; a sample layout stays', async () => {
    const id = ok(await home('Remove plan villa')).id!;
    const png = new Uint8Array(
      await sharp({ create: { width: 900, height: 600, channels: 3, background: '#eeeeee' } })
        .png()
        .toBuffer(),
    );
    ok(await addPlan(conn.db, editor, id, null, { name: 'p.png', type: 'image/png', bytes: png }));
    const tab = await planOf(id);
    const file = join(mediaRoot, ...tab.file!.url.replace('/media/', '').split('/'));
    expect(existsSync(file)).toBe(true);
    refused(await removePlan(conn.db, viewer, id, { plan: tab.key }), 403);
    refused(await removePlan(conn.db, editor, id, { plan: '999999:0' }), 404);
    refreshed.length = 0;
    const r = ok(await removePlan(conn.db, editor, id, { plan: tab.key }));
    expect(r.message).toMatch(/^Floor plan removed from .* · add another when you are ready/);
    expect(refreshed).toEqual([['listings', 'projects']]);
    expect(existsSync(file)).toBe(false);
    expect(await conn.db.select().from(t.floorPlans).where(eq(t.floorPlans.id, tab.planId))).toEqual([]);
    expect((await screen(manager, { listing: id })).details[id]!.hasPlan).toBe(false);
    ok(await addPlan(conn.db, editor, id, { layout: 'vg' }));
    const [event] = await auditOf('floor_plan', tab.planId, 'floor_plan.changed');
    expect(event!.after).toMatchObject({ change: 'removed', listingId: id });
    // A sample layout is used by other homes: refused.
    const d = await screen(manager, { listing: 'GS-P-0207' });
    const sample = d.plans[d.details['GS-P-0207']!.planGroup]!.tabs[0]!;
    expect(sample.planId.startsWith('fp-')).toBe(false);
    const no = refused(await removePlan(conn.db, editor, 'GS-P-0207', { plan: sample.key }), 409, 'sample_plan');
    expect(no.message).toMatch(/sample layouts/);
  });

  it('deletes a listing nothing has happened in; its unit stays; a published or enquired-about one is kept', async () => {
    const unitId = await freeUnit('bole');
    const id = ok(await createListing(conn.db, editor, { unit: unitId })).id!;
    for (const u of [manager, editor, marketing, agent, viewer]) refused(await deleteListing(conn.db, u, id), 403);
    refused(await deleteListing(conn.db, admin, 'GS-P-9999'), 404);
    expect((await screen(admin, { listing: id })).perms.remove).toBe(true);
    expect((await screen(manager, { listing: id })).perms.remove).toBe(false);
    await conn.db.update(t.listings).set({ published: true }).where(eq(t.listings.id, id));
    refused(await deleteListing(conn.db, admin, id), 409, 'published');
    await conn.db.update(t.listings).set({ published: false }).where(eq(t.listings.id, id));
    const [lead] = await conn.db.select({ id: t.leads.id }).from(t.leads).limit(1);
    await conn.db.update(t.leads).set({ listingId: id }).where(eq(t.leads.id, lead!.id));
    expect(refused(await deleteListing(conn.db, admin, id), 409, 'in_use').message).toMatch(/has 1 enquiry/);
    await conn.db.update(t.leads).set({ listingId: null }).where(eq(t.leads.id, lead!.id));
    refreshed.length = 0;
    const r = ok(await deleteListing(conn.db, admin, id));
    expect(r.message).toMatch(/^GS-P-\d+ deleted · .* is Available again for a new listing$/);
    expect(refreshed).toEqual([['listings', 'projects']]);
    expect(await conn.db.select().from(t.listings).where(eq(t.listings.id, id))).toEqual([]);
    const [unit] = await conn.db.select().from(t.units).where(eq(t.units.id, unitId));
    expect(unit).toMatchObject({ status: 'available' });
    const [event] = await auditOf('listing', id, 'listing.deleted');
    expect(event!.before).toMatchObject({ unitId });
    const page = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res', q: id }, NOW);
    expect(page.rows.map((x) => x.det).join('|')).toMatch(/Deleted · .* is free for a new listing/);
    ok(await createListing(conn.db, editor, { unit: unitId }));
  });
});

describe('+ New listing', () => {
  it('creates a draft for a unit without one, with the next GS-P ID; refuses a listed or sold unit', async () => {
    const unitId = await freeUnit('bole');
    const r = ok(await createListing(conn.db, editor, { unit: unitId }));
    expect(r.status).toBe(201);
    expect(r.id).toMatch(/^GS-P-08\d\d$/);
    expect(r.message).toBe(`Draft listing ${r.id} created · not yet published`);
    const l = await listing(r.id!);
    expect(l).toMatchObject({ unitId, published: false, lastEditedBy: editor.id });
    expect(l.seoSlug.endsWith(r.id!.slice(5))).toBe(true);
    expect(await auditOf('listing', r.id!, 'listing.created')).toHaveLength(1);
    refused(await createListing(conn.db, editor, { unit: unitId }), 409, 'listed');
    const [sold] = await conn.db.select({ id: t.units.id }).from(t.units).where(eq(t.units.status, 'sold')).limit(1);
    const soldListed = await conn.db.select().from(t.listings).where(eq(t.listings.unitId, sold!.id));
    if (!soldListed.length) refused(await createListing(conn.db, editor, { unit: sold!.id }), 409, 'sold');
    refused(await createListing(conn.db, marketing, { unit: unitId }), 403);
    expect(draftTitle('3 bed', 'apartment')).toBe('3 bed apartment');
    expect(draftTitle('Penthouse', 'penthouse')).toBe('Penthouse');
    expect(draftTitle('Office floor', 'office')).toBe('Office floor');
  });
});

describe('scope per role', () => {
  it('lets Super Admin, Sales Manager and Content Editor edit; refuses agents, Marketing, Viewers and "View as"', async () => {
    for (const u of [admin, manager, editor]) {
      ok(await setListingFeatured(conn.db, u, 'GS-P-0310', { featured: true }));
      ok(await setListingFeatured(conn.db, u, 'GS-P-0310', { featured: false }));
    }
    for (const u of [agent, marketing, viewer, asUser({ ...admin.actor }, true)]) {
      refused(await saveListing(conn.db, u, 'GS-P-0310', { title: 'Nope' }), 403, 'forbidden');
      refused(await setListingPublished(conn.db, u, 'GS-P-0310', { published: false }), 403, 'forbidden');
      refused(await setListingFeatured(conn.db, u, 'GS-P-0310', { featured: true }), 403, 'forbidden');
      refused(await createListing(conn.db, u, { unit: randomUUID() }), 403, 'forbidden');
    }
  });

  it('a Content Editor never changes a unit’s status: Units & reservations refuses them', async () => {
    const unit = await unitOf('GS-P-0311');
    refused(
      await reserveUnit(conn.db, editor, unit.id, {
        lead: 'GS-000123',
        startsOn: '2026-11-01',
        expiresOn: '2026-11-20',
        agent: `u:${manager.id}`,
      }),
      403,
    );
    refused(await releaseReservation(conn.db, editor, unit.id, {}), 403);
    expect((await unitOf('GS-P-0311')).status).toBe(unit.status);
  });
});

describe('the audit log', () => {
  it('words the listing’s changes in CrmReports’ log', async () => {
    const page = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res', q: 'GS-P-0143' }, NOW);
    const details = page.rows.map((r) => `${r.act} · ${r.rec} · ${r.det}`);
    expect(details).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Listing · GS-P-0143 · Changed title, type, description/),
        expect.stringMatching(/^Photos · GS-P-0143 · 1 photo added · new cover/),
      ]),
    );
    const plans = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res', q: 'floor_plan' }, NOW);
    expect(plans.rows.map((r) => `${r.act} · ${r.det}`)).toEqual(
      expect.arrayContaining([
        'Floor plan · Room labels changed · Bole Sky Residences 2 bed · own copy of a shared plan',
        'Floor plan · Room labels changed · Bole Sky Residences 2 bed',
        'Floor plan · Plan file attached (PDF) · Sarbet Heights Studio',
        'Floor plan · Plan file replaced (SVG) · Sarbet Heights Studio',
        'Floor plan · Plan file removed · Sarbet Heights Studio',
      ]),
    );
    const uploads = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res', q: 'media.uploaded' }, NOW);
    expect(uploads.rows[0]).toMatchObject({
      act: 'Upload',
      det: expect.stringMatching(/^Photo uploaded · [0-9]+ × [0-9]+$/),
    });
    const prices = await auditPage(conn.db, { ...DEFAULT_REPORTS_QUERY, au: 'res', q: 'B-1204' }, NOW);
    expect(prices.rows.map((r) => r.det)).toEqual(
      expect.arrayContaining([
        'Price updated ETB 21.4M → 22.1M',
        'Price updated ETB 22.1M → 21.4M',
        'Size updated 168 m² → 170 m²',
      ]),
    );
  });
});
