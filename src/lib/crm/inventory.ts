// Units & reservations (design/CrmInventory.dc.html): the URL state, the view types the server page hands its island,
// and the design's wording (status pills, "Expires in 3 days", "28 Oct → 4 Nov", "ETB 21.4M", the confirmation
// dialogs). Pure and browser-safe: the server (src/server/inventory/*) and the island share it.
//
// URL: `?project=<id>` (a project tile), `status=available|reserved|sold`, `unit=<code>` (the selected unit; a code
// that two projects use is written `<project>:<code>`), `q=` (the top bar's search), `page=` (50 units a page),
// `add=generator|csv` ("Add unit": bulk creation), `act=release` (opens the release dialog: CrmLead's link).
import { addisDay, dayMonth } from './time';

export const UNIT_STATUS_KEYS = ['available', 'reserved', 'sold'] as const;
export type UnitStatusKey = (typeof UNIT_STATUS_KEYS)[number];
export const UNIT_STATUS_LABELS: Record<UnitStatusKey, string> = {
  available: 'Available',
  reserved: 'Reserved',
  sold: 'Sold',
};
/** The design's pills (`pc`). */
export const UNIT_STATUS_PILLS: Record<UnitStatusKey, string> = {
  available: 'p p-av',
  reserved: 'p p-rs',
  sold: 'p p-sd',
};
/** The status chips above the table (`stDefs`). */
export const STATUS_FILTERS = [
  ['all', 'All'],
  ['available', 'Available'],
  ['reserved', 'Reserved'],
  ['sold', 'Sold'],
] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number][0];

export const PAGE_SIZE = 50;
/** One batch of "Add unit" at most (all-or-nothing). */
export const BULK_MAX = 2000;
/** Reservations: "Extend 7 days", and the longest a reservation may run. */
export const EXTEND_DAYS = 7;
export const MAX_RESERVATION_DAYS = 180;
/** "Reserved on" may be backdated this far (the day the deposit was paid). */
export const MAX_BACKDATE_DAYS = 30;

export type AddMode = '' | 'generator' | 'csv';
export type InventoryQuery = {
  /** A project tile ('' = all projects). */
  project: string;
  status: StatusFilter;
  /** The selected unit: its code, or `<project>:<code>` ('' = the first unit listed). */
  unit: string;
  q: string;
  page: number;
  add: AddMode;
  /** A dialog to open on the selected unit (CrmLead's "Release reservation…"). */
  act: '' | 'release';
};

export const DEFAULT_INVENTORY_QUERY: InventoryQuery = {
  project: '',
  status: 'all',
  unit: '',
  q: '',
  page: 1,
  add: '',
  act: '',
};

const CODE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,31}$/;
/** A unit code as the database accepts it: letters and digits, then `.`, `_`, `/` or `-` (32 characters at most). */
export const validCode = (code: string) => CODE.test(code);

type Params = URLSearchParams | Record<string, string | string[] | undefined>;
const read = (p: Params, key: string): string => {
  const v = p instanceof URLSearchParams ? p.get(key) : p[key];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? '';
};

export function parseInventoryQuery(p: Params): InventoryQuery {
  const project = read(p, 'project');
  const status = read(p, 'status');
  const unit = read(p, 'unit');
  const add = read(p, 'add');
  const page = Number(read(p, 'page'));
  return {
    project: /^[\w-]{1,32}$/.test(project) ? project : '',
    status: STATUS_FILTERS.some(([k]) => k === status) ? (status as StatusFilter) : 'all',
    unit: parseUnitKey(unit) ? unit : '',
    q: read(p, 'q').slice(0, 80),
    page: Number.isInteger(page) && page > 1 && page < 10_000 ? page : 1,
    add: add === 'csv' ? 'csv' : add === 'generator' || add === '1' ? 'generator' : '',
    act: read(p, 'act') === 'release' ? 'release' : '',
  };
}

export function inventorySearch(q: Partial<InventoryQuery>): string {
  const full = { ...DEFAULT_INVENTORY_QUERY, ...q };
  const out = new URLSearchParams();
  if (full.project) out.set('project', full.project);
  if (full.status !== 'all') out.set('status', full.status);
  if (full.unit) out.set('unit', full.unit);
  if (full.q) out.set('q', full.q);
  if (full.page > 1) out.set('page', String(full.page));
  if (full.add) out.set('add', full.add);
  if (full.act) out.set('act', full.act);
  const s = out.toString();
  return s ? `?${s}` : '';
}

