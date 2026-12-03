// The owner's real project media (docs/real-media.md): what was imported, how each file is described, and where the
// website shows it. Shared by the import (scripts/media/real-gallery.ts: originals → data/media/real), the seed
// (scripts/seed.ts) and the update of an existing database (scripts/media/apply-real.ts).
//
// The flagship project is an off-plan pair of residential towers whose real name is not known yet: its renders,
// amenities and floor plans go on the sample project that is shown as an off-plan launch, Summit Park Residences
// (`summit`, coming soon). Nothing here renames a project or changes a price, size, location or other fact.
//
// Never imported: the two portraits (DSC01070, DSC01077: nobody has confirmed who the man is) and the two videos.
// Imported but withheld from the website (approved_for_web = false, no project): the completed works (a mall, an
// events hall, warehouses), until the owner says which projects they are, and the Tower B floor key, whose last three
// units the kit labels A04–A06.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type * as t from '../../src/server/db/schema/index.ts';
import { ROOT } from '../lib/env.ts';

/** The committed web copies and their manifest. */
export const REAL_DIR = join(ROOT, 'data', 'media', 'real');
export const REAL_MANIFEST = join(REAL_DIR, 'manifest.json');
/** The media folder (MEDIA_ROOT/real, served at /media/real/…). */
export const REAL_FOLDER = 'real';

export type RealGroup = 'render' | 'amenity' | 'floor-plan' | 'completed-work';

/** Where a file comes from: an original file, or a page of the sales kit (scripts/media/real-gallery.py modes). */
export type RealSource = { file: string } | { kitPage: number; mode: 'photo' | 'page' };

export type RealEntry = {
  /** The web copy's file name (data/media/real/<name>.webp). */
  name: string;
  group: RealGroup;
  source: RealSource;
  /** media.alt (English). Renders say so. */
  alt: string;
  /** False: in the media library (CRM) only, not shown on the website. */
  web: boolean;
};

/** The sales kit's file name in the owner's folder. */
export const SALES_KIT = 'GALAXY STAR FOR SALES KIT.pdf';

const render = (name: string, source: RealSource, alt: string): RealEntry => ({
  name,
  group: 'render',
  source,
  alt: `${alt} (render)`,
  web: true,
});
const amenity = (name: string, kitPage: number, alt: string): RealEntry => ({
  name,
  group: 'amenity',
  source: { kitPage, mode: 'photo' },
  alt: `${alt} (render)`,
  web: true,
});
const completed = (name: string, file: string, alt: string): RealEntry => ({
  name,
  group: 'completed-work',
  source: { file },
  alt,
  web: false,
});

/** The units of the kit's floor plans (pages 8–31: a 3D and a 2D plan per unit), with the areas it gives. */
export const REAL_UNITS = [
  ['A01', 140.4],
  ['A02', 103.6],
  ['A03', 98.3],
  ['A04', 98.3],
  ['A05', 57.2],
  ['A06', 129.5],
  ['B01', 137.9],
  ['B02', 109.7],
  ['B03', 94.3],
  ['B04', 104.2],
  ['B05', 59.6],
  ['B06', 59.6],
] as const;

const m2 = (area: number) => `${area.toFixed(1)} m²`;

