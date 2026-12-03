// Catalogue and inventory: the single source of truth for unit availability (Req §6, acceptance criterion 9).
// A listing's price, size, beds and baths come from its unit and unit type; area, completion and payment plan from the
// project. `units.status` changes only inside src/server/inventory/*.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  decimal,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  mysqlView,
  primaryKey,
  smallint,
  text,
  tinyint,
  uniqueIndex,
  varchar,
  type AnyMySqlColumn,
} from 'drizzle-orm/mysql-core';
import {
  PROJECT_STATUSES,
  PROJECT_TYPES,
  UNIT_CATEGORIES,
  UNIT_STATUSES,
  dt,
  timestamps,
  uuid,
  type L10n,
} from './_shared';
import { teams, users } from './access';

/** Uploaded and seeded files (MEDIA_ROOT, served at /media/…). Private files (CVs) are never served publicly. */
export const media = mysqlTable(
  'media',
  {
    id: uuid('id').primaryKey(),
    url: varchar('url', { length: 512 }).notNull(),
    pathname: varchar('pathname', { length: 512 }).notNull().unique(),
    kind: mysqlEnum('kind', ['image', 'pdf', 'video', 'document']).notNull(),
    mime: varchar('mime', { length: 100 }).notNull(),
    width: int('width'),
    height: int('height'),
    bytes: int('bytes').notNull(),
    alt: json('alt').$type<L10n>(),
    credit: varchar('credit', { length: 255 }),
    folder: varchar('folder', { length: 100 }),
    tags: json('tags').$type<string[]>(),
    projectId: varchar('project_id', { length: 32 }).references((): AnyMySqlColumn => projects.id, {
      onDelete: 'set null',
    }),
    listingId: varchar('listing_id', { length: 16 }).references((): AnyMySqlColumn => listings.id, {
      onDelete: 'set null',
    }),
    campaign: varchar('campaign', { length: 120 }),
    approvedForWeb: boolean('approved_for_web').notNull().default(false),
    private: boolean('private').notNull().default(false),
    uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [index('media_folder_idx').on(t.folder)],
);

export type MapPosition = { xPercent: number; yPercent: number; pinLabel?: string };
export type DeliveryRecord = { promised: string; handedOver: string; result: string };

/** An amenity as the property page words it, with its icon (AMENITY_ICONS in components/site/property/amenity-icon). */
export type AmenityDetail = { icon: string; label: L10n };

/**
 * Where a project is, as the property page (Property.dc.html) shows it:
 * - `near`: the landmark after the area in the address line ("Bole, near Edna Mall · Addis Ababa")
 * - `map`: its illustrative location map (HANDOFF §12: positions in % of the map box, not coordinates), with the
 *   project's pin, nearby places and their drive times, and the map's accessible description
 */
export type ProjectLocation = {
  near?: L10n;
  map?: {
    description: L10n;
    pin: { xPercent: number; yPercent: number };
    places: { name: L10n; minutes: number | null; xPercent: number; yPercent: number }[];
  };
};

/**
 * A project's launch as the Projects page's launch spotlight shows it (Projects.dc.html `.pj-feat`, the project with
 * `spotlight` set); the countdown counts down to `launch_at`.
 */
export type ProjectLaunch = {
  /** The spotlight's paragraph ("160 homes around a two-acre private park…"). */
  pitch?: L10n;
  /** The spotlight photo's alt text ("Summit Park Residences — pool club"). Missing = the cover's. */
  imageAlt?: L10n;
  /** The early-bird discount for launch-list members, in percent (the spotlight's "−7% Early-bird"). */
  earlyBirdPercent?: number;
  /**
   * Launch-list sign-ups recorded before this CRM (sample: projects.json `crm.launchListCount`). The spotlight's "On
   * the list" adds the project's `launch_list` leads.
   */
  signupsBeforeCrm?: number;
};

/**
 * The sites staff manage (Sites & locations in the CRM): a place the company builds or sells in ("Bole", "Ayat"), with
 * its point on the map. A project (or a stand-alone home) is linked to its site and, until it has an exact GPS
 * location of its own, is shown on the website's maps at the site's point.
 */
export const sites = mysqlTable('sites', {
  id: varchar('id', { length: 32 }).primaryKey(),
  name: varchar('name', { length: 80 }).notNull().unique(),
  lat: decimal('lat', { precision: 9, scale: 6, mode: 'number' }).notNull(),
  lng: decimal('lng', { precision: 9, scale: 6, mode: 'number' }).notNull(),
  sort: smallint('sort').notNull().default(0),
  ...timestamps(),
});

export const projects = mysqlTable(
  'projects',
  {
    id: varchar('id', { length: 32 }).primaryKey(),
    slug: varchar('slug', { length: 128 }).notNull().unique(),
    name: varchar('name', { length: 160 }).notNull(),
    /**
     * Its site (Sites & locations). `area` below is the site's name, kept on the project because every list, filter and
     * page of the website reads it; a project without a site has an area typed by hand.
     */
    siteId: varchar('site_id', { length: 32 }).references(() => sites.id, { onDelete: 'set null' }),
    area: varchar('area', { length: 80 }).notNull(),
    type: mysqlEnum('type', PROJECT_TYPES).notNull(),
    status: mysqlEnum('status', PROJECT_STATUSES).notNull(),
    progressPercent: tinyint('progress_percent', { unsigned: true }).notNull().default(0),
    floors: smallint('floors', { unsigned: true }),
    floorsStructurallyComplete: smallint('floors_structurally_complete', { unsigned: true }).notNull().default(0),
    handoverLabel: varchar('handover_label', { length: 40 }),
    handoverSort: decimal('handover_sort', { precision: 6, scale: 1, mode: 'number' }),
    tagline: json('tagline').$type<L10n>(),
    headline: json('headline').$type<L10n>(),
    description: json('description').$type<L10n>(),
    highlights: json('highlights').$type<L10n[]>(),
    amenities: json('amenities').$type<string[]>(),
    /**
     * The amenities as the property page's Overview tiles word them, with icons ("2 passenger lifts", "Water reserve
     * tank"). NULL = `amenities`, each with the icon its name suggests.
     */
    amenityDetails: json('amenity_details').$type<AmenityDetail[]>(),
    parking: varchar('parking', { length: 80 }),
    coverMediaId: uuid('cover_media_id').references(() => media.id, { onDelete: 'set null' }),
    /** The property page's address line and location map (ProjectLocation). NULL: area only, no map. */
    location: json('location').$type<ProjectLocation>(),
    lat: decimal('lat', { precision: 9, scale: 6, mode: 'number' }),
    lng: decimal('lng', { precision: 9, scale: 6, mode: 'number' }),
    /** The design's illustrative map position (percent). Replaced by lat/lng once real coordinates exist. */
    mapPosition: json('map_position').$type<MapPosition>(),
    nearbyDriveMinutes: json('nearby_drive_minutes').$type<Record<string, number>>(),
    deliveryRecord: json('delivery_record').$type<DeliveryRecord>(),
    brochureMediaId: uuid('brochure_media_id').references(() => media.id, { onDelete: 'set null' }),
    /** The brochure's title on the property page ("Bole Sky brochure · 2027"). NULL = "<project name> brochure". */
    brochureTitle: varchar('brochure_title', { length: 120 }),
    launchAt: dt('launch_at'),
    /** The launch spotlight's copy and figures (ProjectLaunch). NULL: the spotlight shows the project's own data only. */
    launch: json('launch').$type<ProjectLaunch>(),
    salesTeamId: varchar('sales_team_id', { length: 32 }).references(() => teams.id, { onDelete: 'set null' }),
    /**
     * A stand-alone home (a villa that is part of no compound): the project exists to carry what every home takes from
     * its project (site, completion, payment plan, sales team) and holds that one home. It has no page of its own and
     * is never listed on the Projects page; the home is on the Properties page (Website listings' "A stand-alone home").
     */
    standalone: boolean('standalone').notNull().default(false),
    /**
     * The status the project had when the system made it Sold out (the last unit was sold): it goes back to it when a
     * sale is undone or units are added (src/server/inventory/sold-out.ts). NULL when it is not sold out, or staff set it.
     */
    soldOutFrom: mysqlEnum('sold_out_from', PROJECT_STATUSES),
    published: boolean('published').notNull().default(false),
    spotlight: boolean('spotlight').notNull().default(false),
    featuredInMenu: boolean('featured_in_menu').notNull().default(false),
    sortOrder: int('sort_order').notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    check('projects_progress_range', sql`${t.progressPercent} between 0 and 100`),
    check('projects_floors_complete', sql`${t.floors} is null or ${t.floorsStructurallyComplete} <= ${t.floors}`),
    index('projects_status_idx').on(t.status, t.sortOrder),
  ],
);

export const projectImages = mysqlTable(
  'project_images',
  {
    projectId: varchar('project_id', { length: 32 })
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    mediaId: uuid('media_id')
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    sort: smallint('sort').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.mediaId] })],
);

