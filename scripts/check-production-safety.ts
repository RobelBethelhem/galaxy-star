// Req §10 / acceptance criterion 13: "Production admin exposes no demo credentials". Fails (exit 1) when:
//
// Always (part of `pnpm verify`; CI runs the same):
//   1. the seed could create sign-in credentials (password, account, session or 2FA rows) or run in production;
//   2. a committed config file ships a default password or secret (.env examples, the production compose file);
//   3. the sign-in screens pre-fill anything or mention demo credentials (login autofill).
// With --db (run against the production or staging database after each deploy, deploy/README.md):
//   4. the database holds any of the seed's sample staff accounts;
//   5. a staff password is one of the well-known default passwords.
//
//   pnpm security:check            static checks
//   pnpm security:check --db       + the database in DATABASE_URL
//   … --db-only                    the database checks alone: in the production `migrate` image, which has no
//                                  config files (deploy/README.md)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyPassword } from 'better-auth/crypto';
import { and, eq, inArray } from 'drizzle-orm';
import * as t from '../src/server/db/schema/index.ts';
import type { Database } from '../src/server/db/types.ts';
import { connect, databaseUrl } from './lib/db.ts';
import { ROOT, refuseInProduction } from './lib/env.ts';
import { STAFF } from './seed-mappings.ts';

const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const rel = (file: string) => relative(ROOT, file).replaceAll('\\', '/');

function files(dir: string, test: RegExp): string[] {
  return readdirSync(join(ROOT, dir)).flatMap((name) => {
    const p = join(ROOT, dir, name);
    return statSync(p).isDirectory() ? files(rel(p), test) : test.test(name) ? [p] : [];
  });
}

/** Strips // and /* *\/ comments so explanations ("created without passwords") don't count. */
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

export function staticProblems(): string[] {
  const problems: string[] = [];

  // 1. The seed: no credentials, and it refuses production.
  for (const file of ['scripts/seed.ts', 'scripts/seed-mappings.ts']) {
    const src = code(read(file));
    if (/\bt\.(accounts|sessions|twoFactors|verifications)\b/.test(src) || /\bpassword\w*\s*:/i.test(src)) {
      problems.push(`${file} writes sign-in credentials (accounts, sessions, two-factor rows or a password)`);
    }
  }
  if (!/refuseInProduction\(/.test(code(read('scripts/seed.ts')))) {
    problems.push('scripts/seed.ts no longer calls refuseInProduction()');
  }
  const saved = process.env.APP_ENV;
  process.env.APP_ENV = 'production';
  try {
    refuseInProduction('check');
    problems.push('refuseInProduction() lets seeding run with APP_ENV=production');
  } catch {
    // refused, as it must
  } finally {
    if (saved === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = saved;
  }

  // 2. Committed configuration: secrets are generated per environment or left empty, never written down.
  const SECRETISH = /(PASSWORD|SECRET|_KEY|TOKEN)$/;
  for (const file of ['.env.example', 'deploy/.env.example']) {
    for (const line of read(file).split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=(.*)$/.exec(line);
      if (!m || !SECRETISH.test(m[1]!) || m[1]!.startsWith('NEXT_PUBLIC_')) continue;
      const value = m[2]!.trim();
      if (value !== '' && value !== '<generated>') problems.push(`${file}: ${m[1]} has a default value`);
    }
  }
  const compose = read('deploy/docker-compose.prod.yml');
  for (const m of compose.matchAll(/\$\{([A-Z0-9_]*(?:PASSWORD|SECRET|_KEY|TOKEN))(:?-)([^}]*)\}/g)) {
    if (m[3]) problems.push(`deploy/docker-compose.prod.yml: ${m[1]} defaults to a value`);
  }

  // 3. The sign-in screens: empty fields, no demo hints. (tests/e2e/crm-auth.spec.ts checks the rendered page too.)
  const screens = [...files('src/app/(crm-auth)', /\.tsx?$/), ...files('src/components/crm/auth', /\.tsx?$/)];
  for (const file of screens) {
    const src = code(readFileSync(file, 'utf8'));
    // A visible field (<input>, <Field>) with a literal value; hidden inputs carry form state ("step") and may.
    const prefilled = [...src.matchAll(/<(input|Field)\b[^>]*>/g)].some(
      ([tag]) => /\b(defaultValue|value)=["'][^"']+["']/.test(tag) && !/type=["']hidden["']/.test(tag),
    );
    if (prefilled) problems.push(`${rel(file)} pre-fills a field with a literal`);
    if (/\bdemo\b|password123|admin@|@galaxystar\.et|test@/i.test(src)) {
      problems.push(`${rel(file)} mentions demo credentials or a sample account`);
    }
  }
  return problems;
}

/** Well-known default passwords nobody may keep (plus each account's email name). */
const DEFAULT_PASSWORDS = [
  'password',
  'password123',
  'Password1!',
  'admin',
  'admin123',
  'administrator',
  'changeme',
  'changeme1234',
  'galaxystar',
  'GalaxyStar123',
  'galaxystar123',
  '123456789012',
  'welcome12345',
];

/** `only`: check these accounts' passwords only (tests; the whole table otherwise). */
export async function databaseProblems(db: Database, { only }: { only?: string[] } = {}): Promise<string[]> {
  const problems: string[] = [];
  const sampleEmails = STAFF.map((s) => s.email);
  const seeded = await db.select({ email: t.users.email }).from(t.users).where(inArray(t.users.email, sampleEmails));
  for (const { email } of seeded) problems.push(`sample staff account from the seed: ${email}`);

  const accounts = await db
    .select({ email: t.users.email, hash: t.accounts.password })
    .from(t.accounts)
    .innerJoin(t.users, eq(t.users.id, t.accounts.userId))
    .where(
      and(
        eq(t.accounts.providerId, 'credential'),
        eq(t.users.active, true),
        only ? inArray(t.users.email, only) : undefined,
      ),
    );
  for (const { email, hash } of accounts) {
    if (!hash) continue;
    const local = email.split('@')[0]!;
    for (const candidate of [...DEFAULT_PASSWORDS, local, `${local}123`, `${local}1234`]) {
      if (await verifyPassword({ hash, password: candidate })) {
        problems.push(`${email} uses a default password`);
        break;
      }
    }
  }
  return problems;
}

async function main() {
  const dbOnly = process.argv.includes('--db-only');
  const problems = dbOnly ? [] : staticProblems();
  const withDb = dbOnly || process.argv.includes('--db');
  if (withDb) {
    const conn = connect(databaseUrl('dev'));
    try {
      problems.push(...(await databaseProblems(conn.db)));
    } finally {
      await conn.close();
    }
  }
  if (problems.length) {
    console.error(`Production safety check FAILED:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(
    `Production safety check passed: no seeded credentials, no default secrets, no pre-filled sign-in` +
      (withDb ? '; the database has no sample staff and no default passwords.' : '.'),
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
