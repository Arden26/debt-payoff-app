import { describe, it, expect } from 'vitest';
import { parseCSV, detectMapping, parseDate, parseAmount, rowsToPreview } from '../csvParser.js';

describe('parseCSV', () => {
  it('parses headers and rows', () => {
    const { headers, rows } = parseCSV('Date,Description,Amount\n2024-01-05,Coffee,-4.50\n2024-01-06,Pay,1000');
    expect(headers).toEqual(['Date', 'Description', 'Amount']);
    expect(rows).toEqual([
      { Date: '2024-01-05', Description: 'Coffee', Amount: '-4.50' },
      { Date: '2024-01-06', Description: 'Pay', Amount: '1000' },
    ]);
  });

  it('handles quoted fields containing commas and escaped quotes', () => {
    const { rows } = parseCSV('Date,Description,Amount\n2024-01-05,"Smith, John ""JJ"" LLC","1,234.56"');
    expect(rows[0].Description).toBe('Smith, John "JJ" LLC');
    expect(rows[0].Amount).toBe('1,234.56');
  });

  it('handles CRLF, BOM, blank lines and trailing newline', () => {
    const { headers, rows } = parseCSV('﻿Date,Amount\r\n2024-01-05,5\r\n\r\n2024-01-06,6\r\n\r\n');
    expect(headers).toEqual(['Date', 'Amount']);
    expect(rows).toHaveLength(2);
  });

  it('pads short rows with empty strings', () => {
    const { rows } = parseCSV('A,B,C\n1,2');
    expect(rows[0]).toEqual({ A: '1', B: '2', C: '' });
  });

  it('header-only input yields no rows', () => {
    expect(parseCSV('A,B').rows).toEqual([]);
  });

  it.todo('quoted fields containing newlines (currently split per line)');
});

describe('detectMapping', () => {
  it('detects single amount layout', () => {
    const m = detectMapping(['Date', 'Description', 'Amount']);
    expect(m).toMatchObject({ date: 'Date', desc: 'Description', amountMode: 'single', amount: 'Amount' });
  });

  it('detects split debit/credit layout', () => {
    const m = detectMapping(['Transaction Date', 'Memo', 'Debit', 'Credit', 'Balance']);
    expect(m).toMatchObject({ date: 'Transaction Date', desc: 'Memo', amountMode: 'split', debit: 'Debit', credit: 'Credit', amount: null });
  });

  it('detects category column', () => {
    expect(detectMapping(['Date', 'Payee', 'Amount', 'Category']).category).toBe('Category');
  });

  it('returns nulls when nothing matches', () => {
    expect(detectMapping(['foo', 'bar']).date).toBeNull();
  });

  it.todo('Chase layout: "Details" (DEBIT/CREDIT) ties with "Description" and wins as desc because it comes first');
});

describe('parseDate', () => {
  it.each([
    ['2024-01-15', '2024-01-15'],
    ['2024-01-15T10:20:00Z', '2024-01-15'],
    ['01/15/2024', '2024-01-15'],
    ['1/5/2024', '2024-01-05'],
    ['1/5/24', '2024-01-05'],
    ['15-01-2024', '2024-01-15'],
    ['Jan 15, 2024', '2024-01-15'],
    ['January 5 2024', '2024-01-05'],
    ['15 Jan 2024', '2024-01-15'],
    ['  3 March 2023 ', '2023-03-03'],
  ])('%s -> %s', (input, out) => {
    expect(parseDate(input)).toBe(out);
  });

  it.each([[''], [null], [undefined], ['garbage'], ['Foo 15, 2024']])('%j -> null', (input) => {
    expect(parseDate(input)).toBeNull();
  });
});

describe('parseAmount', () => {
  it.each([
    ['12.50', 12.5],
    ['-12.50', -12.5],
    ['$1,234.56', 1234.56],
    ['-$50', -50],
    ['$-50', -50],
    ['(50.00)', -50],
    ['($1,234.50)', -1234.5],
    [' 7 ', 7],
    [0, 0],
    [12.5, 12.5],
  ])('%j -> %j', (input, out) => {
    expect(parseAmount(input)).toBe(out);
  });

  it.each([[''], [null], [undefined], ['abc']])('%j -> null', (input) => {
    expect(parseAmount(input)).toBeNull();
  });
});

describe('rowsToPreview', () => {
  const single = { date: 'Date', desc: 'Desc', amountMode: 'single', amount: 'Amt', category: null };

  it('auto type: negative = expense, positive = income, amounts absolute', () => {
    const out = rowsToPreview(
      [
        { Date: '01/05/2024', Desc: 'Coffee', Amt: '-4.50' },
        { Date: '01/06/2024', Desc: 'Pay', Amt: '1,000.00' },
        { Date: '01/07/2024', Desc: 'Refund', Amt: '(20.00)' },
      ],
      single
    );
    expect(out.map((t) => [t.type, t.amount, t.date])).toEqual([
      ['expense', 4.5, '2024-01-05'],
      ['income', 1000, '2024-01-06'],
      ['expense', 20, '2024-01-07'],
    ]);
  });

  it('forced type overrides sign', () => {
    const out = rowsToPreview([{ Date: '2024-01-05', Desc: 'X', Amt: '10' }], single, 'expense');
    expect(out[0].type).toBe('expense');
  });

  it('skips zero, unparsable and empty amounts; defaults name', () => {
    const out = rowsToPreview(
      [
        { Date: '2024-01-05', Desc: '', Amt: '5' },
        { Date: '2024-01-05', Desc: 'Z', Amt: '0' },
        { Date: '2024-01-05', Desc: 'N', Amt: 'n/a' },
        { Date: '2024-01-05', Desc: 'E', Amt: '' },
      ],
      single
    );
    expect(out).toHaveLength(1);
    expect(out[0].name).toBe('Imported');
  });

  it('split mode uses credit as income and debit as expense', () => {
    const m = { date: 'D', desc: 'N', amountMode: 'split', debit: 'Dr', credit: 'Cr', category: 'Cat' };
    const out = rowsToPreview(
      [
        { D: '2024-01-05', N: 'Rent', Dr: '1,200.00', Cr: '', Cat: 'Housing' },
        { D: '2024-01-06', N: 'Pay', Dr: '', Cr: '3000', Cat: '' },
        { D: '2024-01-07', N: 'Empty', Dr: '', Cr: '', Cat: '' },
      ],
      m
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ type: 'expense', amount: 1200, category: 'Housing' });
    expect(out[1]).toMatchObject({ type: 'income', amount: 3000 });
  });

  it('end-to-end with a bank CSV', () => {
    const csv = 'Date,Description,Debit,Credit\n01/02/2024,"AMAZON, INC",25.00,\n01/03/2024,PAYROLL,,2000.00\n';
    const { headers, rows } = parseCSV(csv);
    const out = rowsToPreview(rows, detectMapping(headers));
    expect(out.map((t) => [t.name, t.type, t.amount])).toEqual([
      ['AMAZON, INC', 'expense', 25],
      ['PAYROLL', 'income', 2000],
    ]);
  });
});
