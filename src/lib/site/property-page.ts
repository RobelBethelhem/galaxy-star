// The property page (Property.dc.html, `/properties/[id]`): the shape of one listing's page and the rules that word it
// (`renderVals()`: `u`, `units`, `planTabs`, `fmt`, the related cards). Pure and client-safe; the data comes from MySQL
// through src/server/queries/property.ts, and tests/unit/property-page.test.ts covers the rules.
import type { UnitStatus } from '@/server/db/schema/_shared';
import type { LoanTerms } from '@/lib/loan';
import type { MapPlace } from './geo';
import { bedsText, isCommercial, type UnitCategory } from './listing-text';
import type { PlanDrawing, PlanRoom } from './property-search';

export type { PlanRoom };

/** One floor plan of a unit type: the type's single plan, or one floor of a villa/townhouse. */
export type UnitPlan = {
  label: string;
  floorPlanId: string;
  m2: number;
  rooms: PlanRoom[];
  /** Its own drawing, shown in place of the room diagram. */
  drawing: PlanDrawing | null;
};

/**
 * One choice of the "Choose a unit type" picker (and, for apartments, of the floor-plan tabs): a unit type of the
 * listing's project, with the facts of one of its units (the listing's own for its type; else the published listing
 * of that type, else an available unit of it).
 */
export type PropertyUnit = {
  /** unit_types.label: "3 bed", "Penthouse" */
  name: string;
  /** "3", "Studio" (no bedrooms), "Open plan" (commercial) */
  beds: string;
  /** "2"; "—" when not recorded */
  baths: string;
  m2: number;
  /** "12 of 18", "15–16 of 18" (a duplex); null when the unit has no floor (villas, unrecorded) */
  floor: string | null;
  /** Whole ETB; null when the listing hides its price */
  price: number | null;
  /** Sold on the project's payment plan (the "or ETB … / month on the 24-month plan" line) */
  plan: boolean;
  /** The type's availability, from units.status (unit_type_availability) */
  status: UnitStatus;
  /** One plan (apartments) or one per floor (villas and townhouses) */
  plans: UnitPlan[];
};

export type PropertyPhoto = {
  url: string;
  width: number | null;
  height: number | null;
  /** The gallery's label ("Living room", listing_images.caption); '' when none is stored */
  caption: string;
  /** The label, else the media's alt text; '' when neither exists */
  alt: string;
  objectPosition: string;
};

export type RelatedCard = {
  id: string;
  name: string;
  image: { url: string; width: number | null; height: number | null } | null;
  alt: string;
  objectPosition: string;
  status: UnitStatus;
  /** "5 bed · 296 m² · Off-plan Q1 2027" */
  facts: string;
  /** "ETB 58.5M", or "Price on request" */
  price: string;
  /** English route: the listing's page, or Home's contact for a reserved home (the design's "Join the waitlist") */
  href: string;
  link: string;
};

export type AmenityTile = { icon: string; label: string };

/** The Location section: the street map at the project's place, and the nearby places with their drive times. */
export type PropertyMap = {
  description: string;
  place: MapPlace;
  places: { label: string }[];
};

/** Everything one listing's page shows (one locale). */
export type PropertyPageData = {
  id: string;
  /** The building or collection ("Bole Sky Penthouse"), else the project's name: h1, breadcrumb, map label */
  name: string;
  /** "3 bed apartment" */
  unitName: string;
  area: string;
  areaSlug: string;
  /** "Apartment", "Duplex" */
  type: string;
  /** "Tower B", or null */
  building: string | null;
  /** The listing's own unit (units.status) */
  status: UnitStatus;
  /** "Ready to move", "Off-plan · Q1 2027" */
  completion: string;
  ready: boolean;
  photos: PropertyPhoto[];
  units: PropertyUnit[];
  /** The listing's own unit type in `units` */
  unitIndex: number;
  parking: string | null;
  overview: string;
  amenities: AmenityTile[];
  /** "Bole, near Edna Mall · Addis Ababa" */
  address: string;
  map: PropertyMap | null;
  brochureTitle: string;
  /** "Matched to Tower B" (the building, else the project) */
  permitMatch: string;
  related: RelatedCard[];
  /**
   * The listing's loan terms when the home can be bought with a loan (Website listings' switch, with its three terms
   * set) and is available: the page then shows its loan calculator. Null otherwise.
   */
  loan: LoanTerms | null;
  /** For the page's metadata */
  description: string;
  /**
   * The page's title, description and link-preview photo (Website listings' Visibility & SEO: the listing's own, else
   * derived; src/lib/site/listing-seo.ts).
   */
  seo: {
    title: string;
    description: string;
    image: { url: string; width: number | null; height: number | null; alt: string } | null;
  };
};

/** Property.dc.html `fmt`: 21400000 → "ETB 21,400,000". */
export const etbFull = (etb: number): string => `ETB ${etb.toLocaleString('en-US')}`;

/** Property.dc.html `x.short`: 21400000 → "21.4M". */
export const etbMillions = (etb: number): string => `${(etb / 1e6).toFixed(1)}M`;

