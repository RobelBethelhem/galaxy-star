// "Add unit": loading real inventory in bulk (plan Phase 3: "bulk unit creation (CSV / generator) so the client can
// load real inventory"). Two sources, one check:
// - a CSV (`project, code, unit_type, building, floor, size_m2, price_etb`: one row per unit; the template is
//   CSV_TEMPLATE in src/lib/crm/inventory.ts);
// - the generator: one project and unit type, floors × units per floor, codes from a pattern ("A-{floor}{n}").
// `previewUnits` checks every row and answers each one's error (nothing is written); `createUnits` checks again and
// writes all the rows or none, in one transaction, each new unit Available with its `unit.created` audit event, then
// refreshes the website (availability counts). Who: `catalogue.create` (Super Admin, Sales Manager, Content Editor).
import 'server-only';
import { syncSoldOut } from './sold-out';
import { and, inArray, or, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as z from 'zod';
import {
  BULK_MAX,
  csvUnits,
  generateUnits,
  validCode,
  type BulkAnswer,
  type BulkInput,
  type BulkLine,
} from '@/lib/crm/inventory';
import { audit } from '@/server/audit';
import type { CrmUser } from '@/server/auth/guards';
import { can } from '@/server/auth/permissions';
import * as t from '@/server/db/schema';
import type { Database, DbOrTx } from '@/server/db/types';
import { refreshWebsite } from './website';

const FORBIDDEN = { ok: false, status: 403, error: 'forbidden', message: 'You don’t have access to do that.' } as const;
type Refusal = Extract<BulkAnswer, { ok: false }> & { status: 400 | 403 | 409 };
export type BulkOutcome = (Extract<BulkAnswer, { ok: true }> & { status: 200 | 201 }) | Refusal;

const bodySchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('csv'), csv: z.string().max(1_000_000) }),
  z.object({
    mode: z.literal('generator'),
    project: z.string().max(32),
    type: z.string().max(60),
    building: z.string().max(60).default(''),
    floorFrom: z.coerce.number(),
    floorTo: z.coerce.number(),
    perFloor: z.coerce.number(),
    pattern: z.string().max(40),
    size: z.string().max(20).default(''),
    price: z.string().max(20).default(''),
  }),
]);

/** The rows a request asks for, or why it can't be read. */
function rowsOf(input: unknown): { rows: (BulkInput & { line: number })[]; source: 'csv' | 'generator' } | Refusal {
  const parsed = bodySchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, status: 400, error: 'invalid', message: 'Upload a CSV file or fill in the generator.' };
  }
  const b = parsed.data;
  const out = b.mode === 'csv' ? csvUnits(b.csv) : generateUnits(b);
  if ('error' in out) return { ok: false, status: 400, error: 'invalid', message: out.error };
  const rows = Array.isArray(out) ? out : out.rows;
  if (!rows.length) return { ok: false, status: 400, error: 'invalid', message: 'There are no units to add.' };
  if (rows.length > BULK_MAX) {
    return {
      ok: false,
      status: 400,
      error: 'too_many',
      message: `That is ${rows.length} units: add at most ${BULK_MAX} at a time.`,
    };
  }
  return { rows, source: b.mode };
}

/** "21400000", "21,400,000", "21.4M" → 21400000; '' → null; anything else → NaN. */
function money(text: string): number | null {
  const s = text.replace(/[\s,]/g, '').replace(/^ETB/i, '');
  if (!s) return null;
  const m = /^(\d+(?:\.\d+)?)([mM])?$/.exec(s);
  if (!m) return Number.NaN;
  return Math.round(Number(m[1]) * (m[2] ? 1_000_000 : 1));
}

type Checked = {
  lines: BulkLine[];
  units: (typeof t.units.$inferInsert)[];
};

