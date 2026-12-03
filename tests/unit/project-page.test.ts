// The project page's rules (src/lib/site/project-page.ts) reproduce the project view of Projects.dc.html
// (`renderVals()`: `pv`, `pvTabs`, `eModes`) on the design's own projects (data/projects.json and floor-plans.json, the
// records the seed stores, with the availability the seeded units give): tabs and their hashes, facts, unit cards,
// the payment-plan calculator in ETB and USD, the construction view, similar projects and the enquiry modes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  constructionView,
  defaultMode,
  enquiryDoneText,
  enquiryHeading,
  enquiryModes,
  money,
  paymentView,
  planAria,
  planEnquiryMode,
  projectFacts,
  projectTabs,
  similarProjects,
  tabOfHash,
  topCta,
  unitCard,
  unitEnquiryMode,
  unitFacts,
  updateDate,
  type ProjectPageData,
  type ProjectPageUnit,
} from '@/lib/site/project-page';
import type { ProjectSummary } from '@/lib/site/project-search';
import type { PlanRoom } from '@/lib/site/property-search';
import { slugify } from '@/lib/slug';
import type { ProjectStatus, ProjectType } from '@/server/db/schema/_shared';

type JProject = {
  id: string;
  name: string;
  area: string;
  type: ProjectType;
  status: ProjectStatus;
  progressPercent: number;
  handover: string;
  handoverSortKey: number;
  tagline: string;
  amenities: string[];
  parking: string;
  sortOrder: number;
  floors: number;
  floorsStructurallyComplete: number;
  unitTypes: {
    label: string;
    floorPlans: { label: string; floorPlanId: string }[];
    sizeM2: number;
    fromPriceEtbMillions: number;
    totalUnits: number;
    availableUnits: number;
  }[];
  paymentPlan: ProjectSummary['plan'];
  milestones: { label: string; status: 'done' | 'in_progress' | 'planned'; date: string }[];
};
const read = <T>(file: string) =>
  JSON.parse(readFileSync(join(process.cwd(), 'docs', 'design-handoff', 'data', file), 'utf8')) as T;
const json = read<{ projects: JProject[] }>('projects.json');
const plans = read<{ plans: Record<string, PlanRoom[]> }>('floor-plans.json').plans;

const etb = (m: number) => Math.round(m * 1e6);

const summary = (p: JProject): ProjectSummary => ({
  id: p.id,
  slug: slugify(p.name),
  name: p.name,
  area: p.area,
  areaSlug: slugify(p.area),
  type: p.type,
  status: p.status,
  progress: p.progressPercent,
  handover: p.handover,
  handoverSort: p.handoverSortKey,
  tagline: p.tagline,
  image: null,
  map: null,
  order: p.sortOrder,
  unitTypes: p.unitTypes.map((u) => ({
    label: u.label,
    category: 'apartment',
    bedrooms: null,
    total: u.totalUnits,
    available: u.availableUnits,
    // The design's data has no reservations: what is not available is sold.
    sold: u.totalUnits - u.availableUnits,
    fromPriceEtb: u.availableUnits && u.fromPriceEtbMillions ? etb(u.fromPriceEtbMillions) : null,
  })),
  plan: p.paymentPlan,
  parking: p.parking,
  amenities: p.amenities,
  launchAt: p.id === 'summit' ? '2027-01-20T00:00:00.000Z' : null,
});
const SUMMARIES = json.projects.map(summary);

/** The page data as src/server/queries/project.ts builds it from the seeded records. */
function page(id: string): ProjectPageData {
  const p = json.projects.find((x) => x.id === id)!;
  const units: ProjectPageUnit[] = p.unitTypes.map((u) => {
    const from = u.availableUnits && u.fromPriceEtbMillions ? etb(u.fromPriceEtbMillions) : null;
    return {
      label: u.label,
      m2: u.sizeM2,
      total: u.totalUnits,
      available: u.availableUnits,
      sold: u.totalUnits - u.availableUnits,
      fromPriceEtb: from,
      priceEtb: from ?? (u.fromPriceEtbMillions ? etb(u.fromPriceEtbMillions) : null),
      plans: u.floorPlans.map((f) => ({
        label: f.label,
        floorPlanId: f.floorPlanId,
        rooms: plans[f.floorPlanId]!,
        drawing: null,
      })),
    };
  });
  return {
    project: SUMMARIES.find((x) => x.id === id)!,
    headline: '',
    description: '',
    highlights: [],
    floors: p.floors,
    floorsBuilt: p.floorsStructurallyComplete,
    gallery: [],
    units,
    milestones: p.milestones.map((m) => ({ ...m, description: '' })),
    updates: [],
    nearby: {},
    similar: [],
    usd: { rate: 140, sample: true },
  };
}

