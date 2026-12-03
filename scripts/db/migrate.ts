// `pnpm db:migrate [--test]`: applies the committed migrations in drizzle/.
import { connect, databaseUrl, runMigrations } from '../lib/db.ts';

const conn = connect(databaseUrl(process.argv.includes('--test') ? 'test' : 'dev'));
try {
  await runMigrations(conn);
  console.log('Migrations applied.');
} finally {
  await conn.close();
}
