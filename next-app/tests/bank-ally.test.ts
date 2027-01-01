import { describe, it, expect } from 'vitest';
import { BankCsvError } from '../src/lib/bank-statement';
import { parseAllyCsv, pairMoves, identifyAccounts, monthBalances, type AllyRow } from '../src/lib/bank-ally';

/**
 * Bank reconciliation (Plans/Bank-Reconciliation.md). The layout is Ally's real
 * transaction export (2026-12): header spacing, order, wording and time format
 * verbatim. Names, amounts and account endings are made up.
 */
const HEADER = 'Date, Time, Amount, Type, Description';
const CHECKING = [
  HEADER,
  '2026-12-15,04:25:36,-120.50,Withdrawal,Check Paid #995001',
  '2026-12-10,23:35:19,0.14,Deposit,Interest Paid',
  '2026-11-20,14:02:11,-300,Withdrawal,Internet transfer to Savings account XXXXXX1111',
  '2026-11-05,06:10:00,42.00,Deposit,"VENMO CASHOUT, PPD"',
  '2026-11-05,06:10:00,42.00,Deposit,"VENMO CASHOUT, PPD"',
  '2026-11-03,09:00:00,-50,Withdrawal,Internet transfer to Savings account XXXXXX3333',
  '2026-11-02,08:00:00,1000,Deposit,eCheck Deposit'
].join('\n');
const SAVINGS = [
  HEADER,
  '2026-12-10,23:41:02,3.20,Deposit,Interest Paid',
  '2026-11-20,14:02:11,300,Deposit,Internet transfer from Spending account XXXXXX2222'
].join('\r\n');

const checking = () => parseAllyCsv(CHECKING).rows;
const savings = () => parseAllyCsv(SAVINGS).rows;

describe('parseAllyCsv', () => {
  it('reads every row, oldest first', () => {
    const s = parseAllyCsv(CHECKING);
    expect(s.rows.map((r) => r.date)).toEqual([
      '2026-11-02', '2026-11-03', '2026-11-05', '2026-11-05', '2026-11-20', '2026-12-10', '2026-12-15'
    ]);
  });
  it('reports the first and last dates', () => {
    const s = parseAllyCsv(CHECKING);
    expect([s.firstDate, s.lastDate]).toEqual(['2026-11-02', '2026-12-15']);
  });
  it('keeps a comma inside a quoted description', () => {
    expect(checking()[2].description).toBe('VENMO CASHOUT, PPD');
  });
  it('has no balance to offer, because the export has none', () => {
    expect(parseAllyCsv(CHECKING).closingBalance).toBeNull();
  });
  it('reads the check number', () => {
    expect(checking().at(-1)!.checkNumber).toBe('995001');
  });
  it('gives two identical rows different fingerprints', () => {
    const [a, b] = checking().slice(2, 4);
    expect(a.fingerprint).not.toBe(b.fingerprint);
  });
  it('gives the same row the same fingerprint in a later, longer file', () => {
    const longer = CHECKING.replace(HEADER, `${HEADER}\n2026-12-20,10:00:00,5,Deposit,Later`);
    expect(parseAllyCsv(longer).rows.slice(0, 7).map((r) => r.fingerprint)).toEqual(checking().map((r) => r.fingerprint));
  });
  it('accepts a header without the spaces', () => {
    expect(parseAllyCsv(CHECKING.replace(HEADER, 'Date,Time,Amount,Type,Description')).rows).toHaveLength(7);
  });
  it('refuses a file that is not an Ally export', () => {
    expect(() => parseAllyCsv('Name,Rank\nSam,Star')).toThrow(BankCsvError);
  });
  it('skips a row for no money', () => {
    expect(parseAllyCsv(`${HEADER}\n2026-12-10,23:41:02,0.00,Deposit,Adjustment\n2026-12-10,23:41:02,3.20,Deposit,Interest Paid`).rows).toHaveLength(1);
  });
  it('refuses an empty file', () => {
    expect(() => parseAllyCsv('')).toThrow(/empty/);
  });
  it('refuses a file with a header and no rows', () => {
    expect(() => parseAllyCsv(HEADER)).toThrow(/no transactions/);
  });
  it('names the line it cannot read when an amount is blank', () => {
    expect(() => parseAllyCsv(`${HEADER}\n2026-12-15,04:25:36,,Withdrawal,X`)).toThrow(/Line 2/);
  });
  it('refuses a date that does not exist', () => {
    expect(() => parseAllyCsv(`${HEADER}\n2026-02-31,04:25:36,5,Deposit,X`)).toThrow(/Line 2/);
  });
  it('refuses more than two decimals rather than rounding money', () => {
    expect(() => parseAllyCsv(`${HEADER}\n2026-12-15,04:25:36,5.005,Deposit,X`)).toThrow(/Line 2/);
  });
});

