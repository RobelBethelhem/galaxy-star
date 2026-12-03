// `pnpm cron:local [origin] [--every=60]`: the production `cron` container's schedule (deploy/README.md), run against a
// local server, so scheduled articles go live, unanswered leads escalate and visit reminders go out on a dev or demo
// machine too. Each job is a `POST /api/cron/<job>` with `Authorization: Bearer $CRON_SECRET` (.env), as in production.
//
//   pnpm cron:local                                  → http://localhost:3000, production intervals
//   pnpm cron:local http://localhost:3100 --every=60 → every job once a minute (a demo: a scheduled article appears
//                                                       within a minute of its time)
//
// Development and demos only: production has the cron container.
import { loadEnv, refuseInProduction } from './lib/env.ts';

const JOBS: [job: string, minutes: number][] = [
  ['escalate', 5],
  ['publish-articles', 5],
  ['visit-reminders', 15],
  ['reservation-expiry', 15],
  ['site-update-emails', 15],
  ['send-brief', 15],
  ['cleanup', 24 * 60],
];

loadEnv();
refuseInProduction('run the local cron');
const secret = process.env.CRON_SECRET;
if (!secret) throw new Error('CRON_SECRET is not set: run `pnpm env:init`.');

const args = process.argv.slice(2);
const origin = (args.find((a) => !a.startsWith('--')) ?? 'http://localhost:3000').replace(/\/$/, '');
const every = Number(args.find((a) => a.startsWith('--every='))?.slice(8) ?? 0);

const last = new Map<string, number>();
const time = () => new Date().toTimeString().slice(0, 8);

async function run(job: string) {
  try {
    const res = await fetch(`${origin}/api/cron/${job}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(120_000),
    });
    const body = (await res.text()).replace(/\s+/g, ' ').slice(0, 160);
    console.log(`${time()}  ${job.padEnd(20)} ${res.status}  ${body}`);
  } catch (e) {
    console.log(`${time()}  ${job.padEnd(20)} failed: ${(e as Error).message}`);
  }
}

console.log(
  `Local cron → ${origin} (${every ? `every job each ${every} s` : 'production intervals'}). Ctrl+C to stop.`,
);
for (;;) {
  const now = Date.now();
  for (const [job, minutes] of JOBS) {
    const interval = (every || minutes * 60) * 1000;
    if (now - (last.get(job) ?? 0) >= interval) {
      last.set(job, now);
      await run(job);
    }
  }
  await new Promise((r) => setTimeout(r, 5_000));
}