/** Checks every row against the database: the project, its unit type, a code no unit of the project has, the numbers. */
async function check(db: DbOrTx, rows: (BulkInput & { line: number })[]): Promise<Checked> {
  const projectKeys = [...new Set(rows.map((r) => r.project.trim().toLowerCase()).filter(Boolean))];
  const projects = projectKeys.length
    ? await db
        .select({ id: t.projects.id, name: t.projects.name, slug: t.projects.slug })
        .from(t.projects)
        .where(
          or(
            inArray(sql`lower(${t.projects.id})`, projectKeys),
            inArray(sql`lower(${t.projects.name})`, projectKeys),
            inArray(sql`lower(${t.projects.slug})`, projectKeys),
          ),
        )
    : [];
  const projectOf = (key: string) => {
    const k = key.trim().toLowerCase();
    return projects.find((p) => p.id.toLowerCase() === k || p.name.toLowerCase() === k || p.slug.toLowerCase() === k);
  };
  const ids = projects.map((p) => p.id);
  const [types, existing] = ids.length
    ? await Promise.all([
        db
          .select({
            id: t.unitTypes.id,
            projectId: t.unitTypes.projectId,
            label: t.unitTypes.label,
            size: t.unitTypes.sizeM2,
            price: t.unitTypes.basePriceEtb,
          })
          .from(t.unitTypes)
          .where(inArray(t.unitTypes.projectId, ids)),
        db
          .select({ projectId: t.units.projectId, code: t.units.code })
          .from(t.units)
          .where(
            and(
              inArray(t.units.projectId, ids),
              inArray(t.units.code, [...new Set(rows.map((r) => r.code.trim()))].filter(Boolean).slice(0, BULK_MAX)),
            ),
          ),
      ])
    : [[], []];
  const taken = new Set(existing.map((u) => `${u.projectId}|${u.code.toLowerCase()}`));
  const seen = new Map<string, number>();
  const lines: BulkLine[] = [];
  const units: (typeof t.units.$inferInsert)[] = [];
  for (const r of rows) {
    const code = r.code.trim();
    const building = (r.building ?? '').trim();
    const project = projectOf(r.project);
    const type = project
      ? types.find((x) => x.projectId === project.id && x.label.toLowerCase() === r.type.trim().toLowerCase())
      : undefined;
    const floor = (r.floor ?? '').trim();
    const size = (r.size ?? '').trim();
    const price = money(r.price ?? '');
    let error: string | null = null;
    const key = project ? `${project.id}|${code.toLowerCase()}` : '';
    if (!r.project.trim()) error = 'Name the project.';
    else if (!project) error = `No project “${r.project.trim()}”.`;
    else if (!r.type.trim()) error = 'Name the unit type.';
    else if (!type) {
      const labels = types.filter((x) => x.projectId === project.id).map((x) => x.label);
      error = `${project.name} has no unit type “${r.type.trim()}”${labels.length ? ` (${labels.join(', ')})` : ''}.`;
    } else if (!code) error = 'Give the unit a code.';
    else if (!validCode(code)) error = 'Use letters, digits and - . _ / in the code (32 at most).';
    else if (taken.has(key)) error = `${project.name} already has a unit ${code}.`;
    else if (seen.has(key)) error = `${code} is also on line ${seen.get(key)}.`;
    else if (floor && !/^-?\d{1,3}$/.test(floor)) error = 'The floor is a whole number.';
    else if (floor && (Number(floor) < -5 || Number(floor) > 200)) error = 'Choose a floor from −5 to 200.';
    else if (size && !(/^\d{1,6}(\.\d)?$/.test(size) && Number(size) > 0))
      error = 'The size is in m², e.g. 112 or 112.5.';
    else if (Number.isNaN(price) || (price !== null && (price < 1 || price > 1e12))) {
      error = 'The price is in birr, e.g. 12900000 or 12.9M.';
    } else if (building.length > 60) error = 'Keep the building under 60 characters.';
    if (key && !seen.has(key)) seen.set(key, r.line);
    lines.push({ ...r, code, building, floor, size, price: r.price?.trim() ?? '', error });
    if (!error && project && type) {
      units.push({
        id: randomUUID(),
        projectId: project.id,
        unitTypeId: type.id,
        code,
        building: building || null,
        floor: floor ? Number(floor) : null,
        sizeM2: size ? Number(size) : type.size === null ? null : Number(type.size),
        priceEtb: price ?? type.price ?? null,
        status: 'available',
        onWebsite: true,
      });
    }
  }
  return { lines, units };
}

