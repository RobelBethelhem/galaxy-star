import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, isAbsolute, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';

/** Media files in MEDIA_ROOT (uploads and the seeded samples). next/image optimises them via /_next/image. */
const TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
};

const notFound = () => new Response('Not found', { status: 404 });

export async function GET(_request: Request, { params }: RouteContext<'/media/[...path]'>) {
  const { path } = await params;
  // Private files (CVs) are only ever served by authenticated CRM routes.
  if (!path.length || path[0] === 'private') return notFound();

  const configured = process.env.MEDIA_ROOT ?? './storage/media';
  // Runtime paths: tell the file tracer not to copy the project into the standalone output.
  // resolve() also normalises an absolute MEDIA_ROOT (e.g. D:/x/media on Windows) for the containment check below.
  const root = isAbsolute(configured)
    ? resolve(/*turbopackIgnore: true*/ configured)
    : resolve(/*turbopackIgnore: true*/ process.cwd(), configured);
  const file = resolve(/*turbopackIgnore: true*/ root, ...path);
  const type = TYPES[extname(file).toLowerCase()];
  if (!file.startsWith(root + sep) || !type) return notFound();

  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return notFound();

  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
    headers: {
      'Content-Type': type,
      'Content-Length': String(info.size),
      'Cache-Control': 'public, max-age=604800',
      'X-Content-Type-Options': 'nosniff',
      // A drawing (floor plans) opened on its own runs nothing and loads nothing (uploads are checked as well).
      ...(type === 'image/svg+xml' && {
        'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
      }),
    },
  });
}