/** The three percentages must total 100 (CrmProjects blocks saving otherwise; the database enforces it too). */
export const paymentPlans = mysqlTable(
  'payment_plans',
  {
    projectId: varchar('project_id', { length: 32 })
      .primaryKey()
      .references(() => projects.id, { onDelete: 'cascade' }),
    downPaymentPercent: tinyint('down_payment_percent', { unsigned: true }).notNull(),
    duringConstructionPercent: tinyint('during_construction_percent', { unsigned: true }).notNull(),
    onHandoverPercent: tinyint('on_handover_percent', { unsigned: true }).notNull(),
    installments: smallint('installments', { unsigned: true }).notNull(),
    frequency: mysqlEnum('frequency', ['monthly', 'quarterly']).notNull(),
    ...timestamps(),
  },
  (t) => [
    check(
      'payment_plans_total_100',
      sql`${t.downPaymentPercent} + ${t.duringConstructionPercent} + ${t.onHandoverPercent} = 100`,
    ),
  ],
);

export const projectMilestones = mysqlTable(
  'project_milestones',
  {
    id: int('id').autoincrement().primaryKey(),
    projectId: varchar('project_id', { length: 32 })
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    sort: smallint('sort').notNull().default(0),
    label: json('label').$type<L10n>().notNull(),
    /** The line under the label on the project page's Construction tab ("Title deed registered to Galaxy Star"). */
    description: json('description').$type<L10n>(),
    status: mysqlEnum('status', ['done', 'in_progress', 'planned']).notNull(),
    dateLabel: varchar('date_label', { length: 40 }),
    ...timestamps(),
  },
  (t) => [index('project_milestones_project_idx').on(t.projectId, t.sort)],
);

