// The HTTP layer of POST /api/leads: same-site check, content type, body size limit, JSON or multipart parsing, client
// IP. Everything else is the service (intake.ts).
import 'server-only';
import { clientIp } from '@/server/client-ip';
import type { UploadedFile } from './cv';
import type { Database } from './db';
import { intake, type IntakeResponse } from './intake';

export { clientIp };

/** JSON bodies: forms, context and attribution fit easily. */
export const JSON_BODY_LIMIT = 32 * 1024;
/** Multipart (job application + CV): the 5 MB file plus the form data. */
export const MULTIPART_BODY_LIMIT = 6 * 1024 * 1024;

const json = (status: number, body: IntakeResponse, headers?: Record<string, string>) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

/** Rejects cross-site browser requests: the Origin must be this site (or SITE_URL). Requests without one pass. */
export function sameSite(request: Request): boolean {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return false;
  const origin = request.headers.get('origin');
  if (!origin) return true;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return false;
  }
  const allowed = new Set<string>();
  const own = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (own) allowed.add(own);
  try {
    allowed.add(new URL(request.url).host);
  } catch {
    // relative URLs never reach a route handler
  }
  if (process.env.SITE_URL) allowed.add(new URL(process.env.SITE_URL).host);
  return allowed.has(host);
}

/** This site's hosts: the request's own, the proxy's forwarded one and SITE_URL's (referrers from them are internal). */
export function siteHosts(request: Request): string[] {
  const hosts = new Set<string>();
  for (const h of [request.headers.get('x-forwarded-host'), request.headers.get('host')]) if (h) hosts.add(h);
  try {
    hosts.add(new URL(request.url).host);
  } catch {
    // relative URLs never reach a route handler
  }
  if (process.env.SITE_URL) hosts.add(new URL(process.env.SITE_URL).host);
  return [...hosts];
}

export class TooLarge extends Error {}

/** Reads the body, refusing anything over `limit` bytes (declared or actual). */
export async function readBody(request: Request, limit: number): Promise<Uint8Array> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > limit) throw new TooLarge();
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new TooLarge();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/** Handles one POST /api/leads request. */
export async function handleLeadRequest(db: Database, request: Request): Promise<Response> {
  if (!sameSite(request)) return json(403, { ok: false, error: 'forbidden_origin' });
  // Keep the header as sent: a multipart boundary is case-sensitive.
  const contentType = request.headers.get('content-type') ?? '';
  const type = contentType.toLowerCase();
  const multipart = type.startsWith('multipart/form-data');
  if (!multipart && !type.startsWith('application/json')) {
    return json(415, { ok: false, error: 'unsupported_media_type' });
  }

  let payload: unknown;
  let file: UploadedFile | null = null;
  try {
    const body = await readBody(request, multipart ? MULTIPART_BODY_LIMIT : JSON_BODY_LIMIT);
    if (multipart) {
      const form = await new Response(body as BodyInit, { headers: { 'content-type': contentType } }).formData();
      const part = form.get('payload');
      payload = typeof part === 'string' ? JSON.parse(part) : null;
      const cv = form.get('cv');
      if (cv && typeof cv !== 'string' && cv.size > 0) {
        file = { name: cv.name, type: cv.type, bytes: new Uint8Array(await cv.arrayBuffer()) };
      }
    } else {
      payload = JSON.parse(new TextDecoder().decode(body));
    }
  } catch (e) {
    if (e instanceof TooLarge) return json(413, { ok: false, error: 'too_large' });
    return json(400, { ok: false, error: 'invalid_request' });
  }

  try {
    const result = await intake(db, payload, {
      ip: clientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
      siteHosts: siteHosts(request),
      file,
    });
    return json(result.status, result.body, result.headers);
  } catch (e) {
    // e.g. the database is down before the submission's transaction starts.
    console.error('[leads] intake failed', e);
    return json(500, { ok: false, error: 'server_error' });
  }
}