describe('tabs', () => {
  it('a sold-out project has no payment plan or brochure tab', () => {
    expect(projectTabs(page('sarbet').project)).toEqual(['over', 'units', 'pay', 'cons', 'loc', 'bro']);
    expect(projectTabs(page('gerji').project)).toEqual(['over', 'units', 'cons', 'loc']);
  });

  it('a hash opens its tab, when the project has it', () => {
    const tabs = projectTabs(page('sarbet').project);
    expect(tabOfHash('#construction', tabs)).toBe('cons');
    expect(tabOfHash('#payment', tabs)).toBe('pay');
    expect(tabOfHash('#enquire', tabs)).toBeNull();
    expect(tabOfHash('#payment', projectTabs(page('gerji').project))).toBeNull();
  });
});

describe('overview facts', () => {
  it('words the design’s six facts', () => {
    expect(projectFacts(page('sarbet'))).toEqual([
      ['Developer', 'Galaxy Star'],
      ['Total units', '96'],
      ['Floors', '12'],
      ['Parking', '1 per 2 homes'],
      ['Building permit', 'On file'],
      ['Title', 'Verified'],
    ]);
    expect(projectFacts(page('lebu'))[2]).toEqual(['Floors', '2 levels']);
    // Summit: permits are in review (its "Permits approved" milestone is in progress).
    expect(projectFacts(page('summit'))[4]).toEqual(['Building permit', 'In review']);
  });
});

describe('units', () => {
  it('cards and the chosen type: availability from the units, "Sold out" when none is left', () => {
    const studio = page('sarbet').units[0]!;
    expect(unitCard(studio)).toEqual({ price: 'From ETB 5.9M', left: '6 of 14 left', percent: 43, soldOut: false });
    expect(unitFacts(studio)).toEqual({ available: '6 of 14', price: 'ETB 5.9M' });
    const duplex = page('bole').units[2]!;
    expect(unitCard(duplex)).toEqual({ price: 'Sold out', left: 'Sold out', percent: 0, soldOut: true });
    expect(unitFacts(duplex)).toEqual({ available: 'Sold out', price: 'Sold out' });
    // Reserved is not sold: while the last unit is only reserved, nothing is left but it is not sold out.
    const held = { ...duplex, sold: duplex.total - 1 };
    expect(unitCard(held)).toEqual({ price: 'No units left', left: 'No units left', percent: 0, soldOut: true });
    expect(unitFacts(held)).toEqual({ available: 'No units left', price: 'No units left' });
    // A unit type with no unit recorded yet is not sold out either.
    expect(unitCard({ ...duplex, total: 0, sold: 0 }).price).toBe('No units left');
  });

  it('labels a villa’s plan by floor', () => {
    const villa = page('lebu').units[0]!;
    expect(planAria(villa, villa.plans[1]!)).toBe('Indicative floor plan: 5 bed villa, first floor');
    const studio = page('sarbet').units[0]!;
    expect(planAria(studio, studio.plans[0]!)).toBe('Indicative floor plan: Studio');
  });
});

