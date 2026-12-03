// The loan calculator's arithmetic (src/lib/loan.ts) and the Excel file its schedule is downloaded as
// (src/server/xlsx.ts).
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { loanPlan, rateText, validTerms, withinTerms } from '../../src/lib/loan';
import { xlsx, zip } from '../../src/server/xlsx';

describe('loanPlan', () => {
  it('amortises the loan in equal monthly installments that end at exactly 0', () => {
    // ETB 10,000,000 home, 30% down, 10 years at 12% a year: the textbook installment is 100,429.66.
    const p = loanPlan({ priceEtb: 10_000_000, downPercent: 30, years: 10, ratePercent: 12 });
    expect(p).toMatchObject({ down: 3_000_000, loan: 7_000_000, months: 120, monthly: 100_430 });
    expect(p.rows).toHaveLength(120);
    expect(p.rows[0]).toEqual({ month: 1, payment: 100_430, principal: 30_430, interest: 70_000, balance: 6_969_570 });
    expect(p.rows.at(-1)!.balance).toBe(0);
    // Every installment is the regular one, but the last (it settles what rounding left).
    expect(p.rows.slice(0, -1).every((r) => r.payment === p.monthly)).toBe(true);
    expect(p.rows.at(-1)!.payment).toBeLessThanOrEqual(p.monthly);
    expect(p.rows.every((r) => r.payment === r.principal + r.interest)).toBe(true);
    expect(p.rows.reduce((a, r) => a + r.principal, 0)).toBe(p.loan);
    expect(p.totalInterest).toBe(p.rows.reduce((a, r) => a + r.interest, 0));
    expect(p.totalPaid).toBe(p.down + p.loan + p.totalInterest);
    // 120 × 100,429.66 − 7,000,000 = 5,051,559 of interest over the ten years.
    expect(Math.round(p.totalInterest / 1000)).toBe(5052);
  });

  it('without interest, splits the loan into equal parts', () => {
    const p = loanPlan({ priceEtb: 9_500_000, downPercent: 20, years: 5, ratePercent: 0 });
    expect(p).toMatchObject({ down: 1_900_000, loan: 7_600_000, months: 60, monthly: 126_667, totalInterest: 0 });
    expect(p.totalPaid).toBe(9_500_000);
    expect(p.rows.at(-1)).toMatchObject({ month: 60, balance: 0 });
    expect(p.rows.at(-1)!.payment).toBe(7_600_000 - 59 * 126_667);
  });

  it('paid in full, has nothing to schedule', () => {
    const p = loanPlan({ priceEtb: 5_000_000, downPercent: 100, years: 3, ratePercent: 15 });
    expect(p).toMatchObject({ down: 5_000_000, loan: 0, monthly: 0, totalInterest: 0, totalPaid: 5_000_000 });
    expect(p.rows).toEqual([]);
  });

  it('keeps a visitor’s choice within the listing’s terms', () => {
    const terms = { minDownPercent: 30, maxYears: 15, ratePercent: 16.5 };
    expect(validTerms(terms)).toBe(true);
    expect(withinTerms(terms, 10, 40)).toEqual({ downPercent: 30, years: 15 });
    expect(withinTerms(terms, 99, 0)).toEqual({ downPercent: 95, years: 1 });
    expect(withinTerms(terms, 45.4, 7.6)).toEqual({ downPercent: 45, years: 8 });
    expect(withinTerms(terms, Number.NaN, Number.NaN)).toEqual({ downPercent: 30, years: 15 });
    expect(validTerms({ minDownPercent: 30, maxYears: 0, ratePercent: 10 })).toBe(false);
    expect(validTerms({ minDownPercent: 96, maxYears: 10, ratePercent: 10 })).toBe(false);
    expect(validTerms({ minDownPercent: 30, maxYears: 10, ratePercent: -1 })).toBe(false);
    expect(validTerms({ minDownPercent: 30.5, maxYears: 10, ratePercent: 10 })).toBe(false);
    expect(validTerms(null)).toBe(false);
    expect([rateText(16.5), rateText(16), rateText(0)]).toEqual(['16.5%', '16%', '0%']);
  });
});

/** Reads a ZIP back: its files by name (the central directory, then each deflated entry). */
function unzip(file: Buffer): Record<string, string> {
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = file.readUInt16LE(end + 10);
  let at = file.readUInt32LE(end + 16);
  const out: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    expect(file.readUInt32LE(at)).toBe(0x02014b50);
    const packed = file.readUInt32LE(at + 20);
    const size = file.readUInt32LE(at + 24);
    const nameLength = file.readUInt16LE(at + 28);
    const local = file.readUInt32LE(at + 42);
    const name = file.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const dataAt = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
    const data = inflateRawSync(file.subarray(dataAt, dataAt + packed));
    expect(data.length).toBe(size);
    out[name] = data.toString('utf8');
    at += 46 + nameLength;
  }
  return out;
}

describe('xlsx', () => {
  it('writes a ZIP that reads back, whatever the content', () => {
    const files = unzip(zip([{ name: 'a/ለ.txt', data: Buffer.from('ሰላም '.repeat(500)) }]));
    expect(Object.keys(files)).toEqual(['a/ለ.txt']);
    expect(files['a/ለ.txt']).toBe('ሰላም '.repeat(500));
  });

  it('writes one sheet of text and numbers; text can never be read as a formula or as markup', () => {
    const file = xlsx({
      name: 'Loan: GS-P-0142 [draft]',
      widths: [12, 20],
      rows: [
        [
          { v: 'Month', bold: true },
          { v: 'Installment', bold: true },
        ],
        [1, { v: 100430, money: true }],
        ['=HYPERLINK("http://x")', '<b>&"quoted"</b>'],
        [null, 'ሰላም'],
      ],
    });
    expect(file.subarray(0, 2).toString('latin1')).toBe('PK');
    const parts = unzip(file);
    expect(Object.keys(parts)).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    expect(parts['xl/workbook.xml']).toContain('<sheet name="Loan  GS-P-0142  draft " sheetId="1" r:id="rId1"/>');
    const sheet = parts['xl/worksheets/sheet1.xml']!;
    expect(sheet).toContain('<col min="2" max="2" width="20" customWidth="1"/>');
    expect(sheet).toContain('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Month</t></is></c>');
    expect(sheet).toContain('<c r="A2"><v>1</v></c><c r="B2" s="2"><v>100430</v></c>');
    // A formula-looking text is a string cell; markup is escaped.
    expect(sheet).toContain(
      '<c r="A3" t="inlineStr"><is><t xml:space="preserve">=HYPERLINK(&quot;http://x&quot;)</t></is></c>',
    );
    expect(sheet).toContain('&lt;b&gt;&amp;&quot;quoted&quot;&lt;/b&gt;');
    expect(sheet).not.toContain('<f>');
    expect(sheet).toContain('<row r="4"><c r="B4" t="inlineStr"><is><t xml:space="preserve">ሰላም</t></is></c></row>');
  });
});
