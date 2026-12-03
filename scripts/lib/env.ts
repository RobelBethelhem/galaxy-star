// Environment for scripts: loads .env like Next.js does in development (never overriding variables already set).
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const ROOT = join(import.meta.dirname, '..', '..');

export function loadEnv(): void {
  const file = join(ROOT, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

/** Seeding and resetting are for development, tests and staging only (CLAUDE.md: no demo data in production). */
export function refuseInProduction(action: string): void {
  if (process.env.APP_ENV === 'production') {
    throw new Error(`Refusing to ${action}: APP_ENV=production. Seed data and resets never run in production.`);
  }
}
