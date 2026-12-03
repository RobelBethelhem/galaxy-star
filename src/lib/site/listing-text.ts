// How the website words a listing (Main.dc.html `homes`, Properties.dc.html `bedsTxt`/`stMap`): shared by the Home
// gallery and calculator, and by the Properties and Property pages. Client-safe (no database imports).
import type { ProjectStatus, UnitStatus } from '@/server/db/schema/_shared';

export type UnitCategory = 'apartment' | 'villa' | 'townhouse' | 'penthouse' | 'studio' | 'office' | 'retail';

/** The listing's type as the cards name it (Properties.dc.html `CATS`, singular). */
export const CATEGORY_LABEL: Record<UnitCategory, string> = {
  apartment: 'Apartment',
  villa: 'Villa',
  townhouse: 'Townhouse',
  penthouse: 'Penthouse',
  studio: 'Studio',
  office: 'Office',
  retail: 'Retail',
};

/** Offices and shops: "Open plan", WC counts, "Lease or buy" (Main.dc.html `com`). */
export const isCommercial = (category: UnitCategory): boolean => category === 'office' || category === 'retail';

/** Card status badge: label and class (`st st-av` / `st st-rs` / `st st-sd`). */
export const STATUS_BADGE: Record<UnitStatus, { label: string; cls: string }> = {
  available: { label: 'Available', cls: 'st st-av' },
  reserved: { label: 'Reserved', cls: 'st st-rs' },
  sold: { label: 'Sold', cls: 'st st-sd' },
};

/** "Apartment"; commercial units by their unit type ("Office floor"), as Home's cards name them. */
export function typeText(category: UnitCategory, unitTypeLabel: string): string {
  return isCommercial(category) ? unitTypeLabel : CATEGORY_LABEL[category];
}

/** "3 bed", "Studio" (no bedrooms), "Open plan" (commercial). */
export function bedsText(category: UnitCategory, bedrooms: number | null): string {
  if (isCommercial(category)) return 'Open plan';
  return bedrooms ? `${bedrooms} bed` : 'Studio';
}

/** "2 bath"; commercial units count WCs ("2 WC"). */
export function bathsText(category: UnitCategory, bathrooms: number | null): string {
  return `${bathrooms ?? 0} ${isCommercial(category) ? 'WC' : 'bath'}`;
}

/** ETB 21,400,000 → "21.4M" (the cards print "ETB 21.4M"). */
export function priceMillions(etb: number): string {
  return `${(etb / 1_000_000).toFixed(1)}M`;
}

export type Completion = { ready: boolean; label: string };

/**
 * "Ready to move" or "Off-plan · Q3 2027": from the project, unless the unit is handed over later than its project
 * (listings.handover_label).
 */
export function completionOf(
  projectStatus: ProjectStatus,
  projectHandover: string | null,
  listingHandover: string | null,
): Completion {
  if (listingHandover) return { ready: false, label: `Off-plan · ${listingHandover}` };
  if (projectStatus === 'ready_to_move' || projectStatus === 'sold_out') return { ready: true, label: 'Ready to move' };
  return { ready: false, label: projectHandover ? `Off-plan · ${projectHandover}` : 'Off-plan' };
}

/** Home card tag (top right of the photo): "Commercial", or the completion. */
export function homeTag(category: UnitCategory, completion: Completion): string {
  return isCommercial(category) ? 'Commercial' : completion.label;
}

/**
 * Home card price note (Main.dc.html `plan`): "Reserved" / "Sold"; "Lease or buy" for commercial units; off-plan
 * homes "From 30% down" (the project's payment plan); ready homes "Payment plan available" when the project has one.
 */
export function homePlanText(
  status: UnitStatus,
  category: UnitCategory,
  completion: Completion,
  downPaymentPercent: number | null,
): string {
  if (status === 'reserved') return 'Reserved';
  if (status === 'sold') return 'Sold';
  if (isCommercial(category)) return 'Lease or buy';
  if (downPaymentPercent === null) return 'Cash or bank finance';
  return completion.ready ? 'Payment plan available' : `From ${downPaymentPercent}% down`;
}