export const REAL_CATALOGUE: RealEntry[] = [
  // The towers: the six renders the owner sent as images, then the kit's pages 1–5.
  render(
    'towers-aerial-night.webp',
    { file: 'GALAXY STAR (1).png' },
    'The twin residential towers from above at night',
  ),
  render(
    'towers-podium-dusk.webp',
    { file: 'GALAXY STAR (2).png' },
    'The twin residential towers on their podium at dusk',
  ),
  render(
    'towers-street-dusk.webp',
    { file: 'GALAXY STAR (3).png' },
    'The twin residential towers seen from the street at dusk',
  ),
  render('towers-front-sunset.webp', { file: 'GALAXY STAR (4).png' }, 'The residential towers and podium at sunset'),
  render(
    'towers-corner-dusk.webp',
    { file: 'GALAXY STAR (5).png' },
    'The twin residential towers from a street corner at dusk',
  ),
  render('towers-sunset.webp', { file: 'GALAXY STAR (6).png' }, 'The twin residential towers at sunset'),
  render('towers-kit-golden-hour.webp', { kitPage: 1, mode: 'photo' }, 'The twin residential towers at golden hour'),
  render('towers-kit-podium.webp', { kitPage: 2, mode: 'photo' }, 'The residential towers above a lit podium'),
  render('towers-kit-sky.webp', { kitPage: 3, mode: 'photo' }, 'The twin residential towers against a sunset sky'),
  render(
    'towers-kit-aerial.webp',
    { kitPage: 4, mode: 'photo' },
    'The towers from above, with rooftop terraces and a pool',
  ),
  render(
    'towers-kit-curved-podium.webp',
    { kitPage: 5, mode: 'photo' },
    'The twin towers and their curved glass podium at sunset',
  ),
  // Amenities (kit pages 32–51).
  amenity('amenity-pool-1.webp', 32, 'Swimming pool at sunset'),
  amenity('amenity-pool-2.webp', 33, 'Swimming pool, second view'),
  amenity('amenity-pool-3.webp', 34, 'Swimming pool, third view'),
  amenity('amenity-gym-1.webp', 35, 'Gymnasium'),
  amenity('amenity-gym-2.webp', 36, 'Gymnasium, second view'),
  amenity('amenity-gym-3.webp', 37, 'Gymnasium, third view'),
  amenity('amenity-steam-sauna-1.webp', 38, 'Steam room and sauna'),
  amenity('amenity-steam-sauna-2.webp', 39, 'Steam room and sauna, second view'),
  amenity('amenity-ballroom-1.webp', 40, 'Ballroom'),
  amenity('amenity-ballroom-2.webp', 41, 'Ballroom, second view'),
  amenity('amenity-ballroom-3.webp', 42, 'Ballroom, third view'),
  amenity('amenity-restaurant-1.webp', 43, 'Restaurant'),
  amenity('amenity-restaurant-2.webp', 44, 'Restaurant, second view'),
  amenity('amenity-cinema.webp', 45, 'Cinema'),
  amenity('amenity-barber-shop.webp', 46, 'Barber shop'),
  amenity('amenity-beauty-salon.webp', 47, 'Beauty salon'),
  amenity('amenity-business-lounge.webp', 48, 'Business lounge'),
  amenity('amenity-club-house.webp', 49, 'Club house'),
  amenity('amenity-co-working.webp', 50, 'Co-working space'),
  amenity('amenity-conference-room.webp', 51, 'Conference room'),
  // Floor plans: the typical floors (pages 6–7), then each unit's 3D and 2D plan (pages 8–31).
  {
    name: 'plan-key-tower-a.webp',
    group: 'floor-plan',
    source: { kitPage: 6, mode: 'page' },
    alt: 'Typical floor of Tower A: units A01 to A06',
    web: true,
  },
  {
    // The kit labels this tower's last three units A04–A06: withheld until the owner corrects it.
    name: 'plan-key-tower-b.webp',
    group: 'floor-plan',
    source: { kitPage: 7, mode: 'page' },
    alt: 'Typical floor of Tower B',
    web: false,
  },
  ...REAL_UNITS.flatMap(([unit, area], i): RealEntry[] => [
    {
      name: `plan-${unit.toLowerCase()}-3d.webp`,
      group: 'floor-plan',
      source: { kitPage: 8 + 2 * i, mode: 'page' },
      alt: `3D floor plan, unit ${unit}, ${m2(area)} (render)`,
      web: true,
    },
    {
      name: `plan-${unit.toLowerCase()}.webp`,
      group: 'floor-plan',
      source: { kitPage: 9 + 2 * i, mode: 'page' },
      alt: `Floor plan, unit ${unit}, ${m2(area)}`,
      web: true,
    },
  ]),
  // Completed works (photos): the mall, the events hall and the warehouses. Not on the website yet.
  completed('completed-mall-atrium.webp', 'DSC00833.jpg', 'Mall atrium with shop galleries on several floors'),
  completed('completed-mall-supermarket.webp', 'DSC00925.jpg', 'Supermarket aisles inside the mall'),
  completed(
    'completed-mall-sign.webp',
    'DSC00952.jpg',
    'Glass façade of the mall with its sign, Moolii Afrikaa, Mall of Africa',
  ),
  completed(
    'completed-mall-front.webp',
    'DSC00954.jpg',
    'The mall building from the street, shops on the ground floor',
  ),
  completed('completed-mall-corner.webp', 'DSC00966.jpg', 'The mall building from a street corner'),
  completed('completed-events-hall.webp', 'DSC00989.jpg', 'Events hall set for a wedding'),
  completed('completed-warehouse-1.webp', 'DSC01111.jpg', 'Green industrial warehouses across a field'),
  completed('completed-warehouse-2.webp', 'DSC01145.jpg', 'Front of a green industrial warehouse'),
  completed('completed-warehouse-3.webp', 'DSC01157.jpg', 'Green industrial warehouse with a loading door'),
  completed('completed-warehouse-4.webp', 'DSC01198.jpg', 'Corner of a green industrial warehouse'),
];

