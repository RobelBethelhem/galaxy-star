// A transaction that answers a refusal writes nothing.
//
// The services answer a refusal by returning `{ ok: false, … }` from their transaction (`invalid`, `conflict`,
// `FORBIDDEN`… in src/server/leads/manage.ts). Drizzle commits a transaction whose callback returns, so what a service
// had written before it refused stayed written: a project's "Publish changes" refused for a missing unit type had
// already made the project's new sales team, written its photos and taken the launch spotlight off another project,
// while the editor said nothing was saved (found on 13 Nov 2026; the listing editor had the same fault).
//
// `refusalsRollBack` is applied to every database handle (the app's, src/server/db/client.ts; the scripts' and tests',
// scripts/lib/db.ts): a transaction whose callback resolves to an object with `ok === false` is rolled back, and the
// refusal is still the answer. So a service may check as it goes: nothing it wrote before the refusal is kept.
// - What must be kept while refusing (a failed sign-in counted, a rate limit hit) is written outside the refused
//   transaction, as src/server/auth/lockout.ts and src/server/leads/rate-limit.ts do.
// - A refusal in another shape (`{ refused: … }`, a string) is not seen by this rule: a transaction that may refuse
//   after writing answers `{ ok: false, … }` (as src/server/website/layout.ts does), or throws.
// No 'server-only' here: scripts and tests import it too.
import type { Database, Tx } from './types';

const isRefusal = (answer: unknown): boolean =>
  typeof answer === 'object' && answer !== null && (answer as { ok?: unknown }).ok === false;

/** Carries a refusal out of the transaction it rolls back. */
class RolledBack extends Error {
  constructor(readonly answer: unknown) {
    super('The transaction answered a refusal: rolled back.');
    this.name = 'RolledBack';
  }
}

type Work<T> = (tx: Tx) => Promise<T>;
type Config = Parameters<Database['transaction']>[1];

/** Makes `db.transaction` roll back when its callback answers a refusal (see the top of this file). */
export function refusalsRollBack<D extends Database>(db: D): D {
  const transaction = db.transaction.bind(db) as <T>(work: Work<T>, config?: Config) => Promise<T>;
  const guarded = async <T>(work: Work<T>, config?: Config): Promise<T> => {
    try {
      return await transaction(async (tx) => {
        const answer = await work(tx);
        if (isRefusal(answer)) throw new RolledBack(answer);
        return answer;
      }, config);
    } catch (e) {
      // Caught here, so no caller's own error handling ever sees it.
      if (e instanceof RolledBack) return e.answer as T;
      throw e;
    }
  };
  db.transaction = guarded as D['transaction'];
  return db;
}