export const siteUpdates = mysqlTable(
  'site_updates',
  {
    id: int('id').autoincrement().primaryKey(),
    projectId: varchar('project_id', { length: 32 })
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    publishedOn: date('published_on', { mode: 'string' }).notNull(),
    /**
     * The update's date as the project page shows it when it is coarser than a month ("2025": published_on is then
     * the year's first day). NULL = the month of published_on ("Oct 2026").
     */
    dateLabel: varchar('date_label', { length: 40 }),
    text: json('text').$type<L10n>().notNull(),
    photoMediaIds: json('photo_media_ids').$type<string[]>(),
    postedBy: uuid('posted_by').references(() => users.id, { onDelete: 'set null' }),
    /** CrmProjects' "Notify followers" was on when it was posted: the followers are emailed once (followers.ts). */
    notifyFollowers: boolean('notify_followers').notNull().default(false),
    /** When the follower emails were claimed for sending (once per update; NULL = not yet, or not asked). */
    followersNotifiedAt: dt('followers_notified_at'),
    /** How many followers the update was emailed to (NULL until sent). */
    followersNotified: int('followers_notified'),
    ...timestamps(),
  },
  (t) => [index('site_updates_project_idx').on(t.projectId, t.publishedOn)],
);

export type FloorPlanRoom = { name: string; areaM2: number; column: string; row: string };

/** Indicative plans on the design's 6 × 4 grid (data/floor-plans.json). */
export const floorPlans = mysqlTable('floor_plans', {
  id: varchar('id', { length: 16 }).primaryKey(),
  name: varchar('name', { length: 80 }).notNull(),
  rooms: json('rooms').$type<FloorPlanRoom[]>().notNull(),
  imageMediaId: uuid('image_media_id').references(() => media.id, { onDelete: 'set null' }),
  ...timestamps(),
});

export const unitTypes = mysqlTable(
  'unit_types',
  {
    id: int('id').autoincrement().primaryKey(),
    projectId: varchar('project_id', { length: 32 })
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    label: varchar('label', { length: 60 }).notNull(),
    category: mysqlEnum('category', UNIT_CATEGORIES).notNull(),
    bedrooms: tinyint('bedrooms', { unsigned: true }),
    bathrooms: tinyint('bathrooms', { unsigned: true }),
    sizeM2: decimal('size_m2', { precision: 7, scale: 1, mode: 'number' }),
    basePriceEtb: bigint('base_price_etb', { mode: 'number', unsigned: true }),
    sort: smallint('sort').notNull().default(0),
    ...timestamps(),
  },
  (t) => [uniqueIndex('unit_types_project_label_uq').on(t.projectId, t.label)],
);

