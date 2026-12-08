import { describe, it, expect } from 'vitest';
import { toCsv } from '../../server/reports/csv.js';

const cols = [
  ['a', 'Name'],
  ['b', 'Value'],
];

describe('toCsv', () => {
  it('writes a header row and CRLF-terminated lines', () => {
    expect(toCsv(cols, [{ a: 'Sipho', b: 71 }])).toBe('Name,Value\r\nSipho,71\r\n');
  });

  it('quotes cells containing commas, quotes or newlines', () => {
    expect(toCsv(cols, [{ a: 'du Plessis, Pieter', b: 'say "hi"\nbye' }])).toBe(
      'Name,Value\r\n"du Plessis, Pieter","say ""hi""\nbye"\r\n',
    );
  });

  it('neutralises spreadsheet formulas in text cells', () => {
    expect(toCsv(cols, [{ a: '=HYPERLINK("x")', b: '@SUM(1)' }])).toBe(
      `Name,Value\r\n"'=HYPERLINK(""x"")",'@SUM(1)\r\n`,
    );
  });

  it('leaves negative numbers and empty values alone', () => {
    expect(toCsv(cols, [{ a: null, b: -5 }])).toBe('Name,Value\r\n,-5\r\n');
  });
});
