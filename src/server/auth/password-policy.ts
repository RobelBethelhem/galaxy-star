// The staff password rules, shared by the invitation, reset and create-admin flows (Better Auth enforces the same
// length limits on its own endpoints). No `server-only`: pure, used by scripts too.

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

/** Passwords that are too common to accept whatever their length (lower-cased, compared without spaces). */
const COMMON = new Set([
  'password1234',
  'password12345',
  'passwordpassword',
  '123456789012',
  '1234567890123',
  'qwertyuiop12',
  'qwertyuiopas',
  'galaxystar123',
  'galaxystar2026',
  'changeme1234',
  'administrator',
  'admin1234567',
  'letmein12345',
  'welcome12345',
]);

/** A message for the person setting the password, or null when it is acceptable. */
export function passwordProblem(password: string, context: { email?: string; name?: string } = {}): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  const flat = password.toLowerCase().replace(/\s+/g, '');
  if (COMMON.has(flat) || /^(.)\1+$/.test(flat)) return 'This password is too easy to guess. Choose another.';
  const local = context.email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && flat.includes(local)) return "Don't use your email address in your password.";
  return null;
}