/** Villas and townhouses have one plan per floor ("Ground floor", "First floor"). */
export const unitTypeFloorPlans = mysqlTable(
  'unit_type_floor_plans',
  {
    unitTypeId: int('unit_type_id')
      .notNull()
      .references(() => unitTypes.id, { onDelete: 'cascade' }),
    floorPlanId: varchar('floor_plan_id', { length: 16 })
      .notNull()
      .references(() => floorPlans.id),
    label: varchar('label', { length: 60 }).notNull(),
    sort: smallint('sort').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.unitTypeId, t.sort] })],
);

export const units = mysqlTable(
  'units',
  {
    id: uuid('id').primaryKey(),
    projectId: varchar('project_id', { length: 32 })
      .notNull()
      .references(() => projects.id),
    unitTypeId: int('unit_type_id')
      .notNull()
      .references(() => unitTypes.id),
    code: varchar('code', { length: 32 }).notNull(),
    /** The building within the project ("Tower B"); NULL when the project has one building or it is not recorded. */
    building: varchar('building', { length: 60 }),
    floor: smallint('floor'),
    sizeM2: decimal('size_m2', { precision: 7, scale: 1, mode: 'number' }),
    priceEtb: bigint('price_etb', { mode: 'number', unsigned: true }),
    /** Req §6: the single source of truth. Changed only by src/server/inventory/*. */
    status: mysqlEnum('status', UNIT_STATUSES).notNull().default('available'),
    statusChangedAt: dt('status_changed_at'),
    onWebsite: boolean('on_website').notNull().default(true),
    notes: text('notes'),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('units_project_code_uq').on(t.projectId, t.code),
    index('units_project_status_idx').on(t.projectId, t.status),
    index('units_type_status_idx').on(t.unitTypeId, t.status),
  ],
);

