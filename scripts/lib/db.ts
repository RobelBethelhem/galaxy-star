// Database connections for scripts and tests (the app uses src/server/db/client.ts, which is server-only).
import { drizzle } from 'drizzle-orm/mysql2';
import { migrate } from 'drizzle-orm/mysql2/migrator';
import mysql from 'mysql2/promise';
import { join } from 'node:path';
import { MYSQL_POOL_OPTIONS } from '../../src/server/db/options.ts';
import { refusalsRollBack } from '../../src/server/db/refusals.ts';
import * as schema from '../../src/server/db/schema/index.ts';
import { ROOT, loadEnv } from './env.ts';

export type Target = 'dev' | 'test';

/**
 * DATABASE_URL, or DATABASE_URL_TEST for the test database. TEST_DB_NAME swaps the test database's name (same server and
 * user), so two people can run the database tests at once, each on a database of their own (create it first and grant
 * the app user on it; see docs/porting.md "Environment notes").
 */
export function databaseUrl(target: Target): string {
  loadEnv();
  const key = target === 'test' ? 'DATABASE_URL_TEST' : 'DATABASE_URL';
  const url = process.env[key];
  if (!url) throw new Error(`${key} is not set. Run \`pnpm env:init\` (see .env.example).`);
  const name = target === 'test' ? process.env.TEST_DB_NAME : undefined;
  if (!name) return url;
  if (!/^galaxy_star_test_[a-z0-9_]+$/.test(name)) throw new Error('TEST_DB_NAME must start with galaxy_star_test_.');
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

export function connect(url: string) {
  const pool = mysql.createPool({ uri: url, ...MYSQL_POOL_OPTIONS });
  // As the app's handle: a transaction that answers a refusal is rolled back (src/server/db/refusals.ts).
  const db = refusalsRollBack(drizzle(pool, { schema, mode: 'default' }));
  return { pool, db, close: () => pool.end() };
}
export type Connection = ReturnType<typeof connect>;

/** Applies the committed SQL migrations in drizzle/ (the same step the production `migrate` service runs). */
export async function runMigrations(conn: Connection): Promise<void> {
  await migrate(conn.db, { migrationsFolder: join(ROOT, 'drizzle') });
}

/** Drops every view and table in the connected database (development and tests only). */
export async function dropEverything(conn: Connection): Promise<void> {
  const [rows] = await conn.pool.query<mysql.RowDataPacket[]>(
    `SELECT TABLE_NAME AS name, TABLE_TYPE AS type FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()`,
  );
  const c = await conn.pool.getConnection();
  try {
    await c.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const { name, type } of rows) {
      await c.query(`DROP ${type === 'VIEW' ? 'VIEW' : 'TABLE'} IF EXISTS \`${String(name).replaceAll('`', '')}\``);
    }
  } finally {
    await c.query('SET FOREIGN_KEY_CHECKS = 1');
    c.release();
  }
}
