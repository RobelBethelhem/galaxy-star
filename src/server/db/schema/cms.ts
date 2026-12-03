// CMS content: articles, pages and their sections, the menu, site settings, collections and careers.
// Content published in a batch (sections, menu, settings, page SEO) has `content` (live) and `draft` columns;
// publishing copies draft → content in one transaction and then revalidates the website cache.
import {
  bigint,
  boolean,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  smallint,
  text,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/mysql-core';
import { APPLICATION_STAGES, ARTICLE_CATEGORIES, ARTICLE_STATUSES, dt, timestamps, uuid, type L10n } from './_shared';
import { users } from './access';
import { media, projects } from './catalogue';

export type ArticleBlock =
  | { type: 'lead' | 'paragraph' | 'heading' | 'quote'; text: string }
  | { type: 'list'; items: string[] }
  | { type: 'key_figures'; items: { value: string; label: string }[] }
  | { type: 'image'; mediaId: string; caption: string }
  | { type: 'cta'; text: string; href: string; button: string };

export type ArticleCta = { text?: string; button: string; href: string };

export const articles = mysqlTable(
  'articles',
  {
    id: varchar('id', { length: 16 }).primaryKey(),
    slug: varchar('slug', { length: 200 }).notNull().unique(),
    category: mysqlEnum('category', ARTICLE_CATEGORIES).notNull(),
    status: mysqlEnum('status', ARTICLE_STATUSES).notNull().default('draft'),
    publishAt: dt('publish_at'),
    title: json('title').$type<L10n>().notNull(),
    excerpt: json('excerpt').$type<L10n>(),
    body: json('body').$type<{ en: ArticleBlock[]; am?: ArticleBlock[] }>().notNull(),
    amStatus: mysqlEnum('am_status', ['missing', 'draft', 'ready']).notNull().default('missing'),
    coverMediaId: uuid('cover_media_id').references(() => media.id, { onDelete: 'set null' }),
    coverObjectPosition: varchar('cover_object_position', { length: 40 }),
    author: varchar('author', { length: 120 }),
    featured: boolean('featured').notNull().default(false),
    includeInBrief: boolean('include_in_brief').notNull().default(false),
    readMinutes: smallint('read_minutes', { unsigned: true }),
    cta: json('cta').$type<ArticleCta>(),
    seoTitle: json('seo_title').$type<L10n>(),
    /** At most 160 characters per language (checked in the editor). */
    seoDescription: json('seo_description').$type<L10n>(),
    ...timestamps(),
  },
  (t) => [index('articles_status_publish_idx').on(t.status, t.publishAt)],
);

export type PageSeo = { title?: L10n; description?: L10n; ogImageMediaId?: string };

export const pages = mysqlTable('pages', {
  key: varchar('key', { length: 32 }).primaryKey(),
  seo: json('seo').$type<PageSeo>(),
  seoDraft: json('seo_draft').$type<PageSeo>(),
  ...timestamps(),
});

export const pageSections = mysqlTable(
  'page_sections',
  {
    id: int('id').autoincrement().primaryKey(),
    pageKey: varchar('page_key', { length: 32 })
      .notNull()
      .references(() => pages.key, { onDelete: 'cascade' }),
    key: varchar('key', { length: 48 }).notNull(),
    sort: smallint('sort').notNull().default(0),
    visible: boolean('visible').notNull().default(true),
    device: mysqlEnum('device', ['all', 'desktop', 'mobile']).notNull().default('all'),
    kind: mysqlEnum('kind', ['manual', 'auto', 'collection', 'form']).notNull(),
    content: json('content'),
    draft: json('draft'),
    amReady: boolean('am_ready').notNull().default(false),
    ...timestamps(),
  },
  (t) => [uniqueIndex('page_sections_page_key_uq').on(t.pageKey, t.key)],
);

/** `icon`: a key of MENU_ICONS (src/components/site/chrome/menu-icon.tsx), the design's per-link SVG. */
export type MenuLink = { label: string; sub?: string; href: string; icon?: string };
export type MenuColumn = { title: string; links: MenuLink[] };
/** The photo card of a dropdown (`a.mf`): kicker, title, call-to-action line, photo and its object-position. */
export type MenuFeatureCard = {
  imageMediaId?: string;
  image?: string;
  objectPosition?: string;
  kicker: string;
  title: string;
  cta?: string;
  href: string;
};

export const menuItems = mysqlTable('menu_items', {
  id: int('id').autoincrement().primaryKey(),
  label: json('label').$type<L10n>().notNull(),
  /** The phone drawer's label when it differs from the menu label (the design: "About" in the menu, "About us"). */
  drawerLabel: json('drawer_label').$type<L10n>(),
  kind: mysqlEnum('kind', ['dropdown', 'link']).notNull(),
  href: varchar('href', { length: 255 }),
  visible: boolean('visible').notNull().default(true),
  sort: smallint('sort').notNull().default(0),
  columns: json('columns').$type<MenuColumn[]>(),
  featureCard: json('feature_card').$type<MenuFeatureCard>(),
  draft: json('draft'),
  ...timestamps(),
});

/** Key → JSON value, zod-validated per key in code (contact numbers, About figures and timeline, SLA, FX rate…). */
export const siteSettings = mysqlTable('site_settings', {
  key: varchar('key', { length: 64 }).primaryKey(),
  content: json('content').notNull(),
  draft: json('draft'),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  ...timestamps(),
});

/** Req §4.1: only approved testimonials appear on the website. */
export const testimonials = mysqlTable('testimonials', {
  id: int('id').autoincrement().primaryKey(),
  clientName: varchar('client_name', { length: 120 }).notNull(),
  story: json('story').$type<L10n>().notNull(),
  projectId: varchar('project_id', { length: 32 }).references(() => projects.id, { onDelete: 'set null' }),
  status: mysqlEnum('status', ['draft', 'approved']).notNull().default('draft'),
  sort: smallint('sort').notNull().default(0),
  ...timestamps(),
});

/** Req §4.3: a figure cannot be published without a source document. */
export const trustFigures = mysqlTable('trust_figures', {
  id: int('id').autoincrement().primaryKey(),
  label: json('label').$type<L10n>().notNull(),
  value: varchar('value', { length: 40 }).notNull(),
  sourceMediaId: uuid('source_media_id').references(() => media.id, { onDelete: 'set null' }),
  published: boolean('published').notNull().default(false),
  sort: smallint('sort').notNull().default(0),
  ...timestamps(),
});

export const faqs = mysqlTable('faqs', {
  id: int('id').autoincrement().primaryKey(),
  pageKey: varchar('page_key', { length: 32 })
    .notNull()
    .references(() => pages.key, { onDelete: 'cascade' }),
  question: json('question').$type<L10n>().notNull(),
  answer: json('answer').$type<L10n>().notNull(),
  sort: smallint('sort').notNull().default(0),
  visible: boolean('visible').notNull().default(true),
  ...timestamps(),
});

export const jobRoles = mysqlTable('job_roles', {
  id: int('id').autoincrement().primaryKey(),
  title: varchar('title', { length: 120 }).notNull(),
  team: varchar('team', { length: 80 }).notNull(),
  location: varchar('location', { length: 120 }).notNull(),
  type: varchar('type', { length: 40 }).notNull(),
  open: boolean('open').notNull().default(true),
  sort: smallint('sort').notNull().default(0),
  ...timestamps(),
});

/** About → careers. Not a sales lead; routed to HR. CVs are private media. */
export const applications = mysqlTable('applications', {
  id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
  /** NULL = an open application (About: "Send an open application"). */
  roleId: int('role_id').references(() => jobRoles.id),
  name: varchar('name', { length: 160 }).notNull(),
  contact: varchar('contact', { length: 254 }).notNull(),
  /** "Link to CV or LinkedIn" (HANDOFF §8 Application.cvUrl). */
  cvUrl: varchar('cv_url', { length: 512 }),
  cvMediaId: uuid('cv_media_id').references(() => media.id, { onDelete: 'set null' }),
  stage: mysqlEnum('stage', APPLICATION_STAGES).notNull().default('new'),
  notes: text('notes'),
  ...timestamps(),
});
