import { detect } from '../attachments/file-type.js';
import { containsCardNumber } from '../security/card-numbers.js';
import { csvFile, DEMONSTRATION_LINE, fileName, pdf, pdfFile, textFile } from './seed-fintech-evidence.js';

/**
 * The fintech demonstration client's evidence files: each must be a file
 * `POST /attachments` takes (its kind decided from its bytes and its
 * extension), and say that it is invented.
 */
describe('the fintech seed’s evidence files', () => {
  it('names a file from its title, in words, with its extension', () => {
    expect(fileName('Internal scan reports and ASV passing report, this quarter', 'pdf')).toBe('internal-scan-reports-and-asv-passing-report-this-quarter.pdf');
    expect(fileName('Interview record 1', 'pdf')).toBe('interview-record-1.pdf');
    expect(fileName('  ’—  ', 'txt')).toBe('evidence.txt');
    const long = fileName('word '.repeat(60), 'csv');
    expect(long.length).toBeLessThanOrEqual(84);
    expect(long).toMatch(/^[a-z0-9-]+[a-z0-9]\.csv$/);
  });

  it('makes a PDF the attachments area takes, whose cross-reference table points at its objects', () => {
    const file = pdfFile('Segmentation test report (half-year)', [
      ['Control check', 'Segmentation test'],
      ['What was done', 'The tester’s report: the office networks cannot reach the cardholder data environment. A back\\slash, (brackets) and “quotes”. '.repeat(4)],
    ]);
    expect(detect(file.bytes, file.name)).toEqual({ contentType: 'application/pdf', text: false });
    const text = file.bytes.toString('latin1');
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.endsWith('%%EOF\n')).toBe(true);
    expect(text).toContain(DEMONSTRATION_LINE);
    // Plain ASCII, with what PDF strings must escape escaped.
    expect([...file.bytes].every((byte) => byte === 0x0a || (byte >= 0x20 && byte <= 0x7e))).toBe(true);
    expect(text).toContain('\\(brackets\\)');
    expect(text).toContain('back\\\\slash');
    // Each offset of the table is where that object starts, and startxref is where the table is.
    const offsets = [...text.matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(5);
    offsets.forEach((offset, i) => expect(text.slice(offset, offset + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)![1]);
    expect(text.slice(startxref, startxref + 4)).toBe('xref');
    // The stream is as long as it says.
    const length = Number(/\/Length (\d+)/.exec(text)![1]);
    const stream = /stream\n([\s\S]*)\nendstream/.exec(text)![1];
    expect(stream.length).toBe(length);
  });

  it('keeps a PDF to one page however much it is given', () => {
    const bytes = pdf('Long', Array.from({ length: 200 }, (_, i): [string, string] => [`Line ${i}`, 'text']));
    expect((bytes.toString('latin1').match(/ Tj T\*/g) ?? []).length).toBeLessThanOrEqual(58);
  });

  it('makes text and CSV files the attachments area takes, with no card number in them', () => {
    const log = textFile('Tamper check alert', ['2026-01-01T07:00:00.000Z result=CHANGED'], 'log');
    expect(log.name).toBe('tamper-check-alert.log');
    expect(detect(log.bytes, log.name)).toEqual({ contentType: 'text/plain', text: true });
    expect(log.bytes.toString('utf8')).toBe(`# ${DEMONSTRATION_LINE}\n2026-01-01T07:00:00.000Z result=CHANGED\n`);
    const csv = csvFile('Script inventory', ['Script', 'Result'], [['Partner "analytics" script', 'Not authorized, removed']]);
    expect(detect(csv.bytes, csv.name)).toEqual({ contentType: 'text/csv', text: true });
    // The first row is one cell, quoted since the line has a comma.
    expect(csv.bytes.toString('utf8')).toBe(`"${DEMONSTRATION_LINE}"\nScript,Result\n"Partner ""analytics"" script","Not authorized, removed"\n`);
    for (const file of [log, csv]) expect(containsCardNumber(`${file.name}\n${file.bytes.toString('utf8')}`)).toBe(false);
  });
});
