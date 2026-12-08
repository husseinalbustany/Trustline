/**
 * Evidence files for the fintech demonstration client (seed-fintech.ts):
 * the files a control check's performer or a provider review's keeper
 * attaches, so that a check or a review opens with its evidence as a real
 * one would. Each is a one-page PDF made here, headed as invented for the
 * demonstration, and says only what its record already says: no card
 * number, key material, real company or real person.
 */

/** Uploads a file to a record through `POST /attachments`; answers the attachment's id. */
export type Upload = (
  target: { recordType: 'control_check_occurrence' | 'provider_review'; recordId: string },
  file: { name: string; bytes: Buffer },
  cookie: string,
) => Promise<string>;

const HEADER = 'DEMONSTRATION EVIDENCE: invented for the Trustline demonstration. Not a real record.';
const WIDTH = 92;
const LINES_PER_PAGE = 52;

/** Plain ASCII, as the PDF's standard font writes it: anything else is said in its nearest letters. */
const ascii = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[^\x20-\x7e]/g, '');

const escape = (text: string) => text.replace(/[\\()]/g, (c) => `\\${c}`);

/** A paragraph broken into lines of at most `WIDTH` characters, at spaces. */
function wrap(paragraph: string): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of ascii(paragraph).split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > WIDTH) {
      out.push(line);
      line = '';
    }
    line = line ? `${line} ${word}` : word.slice(0, WIDTH);
  }
  if (line) out.push(line);
  return out.length > 0 ? out : [''];
}

/**
 * A one-page PDF (A4, Helvetica) of a title and paragraphs, with the
 * demonstration header. Long text stops at the page's end.
 */
export function evidencePdf(title: string, paragraphs: string[]): Buffer {
  const body = [HEADER, '', ...wrap(title), '', ...paragraphs.flatMap((p) => [...wrap(p), ''])].slice(0, LINES_PER_PAGE);
  const ops = ['BT', '/F1 10 Tf', '13 TL', '56 790 Td'];
  body.forEach((line, i) => {
    // The header and the title in bold.
    const bold = i === 0 || (i >= 2 && i < 2 + wrap(title).length);
    ops.push(`/${bold ? 'F2' : 'F1'} 10 Tf`, `(${escape(line)}) Tj`, 'T*');
  });
  ops.push('ET');
  const stream = ops.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    `<< /Title (${escape(ascii(title))}) /Producer (Trustline demonstration seed) >>`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

/** A file name from an evidence reference: its first part, letters, digits and a few signs, as a PDF. */
export function evidenceName(reference: string) {
  const first = ascii(reference.split(';')[0]).replace(/[^A-Za-z0-9 ,.()-]/g, ' ').replace(/\s+/g, ' ').trim();
  return `${(first || 'Evidence').slice(0, 120).replace(/[ .]+$/, '')}.pdf`;
}
