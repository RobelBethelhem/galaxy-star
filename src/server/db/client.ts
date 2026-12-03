import 'server-only';
import { drizzle } from 'drizzle-orm/mysql2';
import mysql from 'mysql2/promise';
import { MYSQL_POOL_OPTIONS } from './options';
import { refusalsRollBack } from './refusals';
import * as schema from './schema';

const globalForDb = globalThis as unknown as { gsPool?: mysql.Pool };

function createPool(): mysql.Pool {
  const uri = process.env.DATABASE_URL;
  if (!uri) throw new Error('DATABASE_URL is not set (see .env.example).');
  return mysql.createPool({ uri, ...MYSQL_POOL_OPTIONS });
}

/** One pool per server process (reused across hot reloads in development). */
export const pool = globalForDb.gsPool ?? createPool();
if (process.env.NODE_ENV !== 'production') globalForDb.gsPool = pool;

/** A transaction that answers a refusal (`{ ok: false }`) is rolled back: ./refusals.ts. */
export const db = refusalsRollBack(drizzle(pool, { schema, mode: 'default' }));
export type Db = typeof db;
