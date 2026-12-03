// The Reports screen's pure parts (src/lib/crm/reports.ts, the Reports' periods in src/lib/crm/period.ts): the seven
// reports, the audit filters, the acceptance criteria and the security checklist against the design's own values;
// the URL state; the design's bar maths; and the periods (last 30 days, quarter, year to date, a custom range).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPORT_PERIODS, addisDateStart, reportSpan, yearStart } from '../../src/lib/crm/period';
import {
  AUDIT_FILTERS,
  CRITERIA,
  DEFAULT_REPORTS_QUERY,
  REPORTS,
  SECURITY_CHECKS,
  auditCsvHref,
  barRows,
  parseReportsQuery,
  reportCsvHref,
  reportsHref,
  reportsSearch,
} from '../../src/lib/crm/reports';

const DESIGN = readFileSync(join(process.cwd(), 'docs', 'design-handoff', 'design', 'CrmReports.dc.html'), 'utf8');
// Wednesday 4 November 2026, 14:30 in Addis Ababa (11:30 UTC).
const NOW = new Date('2026-11-04T11:30:00Z');
const addis = (d: Date) => new Date(d.getTime() + 3 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ');
const AGENT = 'u:0b6f3c1e-1d2a-4c3b-9e8f-7a6b5c4d3e2f';

describe('the design’s content', () => {
  it('has the seven reports of the design, in its order, with their columns', () => {
    const reps = [...DESIGN.matchAll(/R\('([^']+)', '([^']+)', '([^']+)', '([^']+)', '([^']+)', \[/g)].map((m) =>
      m.slice(1, 6),
    );
    expect(reps).toHaveLength(7);
    expect(REPORTS.map((r) => [r.title, r.desc, r.dim, r.measure, r.extraHead])).toEqual(reps);
    // The design opens on its seventh report.
    expect(DESIGN).toContain('rep: 6');
    expect(DEFAULT_REPORTS_QUERY.report).toBe(REPORTS[6]!.key);
  });

  it('has the design’s periods and audit filter buttons', () => {
    const periods = /<span[^>]*>Period<\/span><select class="sel">(.*?)<\/select>/.exec(DESIGN)![1]!;
    expect(REPORT_PERIODS.map((p) => p.label)).toEqual(
      [...periods.matchAll(/<option>([^<]+)<\/option>/g)].map((m) => m[1]),
    );
    const auF = /const auF = \[(.*?)\];/.exec(DESIGN)![1]!;
    expect(AUDIT_FILTERS.map((f) => [f.key, f.label])).toEqual(
      [...auF.matchAll(/\['(\w+)', '([^']+)'\]/g)].map((m) => [m[1], m[2]]),
    );
  });

  it('lists the 14 acceptance criteria as the design words them, with real routes', () => {
    const crit = /const crit = \[(.*?)\n\s*\];/s.exec(DESIGN)![1]!;
    const items = [...crit.matchAll(/\['([^']+)', '([^']+)', this\.CPX\.(\w+)\]/g)].map((m) => [m[1], m[2]]);
    expect(items).toHaveLength(14);
    expect(CRITERIA.map((c) => [c.t, c.where])).toEqual(items);
    for (const c of CRITERIA) expect(c.href).toMatch(/^\/(admin(\/[a-z-]+)?(#[a-z-]+)?)?$/);
  });

  it('keeps the design’s five security checks, ticked only when the system really does them', () => {
    const titles = [...DESIGN.matchAll(/<div class="chk"[^>]*>.*?<strong>([^<]+)<\/strong>/g)].map((m) =>
      m[1]!.replace(/&amp;/g, '&'),
    );
    expect(SECURITY_CHECKS.map((c) => c.title)).toEqual(titles);
    expect(SECURITY_CHECKS.filter((c) => c.ok).map((c) => c.title)).toEqual([
      'Demo credentials & autofill removed',
      'Every API endpoint requires login + role',
    ]);
  });
});

describe('the URL state', () => {
  it('opens on the design’s defaults and leaves them out of the URL', () => {
    expect(parseReportsQuery({})).toEqual(DEFAULT_REPORTS_QUERY);
    expect(DEFAULT_REPORTS_QUERY).toMatchObject({ report: 'lost', period: '30d', au: 'all', aup: 1 });
    expect(reportsHref()).toBe('/admin/reports');
    expect(reportsHref(DEFAULT_REPORTS_QUERY)).toBe('/admin/reports');
  });

  it('reads every filter and ignores what isn’t valid', () => {
    const q = parseReportsQuery(
      new URLSearchParams({
        report: 'source',
        period: 'custom',
        from: '2026-10-01',
        to: '2026-10-31',
        agent: AGENT,
        project: 'bole-sky',
        by: 'campaign',
        touch: 'last',
        au: 'user',
        q: '  liya  ',
        auFrom: '2026-10-01',
        auTo: '2026-10-31',
        aup: '3',
      }),
    );
    expect(q).toEqual({
      report: 'source',
      period: 'custom',
      from: '2026-10-01',
      to: '2026-10-31',
      agent: AGENT,
      project: 'bole-sky',
      by: 'campaign',
      touch: 'last',
      au: 'user',
      q: 'liya',
      auFrom: '2026-10-01',
      auTo: '2026-10-31',
      aup: 3,
    });
    expect(
      parseReportsQuery({
        report: 'pdf',
        period: 'all',
        from: '1 Oct',
        agent: 'selam',
        project: 'Bole Sky!',
        by: 'agent',
        touch: 'linear',
        au: 'login',
        aup: '-2',
      }),
    ).toEqual(DEFAULT_REPORTS_QUERY);
    expect(parseReportsQuery({ aup: '1.5' }).aup).toBe(1);
    expect(parseReportsQuery({ q: 'x'.repeat(300) }).q).toHaveLength(100);
    // A repeated parameter: the first one.
    expect(parseReportsQuery({ report: ['sales', 'lost'] }).report).toBe('sales');
  });

  it('round-trips through the URL, keeping a custom range’s dates only with it', () => {
    const q = {
      ...DEFAULT_REPORTS_QUERY,
      report: 'sales' as const,
      period: 'custom' as const,
      from: '2026-10-01',
      to: '2026-10-15',
    };
    expect(reportsHref(q)).toBe('/admin/reports?report=sales&period=custom&from=2026-10-01&to=2026-10-15');
    expect(parseReportsQuery(new URLSearchParams(reportsSearch(q)))).toEqual(q);
    expect(reportsSearch({ period: 'quarter', from: '2026-10-01', to: '2026-10-15' })).toBe('?period=quarter');
  });

  it('builds the CSV links from the report’s filters and the audit log’s', () => {
    const q = parseReportsQuery({
      report: 'source',
      period: 'ytd',
      agent: AGENT,
      by: 'channel',
      au: 'status',
      q: 'GS-000125',
      auFrom: '2026-11-01',
      aup: '2',
    });
    expect(reportCsvHref(q)).toBe(
      `/api/crm/reports/source/csv?period=ytd&agent=${encodeURIComponent(AGENT)}&by=channel`,
    );
    expect(auditCsvHref(q)).toBe('/api/crm/audit/export?au=status&q=GS-000125&auFrom=2026-11-01');
    expect(reportCsvHref(DEFAULT_REPORTS_QUERY)).toBe('/api/crm/reports/lost/csv');
    expect(auditCsvHref(DEFAULT_REPORTS_QUERY)).toBe('/api/crm/audit/export');
  });
});

describe('the design’s bar maths', () => {
  it('gives the design’s widths, shares and delays (its Lost lead sample)', () => {
    const sample: [string, number][] = [
      ['Budget too low', 13],
      ['No response after 5 attempts', 10],
      ['Bought elsewhere', 7],
      ['Location not suitable', 5],
      ['Timing — not buying now', 4],
      ['Financing not available', 2],
    ];
    const { total, rows } = barRows(sample.map(([label, v]) => ({ label, v, extra: '' })));
    expect(total).toBe(41);
    expect(rows.map((r) => [r.w, r.share, r.d])).toEqual([
      ['100.0', 32, '0.00'],
      ['76.9', 24, '0.06'],
      ['53.8', 17, '0.12'],
      ['38.5', 12, '0.18'],
      ['30.8', 10, '0.24'],
      ['15.4', 5, '0.30'],
    ]);
  });

  it('draws empty bars, not NaN, when every value is 0', () => {
    const { total, rows } = barRows([
      { label: 'Active', v: 0, extra: '—' },
      { label: 'Expired', v: 0, extra: '—' },
    ]);
    expect(total).toBe(0);
    expect(rows.map((r) => [r.w, r.share])).toEqual([
      ['0.0', 0],
      ['0.0', 0],
    ]);
    expect(barRows([])).toEqual({ total: 0, rows: [] });
  });
});

describe('the Reports’ periods (Addis Ababa)', () => {
  it('counts the last 30 days and this quarter as the Dashboard does', () => {
    const m = reportSpan('30d', NOW);
    expect(addis(m.start)).toBe('2026-10-06 00:00');
    expect(m.end).toEqual(NOW);
    expect(m.title).toBe('Last 30 days');
    expect(addis(reportSpan('quarter', NOW).start)).toBe('2026-10-01 00:00');
  });

  it('runs the year from 1 January, against as far into last year', () => {
    const y = reportSpan('ytd', NOW);
    expect(addis(y.start)).toBe('2026-01-01 00:00');
    expect(y.end).toEqual(NOW);
    expect(addis(y.prevStart)).toBe('2025-01-01 00:00');
    expect(addis(y.prevEnd)).toBe('2025-11-04 14:30');
    expect(y.title).toBe('Year to date');
    // New Year's Day 01:00 in Addis is still 31 Dec in UTC: the year follows Addis.
    expect(addis(yearStart(new Date('2026-12-31T22:00:00Z')))).toBe('2027-01-01 00:00');
  });

  it('takes a custom range’s days whole (both inclusive), against as many days before', () => {
    const c = reportSpan('custom', NOW, '2026-10-01', '2026-10-31');
    expect(addis(c.start)).toBe('2026-10-01 00:00');
    expect(new Date(c.end.getTime() + 3 * 3_600_000).toISOString()).toBe('2026-10-31T23:59:59.999Z');
    expect(addis(c.prevStart)).toBe('2026-08-31 00:00');
    expect(new Date(c.prevEnd.getTime() + 3 * 3_600_000).toISOString()).toBe('2026-09-30T23:59:59.999Z');
    expect(c.title).toBe('1 Oct – 31 Oct');
    // One day; last year's dates carry their year.
    const one = reportSpan('custom', NOW, '2025-12-25', '2025-12-25');
    expect(one.end.getTime() - one.start.getTime()).toBe(86_400_000 - 1);
    expect(one.title).toBe('25 Dec 2025 – 25 Dec 2025');
  });

  it('falls back to the last 30 days for a custom range that isn’t valid', () => {
    for (const [from, to] of [
      ['', ''],
      ['2026-10-31', '2026-10-01'],
      ['2026-02-30', '2026-03-01'],
      ['2026-10-01', 'today'],
    ]) {
      expect(reportSpan('custom', NOW, from, to)).toEqual(reportSpan('30d', NOW));
    }
  });

  it('reads an Addis day as its midnight, and only real dates', () => {
    expect(addisDateStart('2026-11-03')?.toISOString()).toBe('2026-11-02T21:00:00.000Z');
    expect(addisDateStart('2026-02-29')).toBeNull();
    expect(addisDateStart('2028-02-29')?.toISOString()).toBe('2028-02-28T21:00:00.000Z');
    expect(addisDateStart('3 Nov')).toBeNull();
  });
});
