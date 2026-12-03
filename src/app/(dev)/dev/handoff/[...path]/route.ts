import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { devToolsEnabled } from '@/lib/dev-tools';

/** Serves docs/design-handoff/assets/ to the reference renderer (development only). */
const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.json': 'application/json',
};

export async function GET(_request: Request, { params }: RouteContext<'/dev/handoff/[...path]'>) {
  if (!devToolsEnabled()) return new Response('Not found', { status: 404 });
  const { path } = await params;
  // Development only; tell the file tracer not to copy the handoff into the standalone output.
  const root = join(/*turbopackIgnore: true*/ process.cwd(), 'docs', 'design-handoff');
  const file = resolve(/*turbopackIgnore: true*/ root, ...path);
  const type = TYPES[extname(file).toLowerCase()];
  if (path[0] !== 'assets' || !file.startsWith(root + sep) || !type) return new Response('Not found', { status: 404 });
  const body = await readFile(file).catch(() => null);
  if (!body) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(body), { headers: { 'Content-Type': type, 'Cache-Control': 'no-cache' } });
}
