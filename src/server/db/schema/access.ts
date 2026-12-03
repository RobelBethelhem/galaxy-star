// Access and audit: Better Auth tables (users, sessions, accounts, verifications, two_factors), teams,
// the append-only audit log, notifications and the human-readable ID counters.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  index,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  primaryKey,
  smallint,
  text,
  varchar,
} from 'drizzle-orm/mysql-core';
import { ROLES, TEAM_KINDS, createdAt, dt, timestamps, uuid } from './_shared';

/**
 * Staff accounts: Better Auth core + two-factor plugin + our fields (src/server/auth). Invite-only: a user is created by
 * an invitation (`invite_token_hash` = SHA-256 of the emailed token, until accepted) or by `pnpm create-admin`.
 * `active = false` (deactivated) ends every session and blocks sign-in. `banned*` are unused (no admin plugin).
 */
export const users = mysqlTable('users', {
  id: uuid('id').primaryKey(),
  name: varchar('name', { length: 160 }).notNull(),
  email: varchar('email', { length: 254 }).notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: varchar('image', { length: 512 }),
  role: mysqlEnum('role', ROLES).notNull().default('viewer'),
  banned: boolean('banned').notNull().default(false),
  banReason: varchar('ban_reason', { length: 255 }),
  banExpires: dt('ban_expires'),
  twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
  phone: varchar('phone', { length: 40 }),
  active: boolean('active').notNull().default(true),
  lastActiveAt: dt('last_active_at'),
  /** SHA-256 (hex) of the pending invitation's token; NULL once accepted, or when never invited. */
  inviteTokenHash: char('invite_token_hash', { length: 64 }).unique(),
  inviteExpiresAt: dt('invite_expires_at'),
  invitedBy: uuid('invited_by'),
  ...timestamps(),
});

export const sessions = mysqlTable(
  'sessions',
  {
    id: uuid('id').primaryKey(),
    token: varchar('token', { length: 255 }).notNull().unique(),
    expiresAt: dt('expires_at').notNull(),
    ipAddress: varchar('ip_address', { length: 45 }),
    userAgent: varchar('user_agent', { length: 512 }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    impersonatedBy: uuid('impersonated_by'),
    /** "View as" (Super Admin, read-only): the role, and optionally the user, this session views the CRM as. */
    viewAsRole: mysqlEnum('view_as_role', ROLES),
    viewAsUserId: uuid('view_as_user_id'),
    ...timestamps(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const accounts = mysqlTable(
  'accounts',
  {
    id: uuid('id').primaryKey(),
    accountId: varchar('account_id', { length: 255 }).notNull(),
    providerId: varchar('provider_id', { length: 64 }).notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: dt('access_token_expires_at'),
    refreshTokenExpiresAt: dt('refresh_token_expires_at'),
    scope: varchar('scope', { length: 512 }),
    /** Password hash (email + password provider). Seeded users have no account row, so they cannot sign in. */
    password: varchar('password', { length: 255 }),
    ...timestamps(),
  },
  (t) => [index('accounts_user_idx').on(t.userId)],
);

export const verifications = mysqlTable(
  'verifications',
  {
    id: uuid('id').primaryKey(),
    identifier: varchar('identifier', { length: 255 }).notNull(),
    value: varchar('value', { length: 1024 }).notNull(),
    expiresAt: dt('expires_at').notNull(),
    ...timestamps(),
  },
  (t) => [index('verifications_identifier_idx').on(t.identifier)],
);

export const twoFactors = mysqlTable(
  'two_factors',
  {
    id: uuid('id').primaryKey(),
    secret: varchar('secret', { length: 255 }).notNull(),
    backupCodes: text('backup_codes').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** False while an enrolment awaits its first code. */
    verified: boolean('verified').notNull().default(true),
    /** Better Auth's 2FA lockout: consecutive wrong codes, and the end of the lock. */
    failedVerificationCount: int('failed_verification_count').notNull().default(0),
    lockedUntil: dt('locked_until'),
  },
  (t) => [index('two_factors_user_idx').on(t.userId)],
);

/** Desks that receive leads: project sales teams, the diaspora desk, marketing nurture, communications, HR. */
export const teams = mysqlTable('teams', {
  id: varchar('id', { length: 32 }).primaryKey(),
  name: varchar('name', { length: 80 }).notNull(),
  kind: mysqlEnum('kind', TEAM_KINDS).notNull(),
  /** Round-robin pointer: index into the team's members by `sort`. */
  rrCursor: int('rr_cursor').notNull().default(0),
  ...timestamps(),
});

export const teamMembers = mysqlTable(
  'team_members',
  {
    teamId: varchar('team_id', { length: 32 })
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sort: smallint('sort').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.userId] })],
);

/**
 * Req §10 audit log. Append-only: BEFORE UPDATE / BEFORE DELETE triggers reject changes
 * (drizzle/0001_views_triggers.sql). user_id NULL = system.
 */
export const auditEvents = mysqlTable(
  'audit_events',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    at: dt('at')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`),
    userId: uuid('user_id').references(() => users.id),
    action: varchar('action', { length: 64 }).notNull(),
    entity: varchar('entity', { length: 32 }).notNull(),
    entityId: varchar('entity_id', { length: 64 }).notNull(),
    before: json('before'),
    after: json('after'),
    ip: varchar('ip', { length: 45 }),
  },
  (t) => [index('audit_events_entity_idx').on(t.entity, t.entityId, t.at)],
);

/** The CRM bell. */
export const notifications = mysqlTable(
  'notifications',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 32 }).notNull(),
    title: varchar('title', { length: 255 }).notNull(),
    href: varchar('href', { length: 512 }),
    readAt: dt('read_at'),
    createdAt: createdAt(),
  },
  (t) => [index('notifications_user_idx').on(t.userId, t.readAt)],
);

/**
 * Human-readable IDs (MySQL has no sequences): GS-000135, GS-P-0802, SV-2042, RS-0001.
 * Incremented atomically with `UPDATE … SET value = LAST_INSERT_ID(value + 1)`.
 */
export const idCounters = mysqlTable('id_counters', {
  name: varchar('name', { length: 32 }).primaryKey(),
  value: bigint('value', { mode: 'number', unsigned: true }).notNull(),
});

/**
 * One row per run of a scheduled job (`/api/cron/*`, called by the cron container): when it ran, whether it finished
 * and what it did ({ sent24h, sent2h } for the visit reminders), so a job that stopped running is visible.
 */
export const cronRuns = mysqlTable(
  'cron_runs',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    job: varchar('job', { length: 48 }).notNull(),
    startedAt: dt('started_at').notNull(),
    finishedAt: dt('finished_at'),
    ok: boolean('ok').notNull().default(false),
    result: json('result'),
  },
  (t) => [index('cron_runs_job_idx').on(t.job, t.startedAt)],
);

/** App-level rate limiting (one row per key and window): public form intake, sign-in attempts and lockouts. */
export const rateLimits = mysqlTable('rate_limits', {
  key: varchar('key', { length: 191 }).primaryKey(),
  count: int('count').notNull().default(0),
  resetAt: dt('reset_at').notNull(),
});
