import { readCsv } from './csv.js';

describe('readCsv', () => {
  it('reads commas, quotes, CRLF, a byte-order mark and blank lines', () => {
    expect(readCsv('﻿Employee_Number,Job_Role\r\nE-1, nurse \r\n\r\n"E-2","a ""b"", c"\r\n')).toEqual({
      headings: ['employee_number', 'job_role'],
      rows: [
        { line: 2, cells: ['E-1', 'nurse'] },
        { line: 4, cells: ['E-2', 'a "b", c'] },
      ],
    });
  });
  it('reads semicolons when the heading line uses them, and counts lines inside quotes', () => {
    expect(readCsv('a;b\n"x\ny";z\nw;v')).toEqual({ headings: ['a', 'b'], rows: [{ line: 2, cells: ['x\ny', 'z'] }, { line: 4, cells: ['w', 'v'] }] });
  });
  it('refuses an unclosed quote and an empty file', () => {
    expect(readCsv('a,b\n"x,y')).toBeNull();
    expect(readCsv('\n\n')).toBeNull();
  });
});
