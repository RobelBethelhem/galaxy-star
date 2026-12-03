/** mysql2 settings shared by the app and the scripts: utf8mb4 (Amharic), UTC, exact big numbers. */
export const MYSQL_POOL_OPTIONS = {
  charset: 'utf8mb4_unicode_ci',
  timezone: 'Z',
  supportBigNumbers: true,
  connectionLimit: 10,
} as const;
