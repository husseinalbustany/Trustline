/**
 * The evidence files of the fintech demonstration client (seed-fintech.ts):
 * small PDFs and text files made here, attached to its records through
 * `POST /attachments` as a person would attach them. Each says on its first
 * line that it is a demonstration record. Invented throughout: no real
 * company, bank, provider or person, no key material, and nothing that
 * looks like a card number (the API refuses one for this profile).
 */

export type EvidenceFile = { name: string; bytes: Buffer };

/** What every file says first. */
export const DEMONSTRATION_LINE = 'Demonstration record: invented for a fictional company. No real organization, person or card data.';

/** A file name from a title: lowercase words joined by hyphens, at most 80 characters, with its extension. */
export function fileName(title: string, extension: 'pdf' | 'txt' | 'csv' | 'log') {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  return `${slug || 'evidence'}.${extension}`;
}

/** Text as the built-in PDF fonts take it: ASCII, with the usual typographic marks written plainly. */
const ascii = (text: string) =>
  text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/[^\x20-\x7e]/g, '?');

/** Lines of at most `width` characters, broken at spaces. */
function wrap(text: string, width: number) {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(' ')) {
      if (line && line.length + 1 + word.length > width) {
        lines.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    lines.push(line);
  }
  return lines;
}

/**
 * A one-page PDF: a title, then `label: value` lines, wrapped. Written by
 * hand (PDF 1.4, the built-in Helvetica), so the seed needs no renderer;
 * what does not fit the page is left out, which no file here comes near.
 */
export function pdf(title: string, facts: [string, string][]): Buffer {
  const body = [DEMONSTRATION_LINE, '', ...facts.flatMap(([label, value]) => [...wrap(`${label}: ${value}`, 92), ''])].slice(0, 58);
  const escaped = (text: string) => ascii(text).replace(/[\\()]/g, (c) => `\\${c}`);
  const content = [
    'BT',
    '/F1 15 Tf',
    '50 790 Td',
    `(${escaped(wrap(title, 70)[0])}) Tj`,
    '/F1 9.5 Tf',
    '0 -26 Td',
    '13 TL',
    ...body.map((line) => `(${escaped(line)}) Tj T*`),
    'ET',
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info << /Title (${escaped(title)}) /Producer (Trustline demonstration seed) >> >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** A PDF named after its title. */
export const pdfFile = (title: string, facts: [string, string][]): EvidenceFile => ({ name: fileName(title, 'pdf'), bytes: pdf(title, facts) });

/** A text file (`.txt` or `.log`): the demonstration line, then the lines given. */
export const textFile = (title: string, lines: string[], extension: 'txt' | 'log' = 'txt'): EvidenceFile => ({
  name: fileName(title, extension),
  bytes: Buffer.from(`${[`# ${DEMONSTRATION_LINE}`, ...lines].join('\n')}\n`, 'utf8'),
});

/** A CSV file: the demonstration line as its first row, a header row, then the rows. */
export function csvFile(title: string, header: string[], rows: string[][]): EvidenceFile {
  const cell = (value: string) => (/[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
  const lines = [[DEMONSTRATION_LINE], header, ...rows].map((row) => row.map(cell).join(','));
  return { name: fileName(title, 'csv'), bytes: Buffer.from(`${lines.join('\n')}\n`, 'utf8') };
}
