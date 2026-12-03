// Starts the production build exactly as the Docker image runs it: the standalone server (`node server.js`).
// Used by `pnpm start` and the performance scripts.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { ROOT, loadEnv } from './env.ts';
import { isAbsolute, join, resolve } from 'node:path';

export { ROOT };
// NEXT_DIST_DIR (as in next.config.ts) builds and serves from another directory, e.g. while someone else's `pnpm start`
// holds .next/standalone open on Windows.
const DIST = process.env.NEXT_DIST_DIR || '.next';
const STANDALONE = join(ROOT, DIST, 'standalone');

/** Copies the static assets next to server.js, as the Dockerfile does. */
function prepareStandalone(): void {
  if (!existsSync(join(STANDALONE, 'server.js'))) {
    throw new Error(`No production build found (${DIST}/standalone/server.js). Run "pnpm build" first.`);
  }
  for (const [from, to] of [
    [join(ROOT, DIST, 'static'), join(STANDALONE, DIST, 'static')],
    [join(ROOT, 'public'), join(STANDALONE, 'public')],
  ] as const) {
    rmSync(to, { recursive: true, force: true });
    if (existsSync(from)) cpSync(from, to, { recursive: true });
  }
}

export type RunningServer = { origin: string; stop: () => Promise<void> };

export async function startServer({ port, quiet = true }: { port: number; quiet?: boolean }): Promise<RunningServer> {
  loadEnv();
  prepareStandalone();
  const mediaRoot = process.env.MEDIA_ROOT ?? './storage/media';
  // The email outbox (no RESEND_API_KEY outside production): storage/mail in the repo, as in development, not under
  // the standalone folder server.js runs in.
  const mailOutbox = process.env.MAIL_OUTBOX || './storage/mail';
  const child = spawn(process.execPath, ['server.js'], {
    cwd: STANDALONE,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      // Not 127.0.0.1: Next.js normalises middleware URLs to "localhost", and a different bind host makes
      // next-intl's internal rewrite (/ → /en) look external, which loops. (Docker binds 0.0.0.0, unaffected.)
      HOSTNAME: 'localhost',
      // server.js changes into .next/standalone, so relative paths must be resolved from the repo root first.
      MEDIA_ROOT: isAbsolute(mediaRoot) ? mediaRoot : resolve(ROOT, mediaRoot),
      MAIL_OUTBOX: isAbsolute(mailOutbox) ? mailOutbox : resolve(ROOT, mailOutbox),
    },
    stdio: quiet ? ['ignore', 'ignore', 'inherit'] : 'inherit',
  });
  const origin = `http://localhost:${port}`;
  const exited = new Promise<void>((done) => child.once('exit', () => done()));

  const deadline = Date.now() + 60_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server.js exited with code ${child.exitCode}`);
    try {
      const res = await fetch(`${origin}/robots.txt`);
      if (res.ok) break;
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) {
      child.kill();
      throw new Error(`server did not start on ${origin} within 60 s`);
    }
    await new Promise((r) => setTimeout(r, 300));
  }

  return {
    origin,
    stop: async () => {
      if (child.exitCode === null) child.kill();
      await exited;
    },
  };
}
