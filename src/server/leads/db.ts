// Database types for the lead intake. The service takes the database as an argument: the route passes the app's pool
// (src/server/db/client.ts), the tests their own connection to the test database.
import 'server-only';
import { sql } from 'drizzle-orm';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import type * as schema from '@/server/db/schema';

export type Database = MySql2Database<typeof schema>;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Human-readable IDs (plan §4): leads GS-000136. */
export const ID_FORMATS = {
  lead: (n: number) => `GS-${String(n).padStart(6, '0')}`,
  /** Site visits SV-2042. */
  site_visit: (n: number) => `SV-${n}`,
  /** Reservations RS-0004. */
  reservation: (n: number) => `RS-${String(n).padStart(4, '0')}`,
  /** Website listings GS-P-0802 (Website listings' "+ New listing"). */
  listing: (n: number) => `GS-P-${String(n).padStart(4, '0')}`,
} as const;
export type CounterName = keyof typeof ID_FORMATS;

/**
 * The next value of an id_counters row: `UPDATE … SET value = LAST_INSERT_ID(value + 1)`, then `SELECT
 * LAST_INSERT_ID()` on the same connection. The row stays locked until the transaction ends, so IDs never repeat.
 */
export async function nextId(tx: Tx, name: CounterName): Promise<string> {
  const [result] = (await tx.execute(
    sql`update id_counters set value = last_insert_id(value + 1) where name = ${name}`,
  )) as unknown as [{ affectedRows: number }];
  if (result.affectedRows !== 1) throw new Error(`id_counters has no "${name}" row`);
  const [rows] = (await tx.execute(sql`select last_insert_id() as v`)) as unknown as [{ v: number | string }[]];
  return ID_FORMATS[name](Number(rows[0]!.v));
}