/** One website listing per unit for sale (1:1). */
export const listings = mysqlTable(
  'listings',
  {
    id: varchar('id', { length: 16 }).primaryKey(),
    unitId: uuid('unit_id')
      .notNull()
      .unique()
      .references(() => units.id),
    title: json('title').$type<L10n>().notNull(),
    /**
     * The building or collection the website names this listing after, when it differs from its project's name
     * (listings.json `project`: "Bole Sky Penthouse" and "Bole Sky Retail" are part of Bole Sky Residences).
     * NULL = the project's name.
     */
    projectLabel: varchar('project_label', { length: 160 }),
    /**
     * Off-plan handover of this unit when it is delivered after its project ("Q1 2027" for the Bole Sky penthouses in
     * a ready-to-move project; listings.json `completion`). NULL = the project's status and handover.
     */
    handoverLabel: varchar('handover_label', { length: 40 }),
    /**
     * The type the website shows when it is not its unit category's name: "Duplex" for a 4 bed duplex apartment
     * (listings.json `typeLabel`; CrmListings' "Type" select). NULL = the category ("Apartment", "Villa"…).
     */
    typeLabel: varchar('type_label', { length: 40 }),
    /**
     * Whether this unit is sold on its project's payment plan (listings.json `paymentPlanAvailable`; HANDOFF §8
     * `Listing.paymentPlanAvailable`). A project's plan does not cover every unit: Kazanchis' office floor and the Bole
     * Sky shop are cash or bank finance. Only counts when the project has a plan.
     */
    paymentPlanAvailable: boolean('payment_plan_available').notNull().default(true),
    description: json('description').$type<L10n>(),
    /** The property page's Overview paragraph, when it is longer than `description` (the cards' line). NULL = it. */
    overview: json('overview').$type<L10n>(),
    /** The unit's parking ("1 space", "Double garage"): the property page's key fact. NULL = not shown. */
    parking: varchar('parking', { length: 40 }),
    amenities: json('amenities').$type<string[]>(),
    coverMediaId: uuid('cover_media_id').references(() => media.id, { onDelete: 'set null' }),
    coverObjectPosition: varchar('cover_object_position', { length: 40 }),
    /** The design's illustrative map position (percent). */
    mapPosition: json('map_position').$type<MapPosition>(),
    published: boolean('published').notNull().default(false),
    featuredOnHome: boolean('featured_on_home').notNull().default(false),
    /** Position in Home's "Available now" gallery among the featured listings (ascending). */
    homeSort: smallint('home_sort').notNull().default(0),
    showPrice: boolean('show_price').notNull().default(true),
    showOnMap: boolean('show_on_map').notNull().default(true),
    allowCompare: boolean('allow_compare').notNull().default(true),
    /**
     * Whether the home can be bought with a loan (Website listings' "Can be bought with a loan"), and its terms, each
     * entered by staff and never assumed: the lowest down payment (percent of the price), the longest term (years) and
     * the interest a year (percent; 0 = interest-free installments). The property page shows its loan calculator when
     * the switch is on and all three are set (src/lib/loan.ts).
     */
    loanAvailable: boolean('loan_available').notNull().default(false),
    loanMinDownPercent: tinyint('loan_min_down_percent', { unsigned: true }),
    loanMaxYears: tinyint('loan_max_years', { unsigned: true }),
    loanRatePercent: decimal('loan_rate_percent', { precision: 5, scale: 2, mode: 'number' }),
    /**
     * The readable page address (`/properties/<seo_slug>`, Website listings' "Page address"): the title, the project and
     * the ID's digits ("3-bed-apartment-bole-sky-residences-0142"). The canonical URL is `/properties/<id>`; the slug
     * address redirects there by its trailing digits, so a slug that changes with the title never breaks a link.
     */
    seoSlug: varchar('seo_slug', { length: 160 }).notNull().unique(),
    /** The search result's title and description (Website listings' Visibility & SEO). NULL = derived from the listing. */
    seoTitle: json('seo_title').$type<L10n>(),
    seoDescription: json('seo_description').$type<L10n>(),
    /** The link preview's photo (Open Graph): one of the listing's photos. NULL = the cover. */
    ogMediaId: uuid('og_media_id').references(() => media.id, { onDelete: 'set null' }),
    sortOrder: int('sort_order').notNull().default(0),
    lastEditedBy: uuid('last_edited_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [index('listings_published_idx').on(t.published, t.sortOrder)],
);

export const listingImages = mysqlTable(
  'listing_images',
  {
    listingId: varchar('listing_id', { length: 16 })
      .notNull()
      .references(() => listings.id, { onDelete: 'cascade' }),
    mediaId: uuid('media_id')
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    sort: smallint('sort').notNull().default(0),
    /** The property page's photo label ("Living room"): thumbnail caption and alt text. NULL = the media's alt. */
    caption: json('caption').$type<L10n>(),
    /** CSS object-position of the photo in the property page's main gallery frame. NULL = the cover's, else centre. */
    objectPosition: varchar('object_position', { length: 40 }),
  },
  (t) => [primaryKey({ columns: [t.listingId, t.mediaId] })],
);

/**
 * The exchange rates staff enter (Currencies & rates): what one unit of a currency is worth in birr on a day
 * ("1 USD = 164 ETB"). One row a currency a day, so every day's rate is kept; the website converts with the latest one
 * on or before today (src/server/rates). Which currencies the website offers is site_settings `currencies`.
 */
export const exchangeRates = mysqlTable(
  'exchange_rates',
  {
    id: int('id').autoincrement().primaryKey(),
    /** ISO 4217 code ("USD"). */
    currency: char('currency', { length: 3 }).notNull(),
    /** The Addis Ababa day the rate is for. */
    day: date('day', { mode: 'string' }).notNull(),
    /** Birr for one unit of the currency. */
    etbPerUnit: decimal('etb_per_unit', { precision: 14, scale: 4, mode: 'number' }).notNull(),
    enteredBy: uuid('entered_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('exchange_rates_day_uq').on(t.currency, t.day),
    check('exchange_rates_positive', sql`${t.etbPerUnit} > 0`),
  ],
);

/**
 * Availability per unit type, computed from units (replaces the sample's stored totalUnits / availableUnits).
 * Created by drizzle/0001_views_triggers.sql; declared here for typed queries.
 */
export const unitTypeAvailability = mysqlView('unit_type_availability', {
  projectId: varchar('project_id', { length: 32 }).notNull(),
  unitTypeId: int('unit_type_id').notNull(),
  total: int('total').notNull(),
  available: int('available').notNull(),
  reserved: int('reserved').notNull(),
  sold: int('sold').notNull(),
  fromPriceEtb: bigint('from_price_etb', { mode: 'number', unsigned: true }),
}).existing();