describe('payment plan', () => {
  it('under construction: down payment, installments and handover, in ETB', () => {
    const d = page('sarbet');
    const v = paymentView(d.project, d.units[0]!, 'ETB', d.usd);
    expect(v.title).toBe('30% down, 50% during construction, 20% on handover');
    expect(v.segments).toEqual([
      { pct: 30, label: 'On signing', cls: 's0', delay: '0.00' },
      { pct: 50, label: '8 quarterly installments', cls: 's1', delay: '0.15' },
      { pct: 20, label: 'On handover', cls: 's2', delay: '0.30' },
    ]);
    expect(v.schedule).toEqual([
      { milestone: 'Down payment', when: 'On signing (within 7 days)', amount: 'ETB 1,770,000' },
      { milestone: '8 installments', when: '8 × ETB 368,750 · quarterly', amount: 'ETB 2,950,000' },
      { milestone: 'On handover', when: 'Q3 2027 · with keys & title', amount: 'ETB 1,180,000' },
    ]);
    expect(v.total).toBe('ETB 5,900,000');
    expect(v.rateNote).toBe('');
  });

  it('in USD at the sample rate', () => {
    const d = page('sarbet');
    const v = paymentView(d.project, d.units[0]!, 'USD', d.usd);
    expect(v.schedule.map((r) => r.amount)).toEqual(['USD 12,643', 'USD 21,071', 'USD 8,429']);
    expect(v.schedule[1]!.when).toBe('8 × USD 2,634 · quarterly');
    expect(v.total).toBe('USD 42,143');
    expect(v.rateNote).toBe('Sample rate 1 USD = 140 ETB');
    expect(money(5_900_000, 'USD', null)).toBe('ETB 5,900,000');
  });

  it('coming soon: a reservation at launch; ready to move: the rest over months; sold out: none', () => {
    const soon = page('summit');
    const s = paymentView(soon.project, soon.units[0]!, 'ETB', soon.usd);
    expect(s.title).toBe('10% down, 60% during construction, 30% on handover');
    expect(s.note).toMatch(/^Reserve at launch with 10% down\./);
    expect(s.segments[0]!.label).toBe('At launch');
    expect(s.schedule[0]).toEqual({ milestone: 'Reservation', when: 'At launch · Jan 2027', amount: 'ETB 750,000' });

    const ready = page('bole');
    const r = paymentView(ready.project, ready.units[2]!, 'ETB', ready.usd);
    expect(r.title).toBe('Ready now: 50% down, the rest over 12 months');
    expect(r.segments.map((g) => g.label)).toEqual(['On signing', '12 monthly installments']);
    // The sold-out duplex still prices the plan at its type's price (the design's calculator).
    expect(r.schedule).toHaveLength(2);
    expect(r.total).toBe('ETB 31,800,000');

    const sold = page('gerji');
    const x = paymentView(sold.project, sold.units[0]!, 'ETB', sold.usd);
    expect(x).toMatchObject({ title: 'This project is sold out', schedule: [], total: '—' });
  });
});

describe('construction', () => {
  it('under construction: the floors built, the floor being built, the milestone under way', () => {
    const c = constructionView(page('sarbet'));
    expect(c.title).toBe('48% complete · structure under way');
    expect(c.floors.map((f) => f.cls)).toEqual([
      ...Array<string>(7).fill('fl done'),
      'fl now',
      ...Array<string>(4).fill('fl'),
    ]);
    expect(c.floors[11]!.delay).toBe('0.66');
    expect(c.floorText).toBe('Structure: 7 of 12 floors');
    expect(c.milestones.map((m) => [m.cls, m.icon, m.date])).toEqual([
      ['done', '✓', 'Mar 2024'],
      ['done', '✓', 'Nov 2024'],
      ['done', '✓', 'Jun 2025'],
      ['now', '4', 'Now · Floor 7 of 12'],
      ['', '5', 'Q1 2027'],
      ['', '6', 'Q2 2027'],
      ['', '7', 'Q3 2027'],
    ]);
  });

  it('villas and townhouses count levels; coming soon is pre-construction; delivered is complete', () => {
    expect(constructionView(page('lebu')).floorText).toBe('2-level homes · foundations under way');
    expect(constructionView(page('lebu')).title).toBe('14% complete · foundations under way');
    expect(constructionView(page('cmctown')).floorText).toBe('3-level homes · structure complete');
    const soon = constructionView(page('summit'));
    expect(soon.title).toBe('Pre-construction · permits in progress');
    expect(soon.floors.every((f) => f.cls === 'fl')).toBe(true);
    expect(soon.milestones[1]!.date).toBe('Now · Permit review');
    const done = constructionView(page('bole'));
    expect(done.title).toBe('Completed and handed over · Jun 2025');
    expect(done.floors.every((f) => f.cls === 'fl done')).toBe(true);
    expect(done.floorText).toBe('Structure: 18 of 18 floors');
    expect(constructionView(page('cmcvilla')).floorText).toBe('2-level homes · all homes complete');
  });

  it('dates a site update by month, or by its label', () => {
    expect(updateDate('2026-10-01', null)).toBe('Oct 2026');
    expect(updateDate('2025-01-01', '2025')).toBe('2025');
  });
});

