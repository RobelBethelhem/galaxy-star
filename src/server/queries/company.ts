// The company's headline figures (site_settings `about.figures`), the one source for every page that shows them:
// About's hero and story, Home's "Why Galaxy Star". With `auto` on (CrmCompany's "Calculate from Projects", the
// default), projects delivered, homes handed over and on-time handovers are the Projects list's hero figures
// (getProjectsPage(), computed from the projects as Projects.dc.html computes them), so no page shows a different
// number; with it off, the CRM's manual `values`. The founding year is always manual. Not cached by itself: callers
// read it inside their own cached loader (tags `settings` + PROJECTS_TAGS).
import 'server-only';
import { eq } from 'drizzle-orm';
import { db } from '@/server/db/client';
import { siteSettings } from '@/server/db/schema';
import { getProjectsPage } from './projects';

export type CompanyFigures = {
  /** "2017", null when the CRM has none. */
  founded: string | null;
  /** "8" */
  projectsDelivered: string;
  /** Delivered projects as a number (the story's "Eight delivered projects later"), null when unknown. */
  delivered: number | null;
  /** "532" */
  homesHandedOver: string;
  /** "8 / 8" */
  onTime: string;
};

/** Placeholders for manual figures the CRM left empty (HANDOFF §10: never invent a number). */
const PLACEHOLDER = { projectsDelivered: '[00]', homesHandedOver: '[000]', onTime: '[0 / 0]' };

const manual = (v: unknown): string | null =>
  typeof v === 'number' && Number.isFinite(v) ? String(v) : typeof v === 'string' && v.trim() ? v.trim() : null;

export async function companyFigures(): Promise<CompanyFigures> {
  const [row] = await db
    .select({ content: siteSettings.content })
    .from(siteSettings)
    .where(eq(siteSettings.key, 'about.figures'));
  const content = (row?.content ?? {}) as { auto?: unknown; values?: Record<string, unknown> };
  const values = content.values ?? {};
  const founded = manual(values.founded);
  if (content.auto !== false) {
    const { figures } = await getProjectsPage();
    return {
      founded,
      projectsDelivered: String(figures.delivered),
      delivered: figures.delivered,
      homesHandedOver: String(figures.homesHandedOver),
      onTime: figures.onTime,
    };
  }
  const projectsDelivered = manual(values.projectsDelivered);
  const delivered = projectsDelivered === null ? null : Number(projectsDelivered);
  return {
    founded,
    projectsDelivered: projectsDelivered ?? PLACEHOLDER.projectsDelivered,
    delivered: delivered !== null && Number.isInteger(delivered) ? delivered : null,
    homesHandedOver: manual(values.homesHandedOver) ?? PLACEHOLDER.homesHandedOver,
    onTime: manual(values.onTimeHandovers) ?? PLACEHOLDER.onTime,
  };
}
