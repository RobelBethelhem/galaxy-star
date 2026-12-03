// A project's GPS location (latitude, longitude): its place on the website's street map (src/lib/site/geo.ts), set in
// the CRM's Projects › Overview › "Location on the map" by clicking or dragging on the map, or typed (a pasted pair or a
// Google Maps link fills both fields). Pure and browser-safe: the editor and src/server/projects/manage.ts share it.

export type Gps = { lat: number; lng: number };

/** Ethiopia, generously: a typo (a swapped pair, a missing minus) is refused rather than kept. */
export const GPS_BOUNDS = { lat: [3, 15], lng: [33, 48] } as const;
export const GPS_HINT = 'Enter a point in Ethiopia: latitude 3 to 15, longitude 33 to 48 (e.g. 9.0108, 38.7613).';

/** Six decimals (about 10 cm), as the database keeps it. */
export const gpsValue = (n: number) => Math.round(n * 1e6) / 1e6;
export const validGps = (g: Gps) =>
  Number.isFinite(g.lat) &&
  Number.isFinite(g.lng) &&
  g.lat >= GPS_BOUNDS.lat[0] &&
  g.lat <= GPS_BOUNDS.lat[1] &&
  g.lng >= GPS_BOUNDS.lng[0] &&
  g.lng <= GPS_BOUNDS.lng[1];

/**
 * "9.0108, 38.7613" or "9.0108 38.7613" (as Google Maps copies a place), or a Google Maps link with "@9.0108,38.7613"
 * or "q=9.0108,38.7613": the pair, else null.
 */
export function parseGpsPair(text: string): Gps | null {
  const m =
    /[@=](-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/.exec(text) ??
    /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text);
  if (!m) return null;
  return { lat: Number(m[1]), lng: Number(m[2]) };
}

/** The place on Google Maps (to check the numbers). */
export const gpsHref = (g: Gps) => `https://www.google.com/maps?q=${g.lat},${g.lng}`;
