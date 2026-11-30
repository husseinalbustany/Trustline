/**
 * Comma-separated files for the evidence a client takes out of Trustline
 * (the master list of documents, who acknowledged a version), written to
 * open as they are in a spreadsheet:
 *
 * - UTF-8 with a byte-order mark, which is how Excel knows the file is
 *   UTF-8, so that Arabic and accented French come out as written;
 * - every cell quoted, a quote inside doubled, lines ended CRLF (RFC 4180);
 * - no cell that a spreadsheet would run as a formula (CSV injection): one
 *   that starts with `=`, `+`, `-`, `@` (or their full-width forms, or the
 *   small `﹢` and `﹦`), `|`, a tab or a carriage return, or with an
 *   invisible mark that can hide one (the direction marks U+200E, U+200F
 *   and U+061C, the zero-width space U+200B), after any spaces, is given a
 *   leading apostrophe,
 *   which spreadsheets show as text and do not run. Every cell is
 *   neutralised, whoever wrote it, since a title or a person's name is
 *   written by someone other than whoever opens the file.
 */

export const CSV_CONTENT_TYPE = 'text/csv; charset=utf-8';

const BOM = '﻿';

// Every format character (\p{Cf}: direction marks and isolates, the
// overrides, the zero-width space, joiner and word joiner, the soft
// hyphen, ...) counts as a formula start, so that none can hide a sign
// behind it (security review of quality 3, L2).
// eslint-disable-next-line no-control-regex
const FORMULA_START =
  /^[\s\u00a0]*[=+\-@|\uff1d\uff0b\uff0d\uff20\ufe62\ufe66\p{Cf}\t\r]/u;

export type Cell = string | number | boolean | null | undefined;

/** One cell as written in the file. */
export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return '""';
  let text = String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

/** The whole file: its headings, then one line per row. */
export function csv(headings: string[], rows: Cell[][]): string {
  const lines = [headings, ...rows].map((row) => row.map(csvCell).join(','));
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

/**
 * A file name for an export: what it is and the client's day, in letters,
 * digits and hyphens only, so that it is the same in every browser.
 */
export function csvFileName(what: string, day: string) {
  return `${what.replace(/[^A-Za-z0-9-]/g, '-')}-${day}.csv`;
}

/** Most rows one CSV import takes (quality review 5, T9): larger files are split. */
export const CSV_IMPORT_ROWS = 500;

/**
 * Reads a CSV a client wrote (an export of their spreadsheet): a byte-order
 * mark, CRLF or LF, quoted cells with doubled quotes, and a comma or, as
 * spreadsheets in French and Arabic write them, a semicolon (whichever the
 * heading line uses). Cells are trimmed; blank lines are left out. Returns
 * the headings, lower-cased, and each row with its line number in the file,
 * or null when the text is not a CSV (an unclosed quote).
 */
export function readCsv(text: string): { headings: string[]; rows: { line: number; cells: string[] }[] } | null {
  const body = text.replace(/^﻿/, '');
  const firstLine = body.split(/\r?\n/, 1)[0] ?? '';
  const separator = !firstLine.includes(',') && firstLine.includes(';') ? ';' : ',';
  const records: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let startLine = 1;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      if (c === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else {
        if (c === '\n') line++;
        cell += c;
      }
    } else if (c === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (c === separator) {
      cells.push(cell.trim());
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && body[i + 1] === '\n') i++;
      cells.push(cell.trim());
      if (cells.some((x) => x !== '')) records.push({ line: startLine, cells });
      cells = [];
      cell = '';
      line++;
      startLine = line;
    } else cell += c;
  }
  if (quoted) return null;
  cells.push(cell.trim());
  if (cells.some((x) => x !== '')) records.push({ line: startLine, cells });
  const [head, ...rows] = records;
  if (!head) return null;
  return { headings: head.cells.map((h) => h.toLowerCase()), rows };
}
