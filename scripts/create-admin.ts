// Creates the first Super Admin (CLAUDE.md "Staff sign-in": invite-only, no demo credentials ever). Everyone else is
// invited from the CRM (CrmReports "Invite user"). Nothing has a default password: you type it, hidden, twice.
//
//   pnpm create-admin --email you@company.et --name "Full Name"          (prompts for the password)
//   printf '%s\n' "$PASSWORD" | pnpm create-admin --email … --name … --password-stdin
//   --force   also when a Super Admin can already sign in (e.g. to recover from lost access)
//
// Production (deploy/README.md): docker compose -f deploy/docker-compose.prod.yml run --rm migrate \
//   node_modules/.bin/tsx scripts/create-admin.ts --email … --name …
// The new admin enrols two-step login at their first sign-in. The password is never printed or logged.
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { and, eq, notLike } from 'drizzle-orm';
import { audit } from '../src/server/audit.ts';
import { passwordProblem } from '../src/server/auth/password-policy.ts';
import { createStaffUser, setStaffPassword } from '../src/server/auth/staff.ts';
import * as t from '../src/server/db/schema/index.ts';
import type { Database } from '../src/server/db/types.ts';
import { connect, databaseUrl } from './lib/db.ts';

export type CreateAdminInput = { email: string; name: string; password: string; force?: boolean };

/** Creates (or, for an account that has no password yet, completes) a Super Admin. Throws with a readable message. */
export async function createAdmin(db: Database, input: CreateAdminInput): Promise<{ id: string; existing: boolean }> {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Give a valid --email.');
  if (!name) throw new Error('Give the admin’s full --name.');
  const problem = passwordProblem(input.password, { email });
  if (problem) throw new Error(`Password rejected: ${problem}`);

  const admins = await db
    .select({ id: t.users.id })
    .from(t.users)
    .innerJoin(t.accounts, and(eq(t.accounts.userId, t.users.id), eq(t.accounts.providerId, 'credential')))
    // Test accounts (@crm-test.invalid, made by the test runs with random passwords) don't count: nobody can use them.
    .where(
      and(eq(t.users.role, 'super_admin'), eq(t.users.active, true), notLike(t.users.email, '%@crm-test.invalid')),
    );
  if (admins.length && !input.force) {
    throw new Error('A Super Admin can already sign in: invite people from the CRM instead (or pass --force).');
  }

  const [existing] = await db.select({ id: t.users.id }).from(t.users).where(eq(t.users.email, email));
  let id: string;
  if (existing) {
    const [account] = await db
      .select({ id: t.accounts.id })
      .from(t.accounts)
      .where(and(eq(t.accounts.userId, existing.id), eq(t.accounts.providerId, 'credential')));
    if (account) throw new Error(`${email} already has an account with a password.`);
    // An account without a password (a pending invitation): make it the Super Admin.
    await db.transaction(async (tx) => {
      await tx
        .update(t.users)
        .set({
          name,
          role: 'super_admin',
          active: true,
          emailVerified: true,
          inviteTokenHash: null,
          inviteExpiresAt: null,
        })
        .where(eq(t.users.id, existing.id));
      await setStaffPassword(tx, existing.id, input.password);
    });
    id = existing.id;
  } else {
    id = await createStaffUser(db, { email, name, role: 'super_admin', password: input.password });
  }
  await audit(db, {
    actorId: null,
    action: 'user.created',
    entity: 'user',
    entityId: id,
    after: { email, role: 'super_admin', via: 'pnpm create-admin', force: !!input.force },
  });
  return { id, existing: !!existing };
}

// ── Command line ─────────────────────────────────────────────────────────────────

function arg(name: string): string | undefined {
  const args = process.argv.slice(2);
  const i = args.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (i < 0) return undefined;
  const a = args[i]!;
  return a.includes('=') ? a.slice(a.indexOf('=') + 1) : args[i + 1];
}
const flag = (name: string) => process.argv.slice(2).includes(`--${name}`);

function ask(question: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      // Echo nothing while the password is typed.
      (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
        if (s.startsWith(question)) process.stdout.write(question);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function readStdinLine(): Promise<string> {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data.split(/\r?\n/)[0] ?? '';
}

async function main() {
  const interactive = process.stdin.isTTY;
  const email = arg('email') ?? (interactive ? await ask('Email: ') : '');
  const name = arg('name') ?? (interactive ? await ask('Full name: ') : '');
  let password: string;
  if (flag('password-stdin')) {
    password = await readStdinLine();
  } else {
    if (!interactive) throw new Error('No terminal to type the password in: pipe it with --password-stdin.');
    password = await ask('Password (hidden): ', true);
    if ((await ask('Repeat the password: ', true)) !== password) throw new Error('The two passwords are different.');
  }
  const conn = connect(databaseUrl('dev'));
  try {
    const { existing } = await createAdmin(conn.db, { email, name, password, force: flag('force') });
    const site = (process.env.SITE_URL || 'http://localhost:3000').replace(/\/$/, '');
    console.log(
      `${existing ? 'Completed' : 'Created'} the Super Admin ${email.trim().toLowerCase()}. ` +
        `Sign in at ${site}/admin/login; two-step login is set up at the first sign-in.`,
    );
  } finally {
    await conn.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