/** Property.dc.html `u.monthly`: the 24-month plan's instalment (30 % down, the rest over 24 months), whole ETB. */
export const monthlyEtb = (etb: number): number => Math.round((etb * 0.7) / 24);

/** "ETB 21,400,000", or "Price on request" when the price is hidden. */
export const priceFull = (u: Pick<PropertyUnit, 'price'>): string =>
  u.price === null ? 'Price on request' : etbFull(u.price);

/** The unit card's "168 m² · ETB 21.4M" (or "168 m² · Price on request"). */
export const unitCardLine = (u: Pick<PropertyUnit, 'm2' | 'price'>): string =>
  `${u.m2} m² · ${u.price === null ? 'Price on request' : `ETB ${etbMillions(u.price)}`}`;

/**
 * "Indicative floor plan of the 3 bed unit, 168 square metres" (the unit's size); a villa's floor: "… of the 4 bed
 * villa unit, ground floor, 160 square metres" (the floor's rooms).
 */
export function planAria(unit: Pick<PropertyUnit, 'name' | 'm2'>, plan: UnitPlan, floors: boolean): string {
  const where = floors ? `, ${plan.label.toLowerCase()}` : '';
  return `Indicative floor plan of the ${unit.name} unit${where}, ${floors ? plan.m2 : unit.m2} square metres`;
}

/** Key fact "Bedrooms": "3", "Studio", "Open plan". */
export function bedsFact(category: UnitCategory, bedrooms: number | null): string {
  if (isCommercial(category) || !bedrooms) return bedsText(category, bedrooms);
  return String(bedrooms);
}

/**
 * Key fact "Floor": "12 of 18". A duplex spans its floor and the next ("15–16 of 18", as GS-P-0150's description
 * says: "on floors 15–16").
 */
export function floorText(floor: number | null, unitTypeLabel: string, projectFloors: number | null): string | null {
  if (floor === null) return null;
  const levels = /duplex/i.test(unitTypeLabel) ? `${floor}–${floor + 1}` : String(floor);
  return projectFloors ? `${levels} of ${projectFloors}` : levels;
}

/** A unit type's availability badge: Available while any unit is available, else Reserved while any is, else Sold. */
export function typeStatus(a: { available: number; reserved: number }): UnitStatus {
  return a.available > 0 ? 'available' : a.reserved > 0 ? 'reserved' : 'sold';
}

// ── Related properties & projects ───────────────────────────────────────────────────────────────────────────────
export type RelatedCandidate = {
  id: string;
  projectId: string;
  name: string;
  area: string;
  category: UnitCategory;
  status: UnitStatus;
  featured: boolean;
  order: number;
};

/**
 * "You may also like": up to `limit` other homes (offices and shops for a commercial listing), never sold ones, one
 * per property, and none of this property's own (its other unit types are in the picker). Ranked by the same area
 * (+2), the same type (+1) and being featured by marketing (+1, `featured_on_home`), then the listings' order.
 * For GS-P-0142 this gives the design's three: Bole Sky Penthouse, Sarbet Heights, CMC Garden Villas.
 */
export function relatedListings<T extends RelatedCandidate>(current: RelatedCandidate, all: T[], limit = 3): T[] {
  const property = (l: RelatedCandidate) => `${l.projectId}|${l.name}`;
  const score = (l: RelatedCandidate) =>
    (l.area === current.area ? 2 : 0) + (l.category === current.category ? 1 : 0) + (l.featured ? 1 : 0);
  const ranked = all
    .filter(
      (l) =>
        l.id !== current.id &&
        l.status !== 'sold' &&
        property(l) !== property(current) &&
        isCommercial(l.category) === isCommercial(current.category),
    )
    .sort((a, b) => score(b) - score(a) || a.order - b.order);
  const seen = new Set<string>();
  const out: T[] = [];
  for (const l of ranked) {
    if (seen.has(property(l))) continue;
    seen.add(property(l));
    out.push(l);
    if (out.length === limit) break;
  }
  return out;
}

/** The related card's line: "5 bed · 296 m² · Off-plan Q1 2027" (the design drops the completion's "·"). */
export function relatedFacts(category: UnitCategory, bedrooms: number | null, m2: number, completion: string): string {
  return `${bedsText(category, bedrooms)} · ${m2} m² · ${completion.replace(/^Off-plan · /, 'Off-plan ')}`;
}

/** An amenity's icon from its name (projects without amenity details): AMENITY_ICONS keys, else a check mark. */
export function amenityIconFor(name: string): string {
  const n = name.toLowerCase();
  if (/secur|cctv/.test(n)) return 'shield';
  if (/power|generator/.test(n)) return 'bolt';
  if (/lift/.test(n)) return 'lift';
  if (/parking|garage/.test(n)) return 'parking';
  if (/gym/.test(n)) return 'gym';
  if (/terrace|rooftop/.test(n)) return 'sun';
  if (/water/.test(n)) return 'drop';
  if (/play/.test(n)) return 'person';
  return 'check';
}
