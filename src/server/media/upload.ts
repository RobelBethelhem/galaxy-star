// Uploads to the media volume (MEDIA_ROOT, served at /media/…; the Docker volume `media` in production): listing photos
// and floor-plan files from Website listings. The file's real type is read from its content (its first bytes, then
// sharp's decoder or the SVG text), never from its name or the browser's MIME type.
// - Photos: JPG or WebP (the design's "JPG or WebP, at least 1600 px wide"), 40 MB at most, 80 megapixels at most
//   (decompression bombs). Each one is re-encoded by sharp: turned upright by its EXIF orientation, converted to sRGB,
//   at most 2560 px on its long side, WebP; every metadata block (EXIF with GPS, XMP, IPTC, the ICC profile) is dropped.
//   The public pages serve them through next/image like the seeded photos (/media/** is an optimised local pattern).
// - Floor plans: PDF or SVG ("Replace plan (PDF or SVG)"), 10 MB at most. A PDF must start with `%PDF-`; an SVG must
//   be an `<svg>` document without scripts, event handlers, `javascript:` links, foreign objects or entity
//   declarations (refused, not cleaned); /media serves SVGs with a sandboxing Content-Security-Policy as well.
//   A plan's own drawing may also be a picture (JPG, PNG or WebP, at least 600 px wide): re-encoded like a photo, on
//   white. The website shows a picture or an SVG in place of the room diagram; a PDF is kept for staff.
// Files get a new random name each time (next/image's cache never serves an old version).
import 'server-only';
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';
import { PHOTO_MAX_BYTES, PHOTO_MIN_WIDTH, PLAN_MAX_BYTES } from '@/lib/crm/listings';

/**
 * sharp, required at run time from the app's own node_modules (Next.js's image optimiser uses the same package; the
 * standalone output has it). A static import made Turbopack add its async-module support to the browser runtime that
 * every public page loads (+1.2 KB), although no browser code uses sharp.
 */
const sharp: typeof import('sharp').default = createRequire(join(/*turbopackIgnore: true*/ process.cwd(), 'noop.js'))(
  /*turbopackIgnore: true*/ 'sharp',
);

/** A file part from a multipart request. */
export type UploadedFile = { name: string; type: string; bytes: Uint8Array };

export type FileRefusal = {
  ok: false;
  error: 'too_large' | 'wrong_type' | 'too_small' | 'unreadable';
  message: string;
};

/** Pixels a photo may have before it is decoded (a 40 MB file can claim to be gigapixels). */
const MAX_PIXELS = 80_000_000;
/** The long side of a stored photo. */
const MAX_SIDE = 2560;

const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

export function mediaRoot(): string {
  const configured = process.env.MEDIA_ROOT ?? './storage/media';
  // Runtime paths: tell the file tracer not to copy the project into the standalone output.
  return isAbsolute(configured)
    ? resolve(/*turbopackIgnore: true*/ configured)
    : resolve(/*turbopackIgnore: true*/ process.cwd(), configured);
}

const starts = (bytes: Uint8Array, magic: number[], at = 0) => magic.every((b, i) => bytes[at + i] === b);