const summary = (lines: BulkLine[]) => {
  const invalid = lines.filter((l) => l.error).length;
  return { valid: lines.length - invalid, invalid };
};

/** Checks the rows and answers each one's error; writes nothing. */
export async function previewUnits(db: Database, user: CrmUser, input: unknown): Promise<BulkOutcome> {
  if (!can(user, 'catalogue.create')) return FORBIDDEN;
  const got = rowsOf(input);
  if ('ok' in got) return got;
  const { lines } = await check(db, got.rows);
  const { valid, invalid } = summary(lines);
  return {
    ok: true,
    status: 200,
    message: invalid
      ? `${invalid} of ${lines.length} rows need a fix: nothing is added until every row is right.`
      : `${valid} unit${valid === 1 ? '' : 's'} ready to add, all Available.`,
    lines,
    valid,
    invalid,
  };
}

/** Adds every row, or none: all Available, each audited (`unit.created`). */
export async function createUnits(db: Database, user: CrmUser, input: unknown, now = new Date()): Promise<BulkOutcome> {
  if (!can(user, 'catalogue.create')) return FORBIDDEN;
  const got = rowsOf(input);
  if ('ok' in got) return got;
  const batch = randomUUID();
  const outcome = await db
    .transaction(async (tx): Promise<BulkOutcome> => {
      const { lines, units } = await check(tx, got.rows);
      const { valid, invalid } = summary(lines);
      if (invalid) {
        return {
          ok: false,
          status: 400,
          error: 'invalid_rows',
          message: `${invalid} of ${lines.length} rows need a fix: no units were added.`,
          lines,
        };
      }
      const rows = units.map((u) => ({ ...u, createdAt: now, updatedAt: now }));
      for (let i = 0; i < rows.length; i += 500) await tx.insert(t.units).values(rows.slice(i, i + 500));
      for (const projectId of new Set(rows.map((u) => u.projectId))) {
        await syncSoldOut(tx, { id: user.actor.id, ip: user.ip }, projectId, now);
      }
      for (const u of rows) {
        await audit(tx, {
          actorId: user.actor.id,
          action: 'unit.created',
          entity: 'unit',
          entityId: u.id!,
          after: {
            code: u.code,
            projectId: u.projectId,
            unitTypeId: u.unitTypeId,
            building: u.building,
            floor: u.floor,
            sizeM2: u.sizeM2,
            priceEtb: u.priceEtb,
            source: got.source,
            batch,
          },
          ip: user.ip,
          at: now,
        });
      }
      return {
        ok: true,
        status: 201,
        message: `${valid} unit${valid === 1 ? '' : 's'} added, all Available · recorded in the audit trail`,
        lines,
        valid,
        invalid: 0,
        created: valid,
      };
    })
    .catch((e: unknown) => {
      const err = e as { code?: string; cause?: { code?: string } };
      if ((err.cause?.code ?? err.code) === 'ER_DUP_ENTRY') {
        return {
          ok: false as const,
          status: 409 as const,
          error: 'conflict',
          message: 'Someone added a unit with one of these codes a moment ago: check again.',
        };
      }
      throw e;
    });
  if (outcome.ok) refreshWebsite();
  return outcome;
}

/** The projects and unit types the generator offers (with each type's size and base price as defaults). */
export async function bulkProjects(db: DbOrTx) {
  const [projects, types] = await Promise.all([
    db
      .select({ id: t.projects.id, name: t.projects.name })
      .from(t.projects)
      .orderBy(t.projects.sortOrder, t.projects.name),
    db
      .select({
        id: t.unitTypes.id,
        projectId: t.unitTypes.projectId,
        label: t.unitTypes.label,
        size: t.unitTypes.sizeM2,
        price: t.unitTypes.basePriceEtb,
      })
      .from(t.unitTypes)
      .orderBy(t.unitTypes.sort, t.unitTypes.id),
  ]);
  return projects.map((p) => ({
    id: p.id,
    name: p.name,
    types: types
      .filter((x) => x.projectId === p.id)
      .map((x) => ({ id: x.id, label: x.label, size: x.size === null ? '' : String(Number(x.size)), price: x.price })),
  }));
}