export const inventoryHref = (q: Partial<InventoryQuery> = {}) => `/admin/inventory${inventorySearch(q)}`;

/** The `unit` value of a unit: its code, or `<project>:<code>` when another project has a unit with that code. */
export const unitKey = (code: string, projectId: string, shared: boolean) => (shared ? `${projectId}:${code}` : code);

export function parseUnitKey(value: string): { projectId: string | null; code: string } | null {
  const m = /^(?:([\w-]{1,32}):)?(.+)$/.exec(value);
  if (!m || !validCode(m[2]!)) return null;
  return { projectId: m[1] ?? null, code: m[2]! };
}

/** A link to one unit in Units & reservations (the Schedule's Property, the customer profile's property). */
export const inventoryUnitHref = (code: string, projectId: string, shared = false) =>
  inventoryHref({ unit: unitKey(code, projectId, shared) });

// ── Wording ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** "21.4" (the design's `price`: millions of birr, one decimal), or "—". */
export const priceM = (etb: number | null | undefined) =>
  etb === null || etb === undefined ? '—' : (Math.round(etb / 100_000) / 10).toFixed(1);
/** "168", "112.5", or "—". */
export const m2Text = (m2: number | null | undefined) =>
  m2 === null || m2 === undefined ? '—' : String(Number(Number(m2).toFixed(1)));

/** "Expires in 3 days", "Expires tomorrow", "Expires today", or (past its expiry) "Expired: awaiting decision". */
export function leftText(expiresAt: Date, now: Date): string {
  if (expiresAt.getTime() <= now.getTime()) return 'Expired: awaiting decision';
  const days = addisDay(expiresAt) - addisDay(now);
  if (days <= 0) return 'Expires today';
  if (days === 1) return 'Expires tomorrow';
  return `Expires in ${days} days`;
}

/** "28 Oct → 4 Nov". */
export const resDates = (startsAt: Date, expiresAt: Date, now: Date) =>
  `${dayMonth(startsAt, now)} → ${dayMonth(expiresAt, now)}`;

/** The preview card's call to action (`pvCta`). */
export const PREVIEW_CTA: Record<UnitStatusKey, string> = {
  available: 'Book viewing →',
  reserved: 'Join waitlist →',
  sold: 'Notify me →',
};

/** The design's confirmation dialogs (`confirmMap`), plus confirming an expired reservation (same markup). */
export type ConfirmKind = 'release' | 'sold' | 'unsell' | 'expire';
export function confirmText(kind: ConfirmKind, code: string): { title: string; text: string; button: string } {
  switch (kind) {
    case 'release':
      return {
        title: 'Release this reservation?',
        text: 'The unit returns to Available on the website immediately and the lead is notified. This is recorded in the audit trail.',
        button: 'Release reservation',
      };
    case 'sold':
      return {
        title: `Mark ${code} as sold?`,
        text: 'The website will show Sold and the unit leaves search results. Only Sales Managers can reverse this.',
        button: 'Mark as sold',
      };
    case 'unsell':
      return {
        title: 'Return a sold unit to Available?',
        text: 'Use only to correct a mistake. A reason is required in the audit trail.',
        button: 'Return to Available',
      };
    case 'expire':
      return {
        title: `Confirm ${code}’s reservation has expired?`,
        text: 'The unit returns to Available on the website immediately and the agent is notified. This is recorded in the audit trail.',
        button: 'Confirm expiry',
      };
  }
}

// ── View types (server → island) ──────────────────────────────────────────────────────────────────────────────

export type ProjectTile = {
  id: string;
  name: string;
  area: string;
  av: number;
  rs: number;
  sd: number;
  /** The stack's widths in percent ("59.4"). */
  a: string;
  r: string;
  s: string;
  /** Leads and site visits of the last 30 days, in the user's scope. */
  leads: number;
  visits: number;
};

