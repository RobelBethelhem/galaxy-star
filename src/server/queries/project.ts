// Everything the project page (Projects.dc.html's full-screen project view, `/projects/[slug]`) shows from the
// database, for every published project, in one cached read:
// - the header facts, status, payment plan, launch date and map position: projectSummaries() (the list's), with each
//   unit type's availability from unit_type_availability (computed from units.status: Req §6)
// - Overview: headline, paragraph, gallery (project_images), highlights, facts (floors, parking, the first milestones)
//   and amenities
// - Units & floor plans: every unit type with its size, availability, starting price and floor plans (one per floor
//   for villas and townhouses)
// - Payment plan: the plan and the unit types' prices; the USD rate (site_settings `fx.usd_etb`, a sample rate)
// - Construction: floors and floors built, the seven milestones, the latest site updates
// - Location: the map position and drive times; "You might also like": three other projects
// The CRM revalidates the tags it changes (`projects`, `listings` on any unit change, `settings` for the rate).
import 'server-only';
import { asc, desc, eq, inArray } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import { db } from '@/server/db/client';
import {
  floorPlans,
  media,
  projectImages,
  projectMilestones,
  projects,
  siteSettings,
  siteUpdates,
  unitTypeAvailability,
  unitTypeFloorPlans,
  unitTypes,
} from '@/server/db/schema';
import type { L10n } from '@/server/db/schema/_shared';
import { planDrawing } from '@/lib/site/property-search';
import { pickL10n, type Locale } from '@/lib/site/l10n';
import {
  NEARBY,
  similarProjects,
  updateDate,
  type NearbyKey,
  type ProjectPageData,
  type ProjectUnitPlan,
} from '@/lib/site/project-page';
import { latestRate, RATES_TAG } from '@/server/rates/rates';
import { projectSummaries } from './projects';

export const PROJECT_TAGS = ['projects', 'listings', 'settings', RATES_TAG];

/** How many site updates the Construction tab lists (newest first). */
const UPDATES_SHOWN = 6;

const num = (v: number | string | null): number => (v === null ? 0 : Number(v));

