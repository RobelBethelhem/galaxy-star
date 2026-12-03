// CSV for every CRM export (the Leads inbox, the Pipeline's selection, the reports, the audit log): quoted cells,
// formulas defused, a UTF-8 byte-order mark (so spreadsheet apps read Amharic and "→" correctly), CRLF lines.
// No `server-only`: pure.

/** One quoted cell; a cell starting like a formula gets a leading quote, so spreadsheet apps never run it. */
export const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** The file: the header row and the already joined lines. */
export const csvText = (header: unknown[], lines: string[]) =>
  `﻿${[header.map(csvCell).join(','), ...lines].join('\r\n')}\r\n`;

/** A CSV download response (no-store is added by crmRoute). */
export function csvResponse(csv: string, filename: string, headers: Record<string, string> = {}): Response {
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      ...headers,
    },
  });
}
