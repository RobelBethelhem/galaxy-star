// Pixel comparison for `pnpm qa`: pixelmatch on two PNG screenshots (padded to the same size; the padding counts as
// different), and a side-by-side JPEG "reference | ours | diff" at a reduced scale.
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import sharp from 'sharp';

export type PixelResult = {
  width: number;
  height: number;
  referenceSize: [number, number];
  oursSize: [number, number];
  mismatchedPixels: number;
  /** Percentage of mismatched pixels, 0–100. */
  mismatchPercent: number;
  diff: PNG;
  reference: PNG;
  ours: PNG;
};

/** Pads with magenta, so a size difference shows up (and counts) in the diff. */
function pad(img: PNG, width: number, height: number): PNG {
  if (img.width === width && img.height === height) return img;
  const out = new PNG({ width, height });
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = 255;
    out.data[i + 1] = 0;
    out.data[i + 2] = 255;
    out.data[i + 3] = 255;
  }
  PNG.bitblt(img, out, 0, 0, img.width, img.height, 0, 0);
  return out;
}

export function comparePixels(referencePng: Buffer, oursPng: Buffer): PixelResult {
  const ref0 = PNG.sync.read(referencePng);
  const ours0 = PNG.sync.read(oursPng);
  const width = Math.max(ref0.width, ours0.width);
  const height = Math.max(ref0.height, ours0.height);
  const reference = pad(ref0, width, height);
  const ours = pad(ours0, width, height);
  const diff = new PNG({ width, height });
  // threshold 0.1 and anti-aliased pixels ignored (pixelmatch defaults): sub-pixel font smoothing is not a difference.
  const mismatchedPixels = pixelmatch(reference.data, ours.data, diff.data, width, height, {
    threshold: 0.1,
    alpha: 0.2,
  });
  return {
    width,
    height,
    referenceSize: [ref0.width, ref0.height],
    oursSize: [ours0.width, ours0.height],
    mismatchedPixels,
    mismatchPercent: (mismatchedPixels / (width * height)) * 100,
    diff,
    reference,
    ours,
  };
}

/** `reference | ours | diff`, separated by 12 px grey gutters, scaled to at most `maxWidth`, as JPEG. */
export async function sideBySide(result: PixelResult, file: string, maxWidth = 2400): Promise<void> {
  const { width, height } = result;
  const gap = 12;
  const total = width * 3 + gap * 2;
  const raw = (png: PNG) =>
    sharp(png.data, { raw: { width, height, channels: 4 } })
      .png()
      .toBuffer();
  const [a, b, c] = await Promise.all([raw(result.reference), raw(result.ours), raw(result.diff)]);
  const canvas = sharp({
    create: { width: total, height, channels: 3, background: { r: 128, g: 128, b: 128 } },
    limitInputPixels: false,
  }).composite([
    { input: a, left: 0, top: 0 },
    { input: b, left: width + gap, top: 0 },
    { input: c, left: (width + gap) * 2, top: 0 },
  ]);
  const composed = await canvas.png().toBuffer();
  const scale = Math.min(1, maxWidth / total);
  await sharp(composed, { limitInputPixels: false })
    .resize({ width: Math.round(total * scale) })
    .jpeg({ quality: 78, mozjpeg: true })
    .toFile(file);
}
