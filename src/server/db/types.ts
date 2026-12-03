// Database handle types for services that take the database as an argument (the app passes its pool from ./client,
// scripts and tests their own connection). Types only: importable from scripts and Playwright helpers too.
import type { MySql2Database } from 'drizzle-orm/mysql2';
import type * as schema from './schema';

export type Database = MySql2Database<typeof schema>;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
/** Either the database or an open transaction. */
export type DbOrTx = Database | Tx;