/** JPEG (FF D8 FF) or WebP ("RIFF" … "WEBP"), by the file's first bytes. */
export function photoFormat(bytes: Uint8Array): 'jpeg' | 'webp' | null {
  if (starts(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (starts(bytes, [0x52, 0x49, 0x46, 0x46]) && starts(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'webp';
  return null;
}

export type PreparedPhoto = { ok: true; data: Buffer; width: number; height: number; sourceWidth: number };

/** Checks a photo and re-encodes it (upright, sRGB, ≤ 2560 px, WebP, no metadata). */
export async function preparePhoto(
  file: UploadedFile,
  minWidth = PHOTO_MIN_WIDTH,
): Promise<PreparedPhoto | FileRefusal> {
  const size = file.bytes.byteLength;
  if (size === 0) return { ok: false, error: 'unreadable', message: 'The file is empty.' };
  if (size > PHOTO_MAX_BYTES) {
    return { ok: false, error: 'too_large', message: `This photo is ${mb(size)}: upload one up to 40 MB.` };
  }
  const format = photoFormat(file.bytes);
  if (!format) return { ok: false, error: 'wrong_type', message: 'Upload a JPG or WebP photo.' };
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>;
  try {
    meta = await sharp(file.bytes, { limitInputPixels: MAX_PIXELS }).metadata();
  } catch {
    return { ok: false, error: 'unreadable', message: 'This photo could not be read: upload another JPG or WebP.' };
  }
  if (meta.format !== format || !meta.width || !meta.height) {
    return { ok: false, error: 'wrong_type', message: 'Upload a JPG or WebP photo.' };
  }
  if (meta.width * meta.height > MAX_PIXELS) {
    return {
      ok: false,
      error: 'too_large',
      message: 'This photo has too many pixels: upload one under 80 megapixels.',
    };
  }
  // EXIF orientations 5–8 turn the photo a quarter: its upright width is the stored height.
  const upright = (meta.orientation ?? 1) >= 5 ? meta.height : meta.width;
  if (upright < minWidth) {
    return {
      ok: false,
      error: 'too_small',
      message: `This photo is ${upright} px wide: upload one at least ${minWidth} px wide.`,
    };
  }
  try {
    const { data, info } = await sharp(file.bytes, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .toColourspace('srgb')
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    return { ok: true, data, width: info.width, height: info.height, sourceWidth: upright };
  } catch {
    return { ok: false, error: 'unreadable', message: 'This photo could not be read: upload another JPG or WebP.' };
  }
}

/** Things an SVG may not contain: it would run code, reach out, or expand entities. */
const SVG_FORBIDDEN = [
  /<\s*script\b/i,
  /<\s*foreignObject\b/i,
  /<\s*(?:iframe|embed|object)\b/i,
  /\son[a-z]+\s*=/i,
  /javascript\s*:/i,
  /<!ENTITY/i,
  // Links and references outside the drawing (only `#id` and embedded images are allowed).
  /\bhref\s*=\s*(["'])(?!\s*(?:#|data:image\/))/i,
];

/** PDF (`%PDF-`) or a clean SVG document, by the content. */
export function planKind(file: UploadedFile): 'pdf' | 'svg' | null {
  if (starts(file.bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf';
  const text = new TextDecoder('utf-8', { fatal: false }).decode(file.bytes).replace(/^﻿/, '');
  // The prolog: an XML declaration, comments and a DOCTYPE without an internal subset.
  const body = text.replace(/^\s*(?:<\?xml[^>]*\?>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE\s+svg[^[>]*>\s*)*/i, '');
  if (!/^<svg[\s>]/i.test(body) || !/<\/svg>\s*$/i.test(body)) return null;
  return SVG_FORBIDDEN.some((re) => re.test(text)) ? null : 'svg';
}

export function checkPlan(file: UploadedFile): { ok: true; kind: 'pdf' | 'svg' } | FileRefusal {
  const size = file.bytes.byteLength;
  if (size === 0) return { ok: false, error: 'unreadable', message: 'The file is empty.' };
  if (size > PLAN_MAX_BYTES) {
    return { ok: false, error: 'too_large', message: `This plan is ${mb(size)}: upload one up to 10 MB.` };
  }
  const kind = planKind(file);
  if (!kind) {
    return {
      ok: false,
      error: 'wrong_type',
      message: 'Upload the plan as a PDF or an SVG drawing (SVGs with scripts or links are refused).',
    };
  }
  return { ok: true, kind };
}

// ── A floor plan's own drawing (18 Nov 2026, at the owner's request): a picture or an SVG, shown on the website ──

/** The narrowest picture accepted as a floor plan's drawing. */
export const DRAWING_MIN_WIDTH = 600;

/** JPEG, WebP or PNG (89 "PNG" 0D 0A 1A 0A), by the file's first bytes: what a drawing's picture may be. */
export function drawingFormat(bytes: Uint8Array): 'jpeg' | 'webp' | 'png' | null {
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  return photoFormat(bytes);
}

/**
 * A drawing as a picture (JPG, PNG or WebP): checked like a photo and re-encoded: upright, laid on white (a
 * see-through PNG would be unreadable on the dark theme), sRGB, at most 2560 px on its long side, WebP, no metadata.
 */
export async function prepareDrawing(
  file: UploadedFile,
): Promise<{ ok: true; data: Buffer; width: number; height: number } | FileRefusal> {
  const size = file.bytes.byteLength;
  const unreadable: FileRefusal = {
    ok: false,
    error: 'unreadable',
    message: 'This drawing could not be read: upload another JPG, PNG or WebP.',
  };
  if (size === 0) return { ok: false, error: 'unreadable', message: 'The file is empty.' };
  if (size > PLAN_MAX_BYTES) {
    return { ok: false, error: 'too_large', message: `This drawing is ${mb(size)}: upload one up to 10 MB.` };
  }
  const format = drawingFormat(file.bytes);
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>;
  try {
    meta = await sharp(file.bytes, { limitInputPixels: MAX_PIXELS }).metadata();
  } catch {
    return unreadable;
  }
  if (!format || meta.format !== format || !meta.width || !meta.height) {
    return { ok: false, error: 'wrong_type', message: 'Upload the drawing as a JPG, PNG or WebP picture.' };
  }
  if (meta.width * meta.height > MAX_PIXELS) {
    return {
      ok: false,
      error: 'too_large',
      message: 'This drawing has too many pixels: upload one under 80 megapixels.',
    };
  }
  const upright = (meta.orientation ?? 1) >= 5 ? meta.height : meta.width;
  if (upright < DRAWING_MIN_WIDTH) {
    return {
      ok: false,
      error: 'too_small',
      message: `This drawing is ${upright} px wide: upload one at least ${DRAWING_MIN_WIDTH} px wide.`,
    };
  }
  try {
    const { data, info } = await sharp(file.bytes, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
      .rotate()
      .flatten({ background: '#ffffff' })
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .toColourspace('srgb')
      .webp({ quality: 90 })
      .toBuffer({ resolveWithObject: true });
    return { ok: true, data, width: info.width, height: info.height };
  } catch {
    return unreadable;
  }
}

/** An SVG's size from its viewBox (else its width and height), so the page keeps its box; null when it says none. */
export function svgSize(bytes: Uint8Array): { width: number; height: number } | null {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0] ?? '';
  const size = (v: string | undefined) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n > 0 && n <= 100_000 ? n : null;
  };
  const box = /\bviewBox\s*=\s*["']\s*[-+\d.]+[\s,]+[-+\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(tag);
  const width = size(box?.[1] ?? /\swidth\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i.exec(tag)?.[1]);
  const height = size(box?.[2] ?? /\sheight\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i.exec(tag)?.[1]);
  return width && height ? { width, height } : null;
}

/** A floor plan's file, ready to store: a picture or an SVG (the website shows it), or a PDF (kept for staff). */
export type PlanUpload = {
  ok: true;
  kind: 'pdf' | 'svg' | 'image';
  ext: 'pdf' | 'svg' | 'webp';
  mime: string;
  data: Uint8Array;
  width: number | null;
  height: number | null;
};

export async function preparePlanFile(file: UploadedFile): Promise<PlanUpload | FileRefusal> {
  if (drawingFormat(file.bytes)) {
    const p = await prepareDrawing(file);
    if (!p.ok) return p;
    return { ok: true, kind: 'image', ext: 'webp', mime: 'image/webp', data: p.data, width: p.width, height: p.height };
  }
  const checked = checkPlan(file);
  if (!checked.ok) {
    return checked.error === 'wrong_type'
      ? {
          ...checked,
          message:
            'Upload the plan as a picture (JPG, PNG or WebP), an SVG drawing or a PDF (SVGs with scripts or links are refused).',
        }
      : checked;
  }
  if (checked.kind === 'pdf') {
    return { ok: true, kind: 'pdf', ext: 'pdf', mime: 'application/pdf', data: file.bytes, width: null, height: null };
  }
  const size = svgSize(file.bytes);
  return {
    ok: true,
    kind: 'svg',
    ext: 'svg',
    mime: 'image/svg+xml',
    data: file.bytes,
    width: size?.width ?? null,
    height: size?.height ?? null,
  };
}

export type StoredFile = {
  id: string;
  url: string;
  pathname: string;
  bytes: number;
  /** Deletes the file again (when the database transaction fails). */
  discard: () => Promise<void>;
};

/** Writes `data` to MEDIA_ROOT/<folder>/<uuid>.<ext>. The caller inserts the media row. */
export async function storeFile(folder: string, ext: string, data: Uint8Array): Promise<StoredFile> {
  if (!/^[a-z0-9/-]+$/.test(folder) || folder.startsWith('private')) throw new Error(`storeFile: bad folder ${folder}`);
  const id = randomUUID();
  const pathname = `${folder}/${id}.${ext}`;
  const dir = join(/*turbopackIgnore: true*/ mediaRoot(), ...folder.split('/'));
  const path = join(/*turbopackIgnore: true*/ dir, `${id}.${ext}`);
  await mkdir(dir, { recursive: true });
  await writeFile(path, data, { flag: 'wx' });
  return {
    id,
    url: `/media/${pathname}`,
    pathname,
    bytes: data.byteLength,
    discard: () => unlink(path).catch(() => undefined),
  };
}

/** Deletes a stored file by its pathname (a media row's), if it is still there. */
export async function deleteStored(pathname: string): Promise<void> {
  if (!/^[a-z0-9/-]+\/[0-9a-f-]{36}\.[a-z0-9]+$/.test(pathname) || pathname.startsWith('private')) return;
  await unlink(join(/*turbopackIgnore: true*/ mediaRoot(), ...pathname.split('/'))).catch(() => undefined);
}

/** Reads a multipart body (already size-checked): its file part and its text fields. */
export async function readForm(
  body: Uint8Array,
  contentType: string,
  fileField = 'file',
): Promise<{ file: UploadedFile | null; fields: Record<string, string> }> {
  const form = await new Response(body as BodyInit, { headers: { 'content-type': contentType } }).formData();
  const fields: Record<string, string> = {};
  let file: UploadedFile | null = null;
  for (const [key, value] of form.entries()) {
    if (typeof value === 'string') fields[key] = value;
    else if (key === fileField && !file) {
      file = { name: value.name, type: value.type, bytes: new Uint8Array(await value.arrayBuffer()) };
    }
  }
  return { file, fields };
}
