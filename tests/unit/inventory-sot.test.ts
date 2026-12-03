// Req §6, acceptance criterion 9: a unit's status (`units.status`) has one source, and it changes only inside
// src/server/inventory/* (setUnitStatus, in the transaction that writes the reservation or sale, the lead's stage and
// the audit event, then refreshes the website). This test reads the code: no other module writes the `units` table,
// with Drizzle or raw SQL. (The seed, in scripts/, creates the sample inventory.)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  generateUnits,
  parseCsv,
  csvUnits,
  leftText,
  parseInventoryQuery,
  priceM,
  unitKey,
} from '../../src/lib/crm/inventory';

const ROOT = join(__dirname, '..', '..');
const SRC = join(ROOT, 'src');
const INVENTORY = join(SRC, 'server', 'inventory');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** Drizzle's `update(t.units)` / `insert(units)`, or SQL `update units` / `insert into units`. */
const WRITES = [
  /\b(?:update|insert|delete)\(\s*(?:t\.)?units\s*\)/,
  /\b(?:update|insert\s+into|delete\s+from)\s+`?units`?\b/i,
];

describe('units.status, the single source of truth', () => {
  it('is written only by src/server/inventory/*', () => {
    const offenders = files(SRC)
      .filter((f) => !f.startsWith(INVENTORY))
      .filter((f) => WRITES.some((re) => re.test(readFileSync(f, 'utf8'))))
      .map((f) => relative(ROOT, f));
    expect(offenders).toEqual([]);
  });

  it('has one writer of the status inside src/server/inventory/*', () => {
    const setters = files(INVENTORY).filter((f) => /\.set\(\{\s*status:\s*to\b/.test(readFileSync(f, 'utf8')));
    expect(setters.map((f) => relative(ROOT, f).replaceAll('\\', '/'))).toEqual(['src/server/inventory/units.ts']);
  });
});

describe('the screen’s pure helpers', () => {
  it('reads and writes the URL', () => {
    expect(
      parseInventoryQuery({ project: 'bole', status: 'reserved', unit: 'bole:2B-001', page: '3', add: '1' }),
    ).toEqual({ project: 'bole', status: 'reserved', unit: 'bole:2B-001', q: '', page: 3, add: 'generator', act: '' });
    expect(parseInventoryQuery({ status: 'lost', unit: 'bad unit!', page: '-2', act: 'release' })).toMatchObject({
      status: 'all',
      unit: '',
      page: 1,
      act: 'release',
    });
    expect(unitKey('B-1204', 'bole', false)).toBe('B-1204');
    expect(unitKey('2B-001', 'bole', true)).toBe('bole:2B-001');
  });

  it('words prices and expiries as the design does', () => {
    expect(priceM(21_400_000)).toBe('21.4');
    expect(priceM(48_000_000)).toBe('48.0');
    expect(priceM(null)).toBe('—');
    const now = new Date('2026-11-01T09:00:00Z');
    expect(leftText(new Date('2026-11-04T20:59:00Z'), now)).toBe('Expires in 3 days');
    expect(leftText(new Date('2026-11-02T20:59:00Z'), now)).toBe('Expires tomorrow');
    expect(leftText(new Date('2026-11-01T20:59:00Z'), now)).toBe('Expires today');
    expect(leftText(new Date('2026-11-01T08:00:00Z'), now)).toBe('Expired: awaiting decision');
  });

  it('parses a CSV with quotes and a byte-order mark, and names a missing column', () => {
    expect(parseCsv('﻿a,"b, c","d ""e"""\r\n\r\n1,2,3\n')).toEqual([
      ['a', 'b, c', 'd "e"'],
      ['1', '2', '3'],
    ]);
    expect(csvUnits('project,code\nbole,X-1')).toEqual({ error: expect.stringMatching(/“unit_type” column/) });
    expect(csvUnits('Project,Unit code,Type,Floor\nbole,X-1,3 bed,4')).toEqual({
      rows: [{ line: 2, project: 'bole', code: 'X-1', type: '3 bed', building: '', floor: '4', size: '', price: '' }],
    });
  });

  it('generates floors × units with the pattern', () => {
    const rows = generateUnits({
      project: 'bole',
      type: '3 bed',
      building: '',
      floorFrom: 11,
      floorTo: 12,
      perFloor: 2,
      pattern: 'B-{floor}{n}',
      size: '',
      price: '',
    });
    expect(Array.isArray(rows) && rows.map((r) => [r.code, r.floor])).toEqual([
      ['B-1101', '11'],
      ['B-1102', '11'],
      ['B-1201', '12'],
      ['B-1202', '12'],
    ]);
    expect(
      generateUnits({
        project: 'p',
        type: 't',
        building: '',
        floorFrom: 1,
        floorTo: 2,
        perFloor: 1,
        pattern: 'A',
        size: '',
        price: '',
      }),
    ).toEqual({ error: 'The code pattern needs {floor} for more than one floor.' });
  });
});
