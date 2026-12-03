/**
 * The visitor's IP. Caddy sets X-Real-IP to the client address (deploy/Caddyfile); without it, the last
 * X-Forwarded-For entry is the one added by the nearest proxy (Next.js adds it in development).
 */
export function clientIp(headers: Headers): string {
  const real = headers.get('x-real-ip')?.trim();
  if (real) return real.slice(0, 45);
  const forwarded = headers
    .get('x-forwarded-for')
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return forwarded?.at(-1)?.slice(0, 45) ?? 'unknown';
}
