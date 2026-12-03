// CV uploads (About → Careers): PDF, DOC or DOCX up to 5 MB, stored under MEDIA_ROOT/private/cv/ and registered as a
// private `media` row. /media/[...path] refuses everything under private/; only authenticated CRM routes serve CVs.
import 'server-only';
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { extname, isAbsolute, join, resolve } from 'node:path';

export const CV_MAX_BYTES = 5 * 1024 * 1024;
export const CV_ERROR = 'Upload a PDF, DOC or DOCX file up to 5 MB.';

/** A file part from a multipart request. */
export type UploadedFile = { name: string; type: string; bytes: Uint8Array };

const KINDS = {
  pdf: { mime: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  doc: { mime: 'application/msword', magic: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] }, // OLE2
  docx: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    magic: [0x50, 0x4b, 0x03, 0x04], // ZIP
  },
} as const;
type CvKind = keyof typeof KINDS;

/** The file's kind, checked by extension and by its first bytes (the browser's MIME type is not trusted). */
export function cvKind(file: UploadedFile): CvKind | null {
  if (file.bytes.byteLength === 0 || file.bytes.byteLength > CV_MAX_BYTES) return null;
  const ext = extname(file.name).slice(1).toLowerCase();
  if (!(ext in KINDS)) return null;
  const kind = ext as CvKind;
  const { magic } = KINDS[kind];
  return magic.every((b, i) => file.bytes[i] === b) ? kind : null;
}

function mediaRoot(): string {
  const configured = process.env.MEDIA_ROOT ?? './storage/media';
  // Runtime paths: tell the file tracer not to copy the project into the standalone output.
  return isAbsolute(configured) ? configured : resolve(/*turbopackIgnore: true*/ process.cwd(), configured);
}

export type StoredCv = {
  id: string;
  url: string;
  pathname: string;
  mime: string;
  bytes: number;
  /** Deletes the file again (when the database transaction fails). */
  discard: () => Promise<void>;
};

/** Writes a validated CV to MEDIA_ROOT/private/cv/<uuid>.<ext>. The caller inserts the media row. */
export async function storeCv(file: UploadedFile, kind: CvKind): Promise<StoredCv> {
  const id = randomUUID();
  const pathname = `private/cv/${id}.${kind}`;
  const dir = join(/*turbopackIgnore: true*/ mediaRoot(), 'private', 'cv');
  const path = join(/*turbopackIgnore: true*/ dir, `${id}.${kind}`);
  await mkdir(dir, { recursive: true });
  await writeFile(path, file.bytes, { flag: 'wx' });
  return {
    id,
    url: `/media/${pathname}`,
    pathname,
    mime: KINDS[kind].mime,
    bytes: file.bytes.byteLength,
    discard: () => unlink(path).catch(() => undefined),
  };
}