describe('pairMoves', () => {
  it('pairs the two halves of one move', () => {
    expect(pairMoves(checking(), savings()).map((p) => [p.a.amount, p.b.amount])).toEqual([[-300, 300]]);
  });
  it('leaves a transfer to an outside Ally account alone', () => {
    const paired = pairMoves(checking(), savings()).map((p) => p.a.description);
    expect(paired).not.toContain('Internet transfer to Savings account XXXXXX3333');
  });
  it('does not pair equal amounts at different times', () => {
    const late = savings().map((r) => ({ ...r, time: '14:02:12' }));
    expect(pairMoves(checking(), late)).toEqual([]);
  });
  it('does not pair opposite rows that are not transfers', () => {
    const row = (amount: number): AllyRow => ({ ...checking()[0], amount });
    expect(pairMoves([row(5)], [row(-5)])).toEqual([]);
  });
  it('uses each half once when two equal moves share a moment', () => {
    const twice = (rows: AllyRow[]) => [...rows, ...rows.filter((r) => Math.abs(r.amount) === 300)];
    expect(pairMoves(twice(checking()), twice(savings()))).toHaveLength(2);
  });
});

describe('identifyAccounts', () => {
  it('works out which file is checking from a shared move', () => {
    expect(identifyAccounts([checking(), savings()])).toEqual(['checking', 'savings']);
  });
  it('does so in either order', () => {
    expect(identifyAccounts([savings(), checking()])).toEqual(['savings', 'checking']);
  });
  it('does not guess from one file alone', () => {
    expect(identifyAccounts([checking()])).toEqual([null]);
  });
  it('recognizes one file from rows already saved', () => {
    const saved = { checking: new Set([checking()[0].fingerprint]), savings: new Set<string>() };
    expect(identifyAccounts([checking()], saved)).toEqual(['checking']);
  });
  it('names the other file when the two share a move', () => {
    const saved = { checking: new Set([checking()[0].fingerprint]), savings: new Set<string>() };
    expect(identifyAccounts([savings(), checking()], saved)).toEqual(['savings', 'checking']);
  });
  it('asks about the other file when they share none: it may be the same account again', () => {
    const saved = { checking: new Set([checking()[0].fingerprint]), savings: new Set<string>() };
    const quiet = parseAllyCsv(`${HEADER}\n2026-12-10,23:41:02,3.20,Deposit,Interest Paid`).rows;
    expect(identifyAccounts([quiet, checking()], saved)).toEqual([null, 'checking']);
  });
  it('does not guess when two files share no move', () => {
    expect(identifyAccounts([checking(), savings().slice(1)])).toEqual([null, null]);
  });
});

describe('monthBalances', () => {
  const at = (runsThrough: string, endBalance: number) => monthBalances(checking(), { endBalance, runsThrough });
  it('works each month back from the one balance the treasurer typed', () => {
    expect(at('2026-12-31', 613.64)).toEqual([
      { month: '2026-11', start: 0, end: 734, through: '2026-11-30' },
      { month: '2026-12', start: 734, end: 613.64, through: '2026-12-31' }
    ]);
  });
  it('covers the last month only as far as the file runs', () => {
    expect(at('2026-12-16', 613.64).at(-1)!.through).toBe('2026-12-16');
  });
  it('includes a quiet month with no rows', () => {
    const rows = checking().filter((r) => r.date < '2026-11-04');
    expect(monthBalances(rows, { endBalance: 950, runsThrough: '2026-12-31' }).map((m) => [m.month, m.end])).toEqual([
      ['2026-11', 950],
      ['2026-12', 950]
    ]);
  });
  it('shows a gap as a starting balance that is not zero', () => {
    expect(at('2026-12-31', 620)[0].start).toBe(6.36);
  });
  it('refuses a file said to end before its own last row', () => {
    expect(() => at('2026-12-01', 613.64)).toThrow(BankCsvError);
  });
});