export type UnitRow = {
  id: string;
  key: string;
  code: string;
  projectId: string;
  /** "Bole Sky". */
  proj: string;
  type: string;
  m2: string;
  price: string;
  status: UnitStatusKey;
  views: number;
  enq: number;
  vis: number;
  /** On the website: the listing is published (a unit with a listing), else the unit is shown. */
  live: boolean;
  /** units.updated_at: a local change holds until the server's copy moves on. */
  version: string;
};

export type AuditItem = { id: string; t: string; s: string };

export type ReservationInfo = {
  id: string;
  leadId: string;
  /** "Bethlehem Assefa · GS-000117" (only the ID for a lead outside the user's scope). */
  lead: string;
  leadHref: string | null;
  /** "Hana G." */
  agent: string;
  agentId: string | null;
  /** "28 Oct → 4 Nov" */
  resDates: string;
  /** "Expires in 3 days" / "Expired: awaiting decision" */
  left: string;
  expired: boolean;
  expiresAt: string;
};

export type UnitPerms = {
  reserve: boolean;
  release: boolean;
  extend: boolean;
  expire: boolean;
  sell: boolean;
  unsell: boolean;
  website: boolean;
};

export type UnitDetail = {
  id: string;
  key: string;
  code: string;
  projectId: string;
  proj: string;
  type: string;
  m2: string;
  price: string;
  status: UnitStatusKey;
  live: boolean;
  listingId: string | null;
  /** The website page that shows the unit: its listing, else its project. */
  publicHref: string | null;
  reservation: ReservationInfo | null;
  audit: AuditItem[];
  can: UnitPerms;
  version: string;
};

export type LeadOption = {
  value: string;
  label: string;
  listingId: string | null;
  projectId: string | null;
  ownerId: string | null;
};
export type AgentOption = { value: string; label: string };

export type BulkProject = {
  id: string;
  name: string;
  types: { id: number; label: string; size: string; price: number | null }[];
};

export type InventoryData = {
  query: InventoryQuery;
  generatedAt: string;
  projects: ProjectTile[];
  filters: { key: StatusFilter; label: string; n: number }[];
  /** "all projects" / "Bole Sky" */
  projName: string;
  rows: UnitRow[];
  total: number;
  page: number;
  pages: number;
  selected: string | null;
  details: Record<string, UnitDetail>;
  /** Active reservations ending within 7 days, and those past their expiry (awaiting a decision). */
  expiring: number;
  pastExpiry: number;
  /** "last change 4 min ago" */
  syncText: string;
  leads: LeadOption[];
  agents: AgentOption[];
  dates: { today: string; inAWeek: string; minStart: string };
  perms: { status: boolean; decide: boolean; unsell: boolean; website: boolean; create: boolean };
  bulkProjects: BulkProject[];
  links: { listings: string; fullLog: string };
};

export type UnitPatch = Partial<Pick<UnitDetail, 'status' | 'live' | 'reservation'>> & { id: string };
export type InventoryAnswer =
  | {
      ok: true;
      message: string;
      unit?: UnitPatch;
      audit?: AuditItem[];
      /** The lead's stage (CrmLead's reserve dialog applies it). */
      patch?: { stage?: string };
      events?: unknown[];
    }
  | { ok: false; error: string; message: string; errors?: Record<string, string> };

// ── Bulk creation ("Add unit") ────────────────────────────────────────────────────────────────────────────────

/** The CSV columns, in the template's order; `project`, `code` and `unit_type` are required. */
export const CSV_COLUMNS = ['project', 'code', 'unit_type', 'building', 'floor', 'size_m2', 'price_etb'] as const;
export const CSV_TEMPLATE = `${CSV_COLUMNS.join(',')}\r\n`;

/** One unit to create, as typed (CSV cells or the generator's output). */
export type BulkInput = {
  project: string;
  code: string;
  type: string;
  building?: string;
  floor?: string;
  size?: string;
  price?: string;
};
export type BulkLine = BulkInput & { line: number; error: string | null };
export type BulkAnswer =
  | {
      ok: true;
      message: string;
      lines: BulkLine[];
      valid: number;
      invalid: number;
      /** Set once the units were created. */
      created?: number;
    }
  | { ok: false; error: string; message: string; errors?: Record<string, string>; lines?: BulkLine[] };

