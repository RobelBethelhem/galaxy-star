// Sites & locations (the CRM screen, an addition at the owner's request, 12 Nov 2026): the places the company builds
// or sells in, each with its point on the map. A project (or a stand-alone home) is linked to its site; until it has an
// exact GPS location of its own, the website's maps show it at its site's point. Browser-safe.

export const SITE_LIMITS = { name: 80 } as const;

export type SiteRow = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** The projects at this site (their names), stand-alone homes included: a site in use can't be removed. */
  projects: string[];
};

export type SitesData = {
  sites: SiteRow[];
  canEdit: boolean;
};

/** POST /api/crm/sites: a new site (no `id`), a site's new name or point, or `remove`. */
export type SiteBody = { id?: string; name?: string; lat?: number; lng?: number; remove?: boolean };
export type SiteAnswer =
  | { ok: true; message: string; id?: string; unchanged?: true }
  | { ok: false; error: string; message: string; errors?: Record<string, string> };

/** A site as the project editor and the stand-alone home form offer it. */
export type SiteOption = { id: string; name: string; lat: number; lng: number };
