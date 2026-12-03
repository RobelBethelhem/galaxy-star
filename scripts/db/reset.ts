// `pnpm db:reset [--test]`: drops everything, applies the migrations and loads the seed. Development and tests only.
//
// The dev database keeps the staff accounts people made themselves (`pnpm create-admin`, accepted invitations): every
// user with a password who is not a test account (@crm-test.invalid), with their password and two-step login. Without
// this, each reset after a test run would delete the owner's own sign-in. `--all` drops them too.
//
// They are written to storage/db-reset-kept-staff.json (git-ignored) before anything is dropped, and the file is
// deleted once they are back: a reset that dies half-way (MySQL restarting, a native crash) used to lose them, since
// they were only in memory. The next reset finds the file and restores them.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type mysql from 'mysql2/promise';
import { ROOT, refuseInProduction } from '../lib/env.ts';
import { connect, databaseUrl, dropEverything, runMigrations, type Connection } from '../lib/db.ts';
import { seed } from '../seed.ts';

type Row = Record<string, unknown>;
type KeptStaff = { users: Row[]; accounts: Row[]; twoFactors: Row[] };

const TEST_EMAIL = '%@crm-test.invalid';

async function tableExists(conn: Connection, name: string): Promise<boolean> {
  const [rows] = await conn.pool.query<mysql.RowDataPacket[]>(
    'SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [name],
  );
  return rows.length > 0;
}

async function keepStaff(conn: Connection): Promise<KeptStaff> {
  const none = { users: [], accounts: [], twoFactors: [] };
  if (!(await tableExists(conn, 'users')) || !(await tableExists(conn, 'accounts'))) return none;
  const [users] = await conn.pool.query<mysql.RowDataPacket[]>(
    `SELECT u.* FROM users u
     WHERE u.email NOT LIKE ? AND EXISTS (
       SELECT 1 FROM accounts a WHERE a.user_id = u.id AND a.provider_id = 'credential' AND a.password IS NOT NULL)`,
    [TEST_EMAIL],
  );
  if (!users.length) return none;
  const ids = users.map((u) => u.id as string);
  const [accounts] = await conn.pool.query<mysql.RowDataPacket[]>('SELECT * FROM accounts WHERE user_id IN (?)', [ids]);
  const twoFactors = (await tableExists(conn, 'two_factors'))
    ? (await conn.pool.query<mysql.RowDataPacket[]>('SELECT * FROM two_factors WHERE user_id IN (?)', [ids]))[0]
    : [];
  return { users, accounts, twoFactors };
}

/** Inserts the rows' columns that still exist in the (freshly migrated) table. */
async function insertRows(c: mysql.PoolConnection, table: string, rows: Row[]): Promise<void> {
  if (!rows.length) return;
  const [cols] = await c.query<mysql.RowDataPacket[]>(
    'SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [table],
  );
  const known = new Set(cols.map((col) => col.name as string));
  for (const row of rows) {
    const keys = Object.keys(row).filter((k) => known.has(k));
    await c.query(`INSERT INTO \`${table}\` (${keys.map((k) => `\`${k}\``).join(', ')}) VALUES (?)`, [
      keys.map((k) => row[k]),
    ]);
  }
}

async function restoreStaff(conn: Connection, kept: KeptStaff): Promise<string[]> {
  const restored: string[] = [];
  if (!kept.users.length) return restored;
  const c = await conn.pool.getConnection();
  try {
    await c.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const user of kept.users) {
      const [clash] = await c.query<mysql.RowDataPacket[]>('SELECT id FROM users WHERE id = ? OR email = ?', [
        user.id,
        user.email,
      ]);
      const own = (rows: Row[]) => rows.filter((r) => r.user_id === user.id);
      if (clash.length) {
        // The seed has this person (e.g. a sample staff member who was given a password): keep their sign-in.
        if (clash.length !== 1 || clash[0]!.id !== user.id) {
          console.warn(`Not kept: ${String(user.email)} (the seed has another account with this email).`);
          continue;
        }
        await c.query('DELETE FROM accounts WHERE user_id = ?', [user.id]);
        await c.query(
          'UPDATE users SET role = ?, active = ?, email_verified = ?, two_factor_enabled = ? WHERE id = ?',
          [user.role, user.active, user.email_verified, user.two_factor_enabled, user.id],
        );
      } else {
        await insertRows(c, 'users', [user]);
      }
      await insertRows(c, 'accounts', own(kept.accounts));
      await insertRows(c, 'two_factors', own(kept.twoFactors));
      restored.push(String(user.email));
    }
  } finally {
    await c.query('SET FOREIGN_KEY_CHECKS = 1');
    c.release();
  }
  return restored;
}

const KEPT_FILE = join(ROOT, 'storage', 'db-reset-kept-staff.json');

/** The staff kept now, plus any a reset that died before restoring them left in KEPT_FILE (those rows win). */
function withUnfinished(kept: KeptStaff): KeptStaff {
  if (!existsSync(KEPT_FILE)) return kept;
  const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  const left = JSON.parse(readFileSync(KEPT_FILE, 'utf8'), (_k, v: unknown) =>
    typeof v === 'string' && ISO.test(v) ? new Date(v) : v,
  ) as KeptStaff;
  const ids = new Set(left.users.map((u) => u.id));
  const others = (rows: Row[]) => rows.filter((r) => !ids.has(r.user_id ?? r.id));
  console.log(`Restoring the staff a reset that didn't finish left in ${KEPT_FILE}.`);
  return {
    users: [...left.users, ...kept.users.filter((u) => !ids.has(u.id))],
    accounts: [...left.accounts, ...others(kept.accounts)],
    twoFactors: [...left.twoFactors, ...others(kept.twoFactors)],
  };
}

refuseInProduction('reset the database');
const target = process.argv.includes('--test') ? 'test' : 'dev';
const conn = connect(databaseUrl(target));
try {
  const keep = target === 'dev' && !process.argv.includes('--all');
  const kept = keep ? withUnfinished(await keepStaff(conn)) : null;
  if (kept?.users.length) {
    mkdirSync(dirname(KEPT_FILE), { recursive: true });
    // DATETIME values are Dates: written as ISO strings, revived as Dates by withUnfinished.
    writeFileSync(KEPT_FILE, JSON.stringify(kept));
  }
  await dropEverything(conn);
  await runMigrations(conn);
  const summary = await seed(conn);
  const restored = kept ? await restoreStaff(conn, kept) : [];
  if (kept?.users.length) rmSync(KEPT_FILE, { force: true });
  console.log(`Database reset (${target}).`, summary);
  if (restored.length) console.log(`Kept staff sign-ins: ${restored.join(', ')} (\`--all\` drops them).`);
} finally {
  await conn.close();
}