/** A web copy as the import wrote it (data/media/real/manifest.json). */
export type RealFile = {
  file: string;
  group: RealGroup;
  alt: string;
  web: boolean;
  width: number;
  height: number;
  bytes: number;
  /** Where it comes from ("GALAXY STAR (6).png", "Sales kit, page 9"). */
  source: string;
};

export function readRealManifest(): RealFile[] {
  if (!existsSync(REAL_MANIFEST)) return [];
  return JSON.parse(readFileSync(REAL_MANIFEST, 'utf8')) as RealFile[];
}

export const realPathname = (file: string) => `${REAL_FOLDER}/${file}`;

const CREDIT: Record<RealGroup, string> = {
  render: 'Galaxy Star, owner-supplied render (sales kit)',
  amenity: 'Galaxy Star, owner-supplied render (sales kit)',
  'floor-plan': 'Galaxy Star, owner-supplied floor plan (sales kit)',
  'completed-work': 'Galaxy Star, owner-supplied photo',
};

/** Copies a web copy into MEDIA_ROOT/real. */
export function copyRealFile(r: RealFile, mediaRoot: string): void {
  mkdirSync(join(mediaRoot, REAL_FOLDER), { recursive: true });
  copyFileSync(join(REAL_DIR, r.file), join(mediaRoot, REAL_FOLDER, r.file));
}

/** The media row of a web copy (its project is set by the placement: the seed inserts media before projects). */
export function realMediaRow(r: RealFile, id: string): typeof t.media.$inferInsert {
  return {
    id,
    url: `/media/${realPathname(r.file)}`,
    pathname: realPathname(r.file),
    kind: 'image',
    mime: 'image/webp',
    width: r.width,
    height: r.height,
    bytes: r.bytes,
    folder: REAL_FOLDER,
    tags: ['real', r.group],
    credit: CREDIT[r.group],
    alt: { en: r.alt },
    approvedForWeb: r.web,
  };
}

// ── Placement ─────────────────────────────────────────────────────────────────────────────────────────────────────
// Home's slots are in seed-mappings HOME_SECTIONS (`real/<file>`): the hero's cinematic photo and its thumbnail, and
// the walk-through's first scene. The other walk scenes, the inset, the band and the backdrop keep the samples.

/** A page-section slot that names a real file (`real/<file>` in seed-mappings PAGE_SECTIONS). */
export const isRealRef = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith(`${REAL_FOLDER}/`) && value.endsWith('.webp');

/** The slots of a section's content that name a real file: their path (keys and indexes) and the file. */
export function realSectionRefs(
  value: unknown,
  path: (string | number)[] = [],
): { path: (string | number)[]; file: string }[] {
  if (isRealRef(value)) return [{ path, file: value.slice(REAL_FOLDER.length + 1) }];
  if (Array.isArray(value)) return value.flatMap((v, i) => realSectionRefs(v, [...path, i]));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => realSectionRefs(v, [...path, k]));
  }
  return [];
}

const plans2d = REAL_UNITS.map(([unit]) => `plan-${unit.toLowerCase()}.webp`);
const plans3d = REAL_UNITS.map(([unit]) => `plan-${unit.toLowerCase()}-3d.webp`);
const groupFiles = (group: RealGroup) => REAL_CATALOGUE.filter((e) => e.group === group).map((e) => e.name);

/**
 * Projects that show the real media: the cover (the project page's hero, the Projects page's spotlight and card) and
 * the Overview gallery (project_images, in order: the cover first, as the samples do). `library`: every real file
 * attached to the project in the CRM (media.project_id), the gallery's and the 3D plans.
 */
export const REAL_PROJECT_MEDIA: Record<string, { cover: string; gallery: string[]; library: string[] }> = {
  summit: {
    cover: 'towers-sunset.webp',
    gallery: [
      'towers-sunset.webp',
      ...groupFiles('render').filter((f) => f !== 'towers-sunset.webp'),
      ...groupFiles('amenity'),
      'plan-key-tower-a.webp',
      ...plans2d,
    ],
    library: [...groupFiles('render'), ...groupFiles('amenity'), 'plan-key-tower-a.webp', ...plans2d, ...plans3d],
  },
};
