import { describe, expect, it } from 'vitest';
import type { AllyRow } from '../src/lib/bank-ally';
import { planImport, wrongAccount } from '../src/lib/bank-recon-import';
import type { DataLedger, ReconData } from '../src/lib/bank-recon-month';

const row = (date: string, amount: number, description = 'Deposit'): AllyRow => ({ date, time: '10:00:00', amount, description, type: '', balance: null, checkNumber: null, memo: null, fingerprint: `${date}|${amount}|${description}` });
const empty: ReconData = { months: [], balances: [], bank: [], ledger: [], links: [], waiting: [], rejected: [], fixes: [] };
const none = { checking: [], savings: [] };
const month = (m: string, finishedAt: string | null = null) => ({ month: m, note: null, finishedAt, closeReason: null, difference: null, snapshot: null, oldMoneyClosed: false, oldMoneyAccepted: 0, oldMoneyReason: null, oldMoneyMore: false });

describe('planImport', () => {
  it('works each month’s balance back from the one typed in', () => {
    const [p] = planImport(empty, [{ account: 'checking', rows: [row('2026-10-28', 100), row('2026-11-05', 50)], runsThrough: '2026-11-20', endBalance: 150, startBalance: null }], none);
    expect(p.months.map((m) => [m.month, m.start, m.end, m.through])).toEqual([['2026-10', 0, 100, '2026-10-31'], ['2026-11', 100, 150, '2026-11-20']]);
  });
  it('gives a quiet savings account a balance in every month checking has', () => {
    const p = planImport(empty, [
      { account: 'checking', rows: [row('2026-10-28', 100)], runsThrough: '2026-12-10', endBalance: 100, startBalance: null },
      { account: 'savings', rows: [row('2026-11-05', 50)], runsThrough: '2026-12-10', endBalance: 50, startBalance: null }
    ], none);
    expect(p[1].months.map((m) => [m.month, m.end])).toEqual([['2026-10', 0], ['2026-11', 50], ['2026-12', 50]]);
  });
  it('starts a new month from the saved one, so missing rows show', () => {
    const d: ReconData = { ...empty, months: [month('2026-10')], balances: [{ month: '2026-10', account: 'checking', start: 0, end: 100, through: '2026-10-31' }] };
    const [p] = planImport(d, [{ account: 'checking', rows: [row('2026-11-05', 50)], runsThrough: '2026-11-30', endBalance: 175, startBalance: null }], { ...none, checking: [row('2026-10-28', 100)] });
    expect(p.months).toEqual([{ month: '2026-11', account: 'checking', start: 100, end: 175, through: '2026-11-30' }]);
  });
  it('leaves zero as the start when the rows don’t reach the typed balance', () => {
    const [p] = planImport(empty, [{ account: 'checking', rows: [row('2026-11-05', 50)], runsThrough: '2026-11-30', endBalance: 80, startBalance: null }], none);
    expect(p.months[0]).toMatchObject({ start: 0, end: 80 });
  });
  it('uses the starting balance the treasurer gives', () => {
    const [p] = planImport(empty, [{ account: 'checking', rows: [row('2026-11-05', 50)], runsThrough: '2026-11-30', endBalance: 80, startBalance: 30 }], none);
    expect(p.months[0]).toMatchObject({ start: 30, end: 80 });
  });
  it('keeps the first month’s own start when more of it is uploaded', () => {
    const d: ReconData = { ...empty, months: [month('2026-11')], balances: [{ month: '2026-11', account: 'checking', start: 500, end: 550, through: '2026-11-20' }] };
    const [p] = planImport(d, [{ account: 'checking', rows: [row('2026-11-25', 10)], runsThrough: '2026-11-30', endBalance: 560, startBalance: null }], { ...none, checking: [row('2026-11-05', 50)] });
    expect(p.months).toEqual([{ month: '2026-11', account: 'checking', start: 500, end: 560, through: '2026-11-30' }]);
  });
  it('moves a saved month’s start when the month before it arrives later', () => {
    const d: ReconData = { ...empty, months: [month('2026-11')], balances: [{ month: '2026-11', account: 'checking', start: 0, end: 650, through: '2026-11-30' }] };
    const [p] = planImport(d, [{ account: 'checking', rows: [row('2026-10-05', 500)], runsThrough: '2026-10-31', endBalance: 500, startBalance: null }], { ...none, checking: [row('2026-11-05', 150)] });
    expect(p.months.map((m) => [m.month, m.start, m.end])).toEqual([['2026-10', 0, 500], ['2026-11', 500, 650]]);
  });
  it('covers a quiet account further with no new rows', () => {
    const d: ReconData = { ...empty, months: [month('2026-12')], balances: [{ month: '2026-12', account: 'savings', start: 0, end: 50, through: '2026-12-12' }] };
    const old = row('2026-12-05', 50);
    const [p] = planImport(d, [{ account: 'savings', rows: [old], runsThrough: '2026-12-31', endBalance: 50, startBalance: null }], { ...none, savings: [old] });
    expect(p.months).toEqual([{ month: '2026-12', account: 'savings', start: 0, end: 50, through: '2026-12-31' }]);
  });
  it('refuses the same account twice', () => {
    const f = { account: 'checking' as const, rows: [row('2026-11-05', 50)], runsThrough: '2026-11-30', endBalance: 50, startBalance: null };
    expect(() => planImport(empty, [f, f], none)).toThrow(/same account/);
  });
  it('refuses a file that goes past the day it runs through', () => {
    expect(() => planImport(empty, [{ account: 'checking', rows: [row('2026-11-25', 50)], runsThrough: '2026-11-20', endBalance: 50, startBalance: null }], none)).toThrow(/after Nov 20, 2026/);
  });
});

describe('wrongAccount', () => {
  const rows = Array.from({ length: 12 }, (_, i) => row(`2026-11-${String(i + 1).padStart(2, '0')}`, 10 + i));
  const led = (r: AllyRow, id: number): DataLedger => ({ id, date: r.date, amount: r.amount, memo: null, kind: 'expense', kindLabel: '', method: 'bank', orderKey: null, account: 'checking', voided: false, owner: null, transferGroup: null, transferInBank: false });
  it('speaks up when almost nothing matches', () => {
    expect(wrongAccount({ ...empty, ledger: [led(rows[0], 1)] }, [{ account: 'checking', rows }])).toMatch(/Only 1 of 12/);
  });
  it('is quiet when most of it does', () => {
    expect(wrongAccount({ ...empty, ledger: rows.map(led) }, [{ account: 'checking', rows }])).toBeNull();
  });
  it('doesn’t judge a savings file that is nearly all moves', () => {
    const moves = rows.map((r) => row(r.date, r.amount, 'Internet transfer from Spending account XXXXXX1111'));
    expect(wrongAccount(empty, [{ account: 'savings', rows: moves }])).toBeNull();
  });
});