/** RFC 4180 CSV: quoted cells, "" inside quotes, CRLF or LF; blank lines skipped. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

const HEADER_ALIASES: Record<string, (typeof CSV_COLUMNS)[number]> = {
  project: 'project',
  project_id: 'project',
  code: 'code',
  unit: 'code',
  unit_code: 'code',
  unit_type: 'unit_type',
  type: 'unit_type',
  building: 'building',
  floor: 'floor',
  size: 'size_m2',
  size_m2: 'size_m2',
  m2: 'size_m2',
  price: 'price_etb',
  price_etb: 'price_etb',
};

/** The CSV's rows as units to create (line numbers count the header as line 1), or what is wrong with its header. */
export function csvUnits(text: string): { rows: (BulkInput & { line: number })[] } | { error: string } {
  const table = parseCsv(text);
  if (!table.length) return { error: 'The file is empty: add a header row and one row per unit.' };
  const header = table[0]!.map(
    (h) =>
      HEADER_ALIASES[
        h
          .trim()
          .toLowerCase()
          .replace(/[\s-]+/g, '_')
      ] ?? null,
  );
  for (const need of ['project', 'code', 'unit_type'] as const) {
    if (!header.includes(need)) return { error: `The header needs a “${need}” column (${CSV_COLUMNS.join(', ')}).` };
  }
  const at = (cells: string[], col: (typeof CSV_COLUMNS)[number]) => {
    const i = header.indexOf(col);
    return i < 0 ? '' : (cells[i] ?? '').trim();
  };
  return {
    rows: table.slice(1).map((cells, i) => ({
      line: i + 2,
      project: at(cells, 'project'),
      code: at(cells, 'code'),
      type: at(cells, 'unit_type'),
      building: at(cells, 'building'),
      floor: at(cells, 'floor'),
      size: at(cells, 'size_m2'),
      price: at(cells, 'price_etb'),
    })),
  };
}

export type GeneratorSpec = {
  project: string;
  type: string;
  building: string;
  floorFrom: number;
  floorTo: number;
  perFloor: number;
  /** `{floor}` = the floor (2 digits), `{n}` = the unit on its floor (2 digits), `{building}` = the building. */
  pattern: string;
  size: string;
  price: string;
};
export const DEFAULT_PATTERN = 'A-{floor}{n}';

const pad2 = (n: number) => (n < 0 ? `B${Math.abs(n)}` : String(n).padStart(2, '0'));
/** The generator's units: floors × units per floor, coded by the pattern ("A-{floor}{n}" → A-0101, A-0102…). */
export function generateUnits(spec: GeneratorSpec): (BulkInput & { line: number })[] | { error: string } {
  const { floorFrom, floorTo, perFloor } = spec;
  if (![floorFrom, floorTo, perFloor].every(Number.isInteger))
    return { error: 'Floors and units per floor are whole numbers.' };
  if (floorFrom < -5 || floorTo > 200 || floorTo < floorFrom)
    return { error: 'Choose floors from −5 to 200, lowest first.' };
  if (perFloor < 1 || perFloor > 99) return { error: 'Choose 1 to 99 units per floor.' };
  if (!spec.pattern.includes('{n}') && perFloor > 1)
    return { error: 'The code pattern needs {n} for more than one unit a floor.' };
  if (!spec.pattern.includes('{floor}') && floorTo > floorFrom)
    return { error: 'The code pattern needs {floor} for more than one floor.' };
  const count = (floorTo - floorFrom + 1) * perFloor;
  if (count > BULK_MAX) return { error: `That is ${count} units: add at most ${BULK_MAX} at a time.` };
  const out: (BulkInput & { line: number })[] = [];
  for (let floor = floorFrom; floor <= floorTo; floor++) {
    for (let n = 1; n <= perFloor; n++) {
      out.push({
        line: out.length + 1,
        project: spec.project,
        type: spec.type,
        code: spec.pattern
          .replaceAll('{floor}', pad2(floor))
          .replaceAll('{n}', pad2(n))
          .replaceAll('{building}', spec.building.trim())
          .trim(),
        building: spec.building.trim(),
        floor: String(floor),
        size: spec.size.trim(),
        price: spec.price.trim(),
      });
    }
  }
  return out;
}