describe('similar projects', () => {
  it('three others not sold out, the same type first, in the list’s order', () => {
    const names = (id: string) =>
      similarProjects(
        SUMMARIES,
        SUMMARIES.find((p) => p.id === id)!,
      ).map((s) => [s.name, s.from]);
    expect(names('sarbet')).toEqual([
      ['Summit Park Residences', 'From ETB 7.5M'],
      ['Bole Sky Residences', 'From ETB 16.2M'],
      ['Old Airport Residences', 'From ETB 15.4M'],
    ]);
    expect(names('lebu').map(([n]) => n)).toEqual(['CMC Garden Villas', 'Summit Park Residences', 'Sarbet Heights']);
  });
});

describe('enquiry panel', () => {
  it('changes its modes with the project’s status', () => {
    const labels = (s: ProjectStatus) => enquiryModes(s).map((m) => [m.label, m.cta, m.form]);
    expect(labels('under_construction')).toEqual([
      ['Register interest', 'Register my interest', 'register_interest'],
      ['Site visit', 'Request a site visit', 'site_visit'],
      ['Payment plan', 'Send me the payment plan', 'payment_plan'],
      ['Brochure', 'Send me the brochure', 'brochure'],
    ]);
    expect(labels('coming_soon')).toEqual([
      ['Launch list', 'Join the launch list', 'launch_list'],
      ['Brochure', 'Send me the brochure', 'brochure'],
      ['Sales gallery', 'Book a sales-gallery visit', 'site_visit'],
    ]);
    expect(labels('sold_out')).toEqual([
      ['Similar projects', 'Notify me of similar projects', 'similar_projects'],
      ['Resale', 'Ask about resale units', 'resale'],
    ]);
    expect(enquiryModes('ready_to_move').map((m) => m.mode)).toEqual(['info', 'view', 'plan', 'bro']);
  });

  it('opens in the status’s mode; the buttons outside it pick theirs', () => {
    expect(['under_construction', 'coming_soon', 'sold_out'].map((s) => defaultMode(s as ProjectStatus))).toEqual([
      'info',
      'launch',
      'similar',
    ]);
    expect(topCta('ready_to_move')).toEqual({ label: 'Book a site visit', mode: 'view' });
    expect(topCta('coming_soon')).toEqual({ label: 'Join launch list', mode: 'launch' });
    expect(topCta('sold_out')).toEqual({ label: 'Notify me', mode: 'similar' });
    expect(unitEnquiryMode('sold_out')).toBe('resale');
    expect(unitEnquiryMode('under_construction')).toBe('info');
    expect(planEnquiryMode('coming_soon')).toBe('launch');
    expect(planEnquiryMode('ready_to_move')).toBe('plan');
  });

  it('words its heading and confirmation', () => {
    expect(enquiryHeading({ status: 'under_construction', name: 'Sarbet Heights' })).toEqual({
      title: 'Interested in Sarbet Heights?',
      sub: 'An advisor replies on WhatsApp within the hour.',
    });
    expect(enquiryHeading({ status: 'coming_soon', name: 'Summit Park Residences' }).title).toBe(
      'Be first in line for Summit Park Residences',
    );
    expect(enquiryHeading({ status: 'sold_out', name: 'Gerji Garden Apartments' }).title).toBe(
      'Gerji Garden Apartments is sold out',
    );
    expect(enquiryDoneText('view', 'Tue 3 Nov')).toBe('We will confirm Tue 3 Nov on WhatsApp.');
    expect(enquiryDoneText('info', 'Tue 3 Nov')).toBe('Your advisor will contact you on WhatsApp shortly.');
  });
});
