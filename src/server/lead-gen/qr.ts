// QR codes for tracked links (docs/lead-attribution.md §4), generated on the server with `qrcode` (already the
// authenticator setup's QR library), so no QR code reaches any public page's JavaScript.
import 'server-only';
import QRCode from 'qrcode';

/** The longest text a QR code here encodes (a short link is ~40 characters, a full UTM link up to ~300). */
export const QR_MAX = 1024;

/** An SVG for print: dark modules on white, a 4-module quiet zone (the standard), scalable. */
export function qrSvg(text: string): Promise<string> {
  return QRCode.toString(text, {
    type: 'svg',
    margin: 4,
    errorCorrectionLevel: 'M',
    color: { dark: '#0A0F24', light: '#FFFFFF' },
  });
}

/** The modules for the builder's preview (the design's `.qr` grid of `<i>` cells): its size and a "1"/"0" string. */
export function qrModules(text: string): { size: number; cells: string } {
  const code = QRCode.create(text, { errorCorrectionLevel: 'L' });
  const { size, data } = code.modules;
  let cells = '';
  for (let i = 0; i < size * size; i++) cells += data[i] ? '1' : '0';
  return { size, cells };
}

/** "qr-tiktok-bio.svg". */
export const qrFilename = (code: string) => `qr-${code.replace(/[^a-z0-9_-]/g, '')}.svg`;