async function loadProjectPages(): Promise<Record<Locale, Record<string, ProjectPageData>>> {
  const { summaries } = await projectSummaries();
  if (!summaries.length) return { en: {}, am: {} };
  const ids = summaries.map((p) => p.id);

  const [extraRows, galleryRows, typeRows, planRows, milestoneRows, updateRows, fxRows] = await Promise.all([
    db
      .select({
        id: projects.id,
        headline: projects.headline,
        description: projects.description,
        highlights: projects.highlights,
        floors: projects.floors,
        floorsBuilt: projects.floorsStructurallyComplete,
        nearby: projects.nearbyDriveMinutes,
      })
      .from(projects)
      .where(inArray(projects.id, ids)),
    db
      .select({
        projectId: projectImages.projectId,
        url: media.url,
        width: media.width,
        height: media.height,
        alt: media.alt,
      })
      .from(projectImages)
      .innerJoin(media, eq(media.id, projectImages.mediaId))
      .where(inArray(projectImages.projectId, ids))
      .orderBy(asc(projectImages.projectId), asc(projectImages.sort)),
    db
      .select({
        id: unitTypes.id,
        projectId: unitTypes.projectId,
        label: unitTypes.label,
        sizeM2: unitTypes.sizeM2,
        basePriceEtb: unitTypes.basePriceEtb,
        total: unitTypeAvailability.total,
        available: unitTypeAvailability.available,
        sold: unitTypeAvailability.sold,
        fromPriceEtb: unitTypeAvailability.fromPriceEtb,
      })
      .from(unitTypes)
      .innerJoin(unitTypeAvailability, eq(unitTypeAvailability.unitTypeId, unitTypes.id))
      .where(inArray(unitTypes.projectId, ids))
      .orderBy(asc(unitTypes.projectId), asc(unitTypes.sort), asc(unitTypes.id)),
    db
      .select({
        unitTypeId: unitTypeFloorPlans.unitTypeId,
        label: unitTypeFloorPlans.label,
        floorPlanId: floorPlans.id,
        rooms: floorPlans.rooms,
        fileUrl: media.url,
        fileMime: media.mime,
        fileWidth: media.width,
        fileHeight: media.height,
      })
      .from(unitTypeFloorPlans)
      .innerJoin(floorPlans, eq(floorPlans.id, unitTypeFloorPlans.floorPlanId))
      .leftJoin(media, eq(media.id, floorPlans.imageMediaId))
      .innerJoin(unitTypes, eq(unitTypes.id, unitTypeFloorPlans.unitTypeId))
      .where(inArray(unitTypes.projectId, ids))
      .orderBy(asc(unitTypeFloorPlans.unitTypeId), asc(unitTypeFloorPlans.sort)),
    db
      .select({
        projectId: projectMilestones.projectId,
        label: projectMilestones.label,
        description: projectMilestones.description,
        status: projectMilestones.status,
        date: projectMilestones.dateLabel,
      })
      .from(projectMilestones)
      .where(inArray(projectMilestones.projectId, ids))
      .orderBy(asc(projectMilestones.projectId), asc(projectMilestones.sort), asc(projectMilestones.id)),
    db
      .select({
        projectId: siteUpdates.projectId,
        publishedOn: siteUpdates.publishedOn,
        dateLabel: siteUpdates.dateLabel,
        text: siteUpdates.text,
        photos: siteUpdates.photoMediaIds,
      })
      .from(siteUpdates)
      .where(inArray(siteUpdates.projectId, ids))
      .orderBy(asc(siteUpdates.projectId), desc(siteUpdates.publishedOn), asc(siteUpdates.id)),
    db.select({ content: siteSettings.content }).from(siteSettings).where(eq(siteSettings.key, 'fx.usd_etb')),
  ]);

  // The site updates' photos (CrmProjects' "Post a site update").
  const updatePhotoIds = [...new Set(updateRows.flatMap((u) => u.photos ?? []))];
  const updatePhotos = new Map(
    (updatePhotoIds.length
      ? await db
          .select({ id: media.id, url: media.url, width: media.width, height: media.height, alt: media.alt })
          .from(media)
          .where(inArray(media.id, updatePhotoIds))
      : []
    ).map((m) => [m.id, m]),
  );

  // The payment plan's USD amounts: the US dollar rate staff saved (Currencies & rates), whether or not the dollar is
  // offered in the header's list; until they save one, the design's sample rate (site_settings `fx.usd_etb`).
  const fx = fxRows[0]?.content as { rate?: unknown; sample?: unknown } | undefined;
  const saved = await latestRate(db, 'USD');
  const usd = saved
    ? { rate: saved.rate, sample: false }
    : typeof fx?.rate === 'number' && fx.rate > 0
      ? { rate: fx.rate, sample: fx.sample !== false }
      : null;

  const plansOfType = new Map<number, ProjectUnitPlan[]>();
  for (const p of planRows) {
    const list = plansOfType.get(p.unitTypeId) ?? [];
    list.push({
      label: p.label,
      floorPlanId: p.floorPlanId,
      rooms: p.rooms,
      drawing: planDrawing({ url: p.fileUrl, mime: p.fileMime, width: p.fileWidth, height: p.fileHeight }),
    });
    plansOfType.set(p.unitTypeId, list);
  }

  const build = (locale: Locale): Record<string, ProjectPageData> => {
    const text = (v: L10n | null | undefined) => pickL10n(v, locale);
    const pages: Record<string, ProjectPageData> = {};
    for (const project of summaries) {
      const extra = extraRows.find((r) => r.id === project.id)!;
      const nearby: ProjectPageData['nearby'] = {};
      for (const [key] of NEARBY) {
        const minutes = extra.nearby?.[key];
        if (typeof minutes === 'number') nearby[key as NearbyKey] = minutes;
      }
      pages[project.slug] = {
        project,
        headline: text(extra.headline),
        description: text(extra.description),
        highlights: (extra.highlights ?? []).map(text).filter(Boolean),
        floors: extra.floors,
        floorsBuilt: extra.floorsBuilt,
        gallery: galleryRows
          .filter((g) => g.projectId === project.id)
          .map((g, i) => ({
            url: g.url,
            width: g.width,
            height: g.height,
            alt: text(g.alt) || `${project.name} — photo ${i + 1}`,
          })),
        units: typeRows
          .filter((t) => t.projectId === project.id)
          .map((t) => {
            const fromPriceEtb = t.fromPriceEtb === null ? null : num(t.fromPriceEtb);
            return {
              label: t.label,
              m2: num(t.sizeM2),
              total: num(t.total),
              available: num(t.available),
              sold: num(t.sold),
              fromPriceEtb,
              priceEtb: fromPriceEtb ?? t.basePriceEtb,
              plans: plansOfType.get(t.id) ?? [],
            };
          }),
        milestones: milestoneRows
          .filter((m) => m.projectId === project.id)
          .map((m) => ({
            label: text(m.label),
            description: text(m.description),
            status: m.status,
            date: m.date ?? '',
          })),
        updates: updateRows
          .filter((u) => u.projectId === project.id)
          .slice(0, UPDATES_SHOWN)
          .map((u) => {
            const photos = (u.photos ?? []).flatMap((id) => {
              const m = updatePhotos.get(id);
              return m ? [{ url: m.url, width: m.width, height: m.height, alt: text(m.alt) }] : [];
            });
            return {
              date: updateDate(u.publishedOn, u.dateLabel),
              text: text(u.text),
              ...(photos.length && { photos }),
            };
          }),
        nearby,
        similar: similarProjects(summaries, project),
        usd,
      };
    }
    return pages;
  };
  return { en: build('en'), am: build('am') };
}

/** Every published project's page data, cached across requests and builds until the CRM revalidates PROJECT_TAGS. */
const getProjectPages = unstable_cache(loadProjectPages, ['site-project-pages'], { tags: PROJECT_TAGS });

/** One published project's page (`slug` as stored, e.g. "sarbet-heights"), or null. */
export async function getProjectPage(slug: string, locale: Locale): Promise<ProjectPageData | null> {
  return (await getProjectPages())[locale][slug] ?? null;
}

/** The slugs of every published project (the page's static params). */
export async function getPublishedProjectSlugs(): Promise<string[]> {
  return Object.keys((await getProjectPages()).en);
}
