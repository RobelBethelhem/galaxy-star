// Where a project is on the website's street map (MapLibre + OpenFreeMap: src/components/site/street-map.tsx). A
// project's own GPS location (`projects.lat/lng`, set in the CRM's Projects › Overview › "Location on the map") is
// exact; a project without one is shown at its area's centre, marked approximate, until staff set it. Homes are at
// their project's location. Pure and client-safe.

export type GeoPoint = { lat: number; lng: number };
/** A place on the map; `approx`: its area's centre (the project has no GPS location yet). */
export type MapPlace = GeoPoint & { approx: boolean };

/**
 * The areas' centres, from OpenStreetMap (Nominatim, 8 Nov 2026; © OpenStreetMap contributors): the suburb's point
 * where OpenStreetMap has one; Old Airport and Summit have none, so a named place there (the "Old Airport" pharmacy
 * on South Africa Street; the Summit–Salitemihret road). Only for projects without their own GPS location.
 */
export const AREA_CENTRES: Record<string, GeoPoint> = {
  bole: { lat: 8.98672, lng: 38.79339 },
  kazanchis: { lat: 9.01593, lng: 38.77122 },
  sarbet: { lat: 8.99541, lng: 38.73771 },
  lebu: { lat: 8.96114, lng: 38.72542 },
  'old airport': { lat: 8.99636, lng: 38.73002 },
  megenagna: { lat: 9.01961, lng: 38.80167 },
  ayat: { lat: 9.03457, lng: 38.84605 },
  cmc: { lat: 9.01977, lng: 38.84757 },
  summit: { lat: 9.01098, lng: 38.8397 },
  gerji: { lat: 8.99538, lng: 38.80948 },
};

/** Addis Ababa's centre (Meskel Square): the map's view before it knows its places. */
export const ADDIS: GeoPoint = { lat: 9.0108, lng: 38.7613 };

export const areaCentre = (area: string): GeoPoint | null => AREA_CENTRES[area.trim().toLowerCase()] ?? null;

/**
 * A project's place on the map: its own GPS location; else its site's point (Sites & locations in the CRM: the place
 * is then approximate); else its area's centre when the area is one of the ten named above (a project with no site);
 * else null (not on the map).
 */
export function placeOf(p: {
  lat: number | string | null;
  lng: number | string | null;
  area: string;
  siteLat?: number | string | null;
  siteLng?: number | string | null;
}): MapPlace | null {
  const point = (a: number | string | null | undefined, b: number | string | null | undefined) => {
    if (a === null || a === undefined || b === null || b === undefined) return null;
    const lat = Number(a);
    const lng = Number(b);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  };
  const own = point(p.lat, p.lng);
  if (own) return { ...own, approx: false };
  const site = point(p.siteLat, p.siteLng);
  if (site) return { ...site, approx: true };
  const c = areaCentre(p.area);
  return c ? { ...c, approx: true } : null;
}

/** The map's note when a pin is at its area's centre (a list of pins; one place). */
export const APPROX_NOTE = 'Some pins show their area’s centre, not the exact plot';
export const APPROX_PLACE = 'Approximate location: the area’s centre';
