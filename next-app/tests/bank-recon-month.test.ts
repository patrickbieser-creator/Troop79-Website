import { describe, expect, it } from 'vitest';
import { buildList, buildMonth, effectOf, itemNames, reconState, searchText, snapshotOf, TO_SORT, type DataBank, type DataFix, type DataLedger, type DataMonth, type ReconData } from '../src/lib/bank-recon-month';
import { autoMatch, openRows } from '../src/lib/bank-recon';

const bank = (id: number, date: string, amount: number, over: Partial<DataBank> = {}): DataBank => ({ id, account: 'checking', date, time: '10:00:00', amount, description: `Bank ${id}`, type: 'Deposit', checkNumber: null, oldMoney: false, ...over });
const led = (id: number, date: string, amount: number, over: Partial<DataLedger> = {}): DataLedger => ({ id, date, amount, memo: `Entry ${id}`, kind: 'expense', kindLabel: 'Expense', method: 'other', orderKey: null, account: 'checking', voided: false, owner: null, transferGroup: null, ...over });
const month = (m: string, over: Partial<DataMonth> = {}): DataMonth => ({ month: m, note: null, finishedAt: null, closeReason: null, difference: null, snapshot: null, oldMoneyClosed: false, oldMoneyAccepted: 0, oldMoneyReason: null, oldMoneyMore: false, ...over });
const bal = (m: string, end: number, start = 0, savings = 0) => [
  { month: m, account: 'checking' as const, start, end, through: `${m}-30` },
  { month: m, account: 'savings' as const, start: savings, end: savings, through: `${m}-30` }
];
const data = (over: Partial<ReconData> = {}): ReconData => ({ months: [month('2026-11')], balances: bal('2026-11', 0), bank: [], ledger: [], links: [], waiting: [], rejected: [], fixes: [], ...over });
const fix = (over: Partial<DataFix>): DataFix => ({ id: 1, month: '2026-11', action: 'bank.link', title: '', summary: '', bank: [], ledger: [], transaction: null, link: null, ...over });
const types = (d: ReconData, m = '2026-11') => buildMonth(d, m)!.rows.map((r) => r.type);
const only = (d: ReconData) => buildMonth(d, '2026-11')!.rows[0];

describe('row types', () => {
  it('calls swapped digits one row, not two', () => {
    const d = data({ bank: [bank(1, '2026-11-10', -52.4)], ledger: [led(1, '2026-11-10', -25.4)], balances: bal('2026-11', -52.4) });
    expect([types(d), only(d).lead, only(d).share]).toEqual([['amount'], 'Amounts differ by $27.00.', -27]);
  });
  it('keeps a rejected pair as two rows', () => {
    const d = data({ bank: [bank(1, '2026-11-10', -52.4)], ledger: [led(1, '2026-11-10', -25.4)], rejected: ['1:1'] });
    expect(types(d).sort()).toEqual(['bank', 'ledger']);
  });
  it('won’t offer a Venmo payout against a card entry that is only close', () => {
    const d = data({ bank: [bank(1, '2026-11-10', 45, { description: 'VENMO CASHOUT' })], ledger: [led(1, '2026-11-10', 45.5, { method: 'card' })] });
    expect(types(d).sort()).toEqual(['bank', 'ledger']);
  });
  it('recognises an entry that looks entered twice', () => {
    const d = data({ bank: [bank(1, '2026-11-10', -38)], ledger: [led(1, '2026-11-09', -38, { memo: 'Notebooks' }), led(2, '2026-11-10', -38, { memo: 'Notebooks' })], links: [{ id: 1, how: 'auto', bank: [1], ledger: [1], move: false }] });
    expect(buildMonth(d, '2026-11')!.rows.find((r) => r.type === 'ledger')?.duplicate).toBe(true);
  });
  it('names what a protected entry belongs to', () => {
    expect(only(data({ bank: [bank(9, '2026-11-01', 1, { oldMoney: true })], ledger: [led(1, '2026-11-10', 64, { owner: 'wreath order W-1023' })] })).owner).toBeNull();
    const d = data({ bank: [bank(9, '2026-11-01', 1)], ledger: [led(1, '2026-11-10', 64, { owner: 'wreath order W-1023' })] });
    expect(buildMonth(d, '2026-11')!.rows.find((r) => r.type === 'ledger')?.owner).toBe('wreath order W-1023');
  });
  it('folds a ledger transfer that cancels inside checking', () => {
    const g = { transferGroup: 'g', owner: 'a transfer' };
    const d = data({ bank: [bank(9, '2026-11-01', 1, { oldMoney: true })], ledger: [led(1, '2026-11-10', 30, g), led(2, '2026-11-10', -30, g)] });
    expect(types(d)).toEqual(['old', 'match']);
  });
  it('folds a ledger transfer between checking and savings', () => {
    const g = { transferGroup: 'g', owner: 'a transfer' };
    const d = data({ bank: [bank(9, '2026-11-01', 1, { oldMoney: true })], ledger: [led(1, '2026-11-10', 6.72, g), led(2, '2026-11-10', -6.72, { ...g, account: 'savings' })] });
    expect(types(d)).toEqual(['old', 'match']);
  });
  it('never matches one half of a transfer between checking and savings to the bank by itself', () => {
    const g = { transferGroup: 'g', owner: 'a transfer' };
    const d = data({ bank: [bank(1, '2026-11-10', 30)], ledger: [led(1, '2026-11-10', 30, g), led(2, '2026-11-10', -30, { ...g, account: 'savings' })] });
    expect(autoMatch(reconState(d))).toEqual([]);
  });
  it('keeps a transfer out to some other account on the list', () => {
    const d = data({ bank: [bank(9, '2026-11-01', 1, { oldMoney: true })], ledger: [led(1, '2026-11-10', -30, { transferGroup: 'g', owner: 'a transfer' }), led(2, '2026-11-10', 30, { transferGroup: 'g', account: 'sofi' })] });
    expect(types(d)).toEqual(['old', 'ledger']);
  });
  it('matches savings interest entered under the ledger’s savings account', () => {
    const d = data({ bank: [bank(1, '2026-11-10', 5.72, { account: 'savings', description: 'Interest Paid' })], ledger: [led(1, '2026-11-10', 5.72, { account: 'savings', kind: 'interest', method: 'bank' })] });
    expect(autoMatch(reconState(d))).toEqual([{ bank: [1], ledger: [1], move: false }]);
  });
  it('counts the ledger’s savings account in the ledger balance', () => {
    const d = data({ bank: [bank(1, '2026-11-10', 5.72)], ledger: [led(1, '2026-11-10', 5.72, { account: 'savings' })], balances: bal('2026-11', 5.72), links: [{ id: 1, how: 'auto', bank: [1], ledger: [1], move: false }] });
    const v = buildMonth(d, '2026-11')!;
    expect([v.sum!.ledger, v.unexplained]).toEqual([5.72, 0]);
  });
  it('offers the open other half of a transfer', () => {
    const t = (id: number, a: 'checking' | 'savings', n: number, day: string) => bank(id, day, n, { account: a, description: 'Internet transfer to Savings account XXXXXX1111' });
    const d = data({ bank: [t(1, 'checking', -300, '2026-11-10'), t(2, 'savings', 300, '2026-11-11')] });
    expect(buildMonth(d, '2026-11')!.rows.map((r) => r.pairWith)).toEqual([2, 1]);
  });
  it('holds a known transfer half for the missing file', () => {
    const t = (id: number, day: string, n: number, a: 'checking' | 'savings', no: string) => bank(id, day, n, { account: a, description: `Internet transfer to ${a} account XXXXXX${no}` });
    const d = data({
      months: [month('2026-11'), month('2026-12')],
      balances: [...bal('2026-11', 0), { month: '2026-12', account: 'checking', start: 0, end: -50, through: '2026-12-30' }],
      bank: [t(1, '2026-11-10', -300, 'checking', '1111'), t(2, '2026-11-10', 300, 'savings', '2222'), t(3, '2026-12-05', -50, 'checking', '1111')],
      links: [{ id: 1, how: 'auto', bank: [1, 2], ledger: [], move: true }]
    });
    expect([types(d, '2026-12'), buildMonth(d, '2026-12')!.unexplained]).toEqual([['half'], null]);
  });
});

describe('the sum', () => {
  it('adds up: every open row’s share is the month’s unexplained amount', () => {
    const d = data({
      bank: [bank(1, '2026-11-05', 100), bank(2, '2026-11-10', -52.4), bank(3, '2026-11-12', 0.41)],
      ledger: [led(1, '2026-11-05', 100), led(2, '2026-11-10', -25.4), led(3, '2026-11-20', -125)],
      links: [{ id: 1, how: 'auto', bank: [1], ledger: [1], move: false }],
      balances: bal('2026-11', 48.01)
    });
    const v = buildMonth(d, '2026-11')!;
    const share = v.rows.filter((r) => TO_SORT.includes(r.type)).reduce((n, r) => n + Math.round(r.share * 100), 0) / 100;
    expect([share, v.unexplained]).toEqual([98.41, 98.41]);
    expect(openRows(reconState(d), '2026-11-30').bank).toHaveLength(2);
  });
  it('keeps an old gap in its own month', () => {
    const d = data({
      months: [month('2026-11'), month('2026-12')], balances: [...bal('2026-11', 10), ...bal('2026-12', 30, 10)],
      bank: [bank(1, '2026-11-05', 10), bank(2, '2026-12-05', 20)], ledger: [led(2, '2026-12-05', 20)], links: [{ id: 1, how: 'auto', bank: [2], ledger: [2], move: false }]
    });
    const v = buildMonth(d, '2026-12')!;
    expect([v.unexplained, v.sum!.previous, v.sum!.previousMonths]).toEqual([0, 10, ['2026-11']]);
  });
  it('shows an entry the bank only cleared next month as waiting', () => {
    const d = data({
      months: [month('2026-11'), month('2026-12')], balances: [...bal('2026-11', 5), ...bal('2026-12', -120, 5)],
      bank: [bank(1, '2026-11-02', 5), bank(2, '2026-12-01', -125)], ledger: [led(1, '2026-11-02', 5), led(2, '2026-11-28', -125)],
      links: [{ id: 1, how: 'auto', bank: [1], ledger: [1], move: false }, { id: 2, how: 'auto', bank: [2], ledger: [2], move: false }]
    });
    const v = buildMonth(d, '2026-11')!;
    expect([v.rows.map((r) => r.type), v.unexplained]).toEqual([['match', 'waiting'], 0]);
  });
  it('uses the earlier day when the two files run through different days', () => {
    const d = data({ bank: [bank(1, '2026-11-05', 10), bank(2, '2026-11-28', 7)], balances: [{ month: '2026-11', account: 'checking', start: 0, end: 17, through: '2026-11-30' }, { month: '2026-11', account: 'savings', start: 0, end: 0, through: '2026-11-20' }] });
    const v = buildMonth(d, '2026-11')!;
    expect([v.through, v.sum!.bank, v.heldBack, v.rows.length]).toEqual(['2026-11-20', 10, 1, 1]);
  });
  it('names the account whose rows don’t add up', () => {
    expect(buildMonth(data({ bank: [bank(1, '2026-11-05', 10)], balances: bal('2026-11', 15) }), '2026-11')!.short).toEqual(['checking']);
  });
});

describe('what blocks finishing', () => {
  const clean = { bank: [bank(1, '2026-11-05', 10)], ledger: [led(1, '2026-11-05', 10)], links: [{ id: 1, how: 'auto' as const, bank: [1], ledger: [1], move: false }], balances: bal('2026-11', 10) };
  it('nothing, once everything is explained', () => {
    expect(buildMonth(data(clean), '2026-11')!.problem).toBeNull();
  });
  it('open rows, pointing at the first', () => {
    expect(buildMonth(data({ ...clean, links: [], rejected: ['1:1'] }), '2026-11')!.problem).toEqual({ text: '2 rows to sort out, $0.00 unexplained.', row: 'b1', canClose: true });
  });
  it('the old account, from the second month on', () => {
    const d = data({
      ...clean, months: [month('2026-11', { finishedAt: 'x', snapshot: { matches: [], waiting: [], open: [] } }), month('2026-12')], balances: [...bal('2026-11', 10), ...bal('2026-12', 10, 10)],
      ledger: [...clean.ledger, led(5, '2026-10-01', 500)]
    });
    expect(buildMonth(d, '2026-12')!.problem?.old).toBe(true);
    expect(buildMonth({ ...d, months: [d.months[0], month('2026-12', { oldMoneyMore: true })] }, '2026-12')!.problem).toBeNull();
  });
  it('not the old account, when a later month already has more of it', () => {
    const d = data({
      ...clean, bank: [...clean.bank, bank(2, '2027-01-04', 40, { oldMoney: true })],
      months: [month('2026-11', { finishedAt: 'x', snapshot: { matches: [], waiting: [], open: [] } }), month('2026-12'), month('2027-01')],
      balances: [...bal('2026-11', 10), ...bal('2026-12', 10, 10), ...bal('2027-01', 50, 10)],
      ledger: [...clean.ledger, led(5, '2026-10-01', 41)]
    });
    const v = buildMonth(d, '2026-12')!;
    expect([v.old.canClose, v.problem]).toEqual([false, null]);
  });
});

describe('after a month is reconciled', () => {
  const base = data({
    bank: [bank(1, '2026-11-05', -40)], ledger: [led(1, '2026-11-05', -40), led(2, '2026-11-28', -9)], waiting: [2],
    links: [{ id: 1, how: 'auto', bank: [1], ledger: [1], move: false }], balances: bal('2026-11', -40)
  });
  const done = (over: Partial<ReconData> = {}): ReconData => ({ ...base, months: [month('2026-11', { finishedAt: '2026-12-01T12:00:00Z', difference: 0, snapshot: snapshotOf(base, '2026-11') })], ...over });
  it('stays quiet when nothing changed', () => {
    expect(buildMonth(done(), '2026-11')!.changed).toBe(false);
  });
  it('flags a changed amount and offers the old one', () => {
    const v = buildMonth(done({ ledger: [led(1, '2026-11-05', -44), base.ledger[1]] }), '2026-11')!;
    expect([v.changed, v.rows.find((r) => r.type === 'changed')?.back, v.rows.find((r) => r.type === 'changed')?.backTo]).toEqual([true, 'amount', -40]);
  });
  it('flags a voided entry', () => {
    const v = buildMonth(done({ ledger: [led(1, '2026-11-05', -40, { voided: true }), base.ledger[1]] }), '2026-11')!;
    expect(v.rows.find((r) => r.type === 'changed')?.back).toBe('restore');
  });
  it('flags an entry added later', () => {
    const v = buildMonth(done({ ledger: [...base.ledger, led(3, '2026-11-20', -5)] }), '2026-11')!;
    expect(v.rows.find((r) => r.type === 'changed')?.back).toBe('void');
  });
  it('doesn’t flag a waiting entry that clears or is voided', () => {
    const cleared = done({ bank: [...base.bank, bank(2, '2026-12-03', -9)], waiting: [], links: [...base.links, { id: 2, how: 'auto', bank: [2], ledger: [2], move: false }] });
    const voided = done({ ledger: [base.ledger[0], led(2, '2026-11-28', -9, { voided: true })] });
    expect([buildMonth(cleared, '2026-11')!.changed, buildMonth(voided, '2026-11')!.changed]).toEqual([false, false]);
  });
  it('turns the change into a row to sort out once reopened', () => {
    const d = done({ ledger: [led(1, '2026-11-05', -44), base.ledger[1]], links: [] });
    const v = buildMonth({ ...d, months: [{ ...d.months[0], finishedAt: null }] }, '2026-11')!;
    expect(v.rows.filter((r) => TO_SORT.includes(r.type)).map((r) => [r.type, r.share])).toEqual([['changed', 4]]);
  });
  it('counts a changed amount in the month’s difference', () => {
    const v = buildMonth(done({ ledger: [led(1, '2026-11-05', -44), base.ledger[1]] }), '2026-11')!;
    expect([v.unexplained, v.rows.find((r) => r.type === 'changed')?.share]).toEqual([4, 4]);
  });
  it('shows two changes in one match as one row, about the first', () => {
    const batch = data({ bank: [bank(1, '2026-11-05', 50)], ledger: [led(1, '2026-11-04', 20), led(2, '2026-11-04', 30)], links: [{ id: 1, how: 'auto', bank: [1], ledger: [1, 2], move: false }], balances: bal('2026-11', 50) });
    const v = buildMonth({ ...batch, ledger: [led(1, '2026-11-04', 25), led(2, '2026-11-04', 30, { voided: true })], months: [month('2026-11', { finishedAt: 'x', difference: 0, snapshot: snapshotOf(batch, '2026-11') })] }, '2026-11')!;
    const rows = v.rows.filter((r) => r.type === 'changed');
    expect([rows.length, rows[0].ledger[0].id, rows[0].backTo, rows[0].share, v.unexplained]).toEqual([1, 1, 20, 25, 25]);
  });
  it('flags a waiting entry that lost its match, and offers to wait again', () => {
    const v = buildMonth(done({ waiting: [] }), '2026-11')!;
    expect([v.changed, v.rows.find((r) => r.type === 'changed')?.back, v.unexplained]).toEqual([true, 'wait', 9]);
  });
  it('treats an entry that was open at finish as an ordinary row once reopened', () => {
    const before = data({ ledger: [led(1, '2026-11-05', -125)], balances: bal('2026-11', 0), bank: [bank(9, '2026-11-01', 1), bank(8, '2026-11-01', -1)] });
    const v = buildMonth({ ...before, ledger: [led(1, '2026-11-05', -152)], months: [month('2026-11', { snapshot: snapshotOf(before, '2026-11') })] }, '2026-11')!;
    expect(v.rows.find((r) => r.ledger[0]?.id === 1)?.type).toBe('ledger');
  });
  it('lets a change be kept as two different payments once reopened', () => {
    const d = done({ ledger: [led(1, '2026-11-05', -44), base.ledger[1]], links: [], rejected: ['1:1'] });
    const v = buildMonth({ ...d, months: [{ ...d.months[0], finishedAt: null }] }, '2026-11')!;
    expect(v.rows.filter((r) => TO_SORT.includes(r.type)).map((r) => r.type)).toEqual(['bank', 'ledger']);
  });
  it('flags a month whose figure moved with no change of its own', () => {
    const settled = { ...base, months: [month('2026-11', { oldMoneyClosed: true, oldMoneyAccepted: -500 })], ledger: [...base.ledger, led(7, '2026-10-01', 500)] };
    const finished = (ledger: DataLedger[]): ReconData => ({ ...settled, ledger, months: [{ ...settled.months[0], finishedAt: 'x', difference: buildMonth(settled, '2026-11')!.unexplained, snapshot: snapshotOf(settled, '2026-11') }] });
    const moved = buildMonth(finished([...base.ledger, led(7, '2026-10-01', 450)]), '2026-11')!;
    expect([buildMonth(finished(settled.ledger), '2026-11')!.changed, moved.changed, moved.drifted]).toEqual([false, true, { from: 0, to: 50 }]);
  });
});

describe('matches that can be changed', () => {
  const nov = { bank: [bank(1, '2026-11-16', 45), bank(2, '2026-11-17', 20)], ledger: [led(1, '2026-11-15', 25), led(2, '2026-11-15', 20)], links: [{ id: 7, how: 'auto' as const, move: false, bank: [2], ledger: [2] }] };
  const matched = (d: ReconData, m = '2026-11') => buildMonth(d, m)!.matched;
  it('lists an existing match with its number', () => {
    expect(matched(data(nov)).map((m) => [m.link, m.row.bank[0].id, m.row.ledger[0].id])).toEqual([[7, 2, 2]]);
  });
  it('leaves out a match with a bank row in a reconciled month', () => {
    const d = data({ ...nov, months: [month('2026-11', { finishedAt: '2026-12-02' }), month('2026-12')], balances: [...bal('2026-11', 65), ...bal('2026-12', 65, 65)] });
    expect(matched(d, '2026-12')).toEqual([]);
  });
  it('lists an old check from a reconciled month that an open month’s bank row cleared', () => {
    const d = data({ months: [month('2026-11', { finishedAt: '2026-12-02' }), month('2026-12')], balances: [...bal('2026-11', 0), ...bal('2026-12', 20)], bank: [bank(2, '2026-12-03', 20)], ledger: [led(2, '2026-11-15', 20)], links: nov.links });
    expect(matched(d, '2026-12')).toHaveLength(1);
  });
  it('says which rows lose their match', () => {
    expect(effectOf(matched(data(nov)), new Set([1]), new Set([1, 2]))).toMatchObject({ whole: false, says: 'Nov 17 Bank 2 $20.00 goes back to be sorted out.' });
  });
  it('knows when the ticks are one whole match', () => {
    expect(effectOf(matched(data(nov)), new Set([2]), new Set([2]))).toMatchObject({ whole: true, says: '' });
  });
  it('counts the entries of a big payout instead of naming them', () => {
    expect(itemNames([bank(1, '2026-11-16', 45), ...[1, 2, 3].map((i) => led(i, '2026-11-15', 15))])).toBe('Nov 16 Bank 1 $45.00 and 3 ledger entries');
  });
  const changed = (over: Partial<ReconData> = {}) => data({
    ...nov, links: [{ id: 9, how: 'hand', move: false, bank: [1], ledger: [1, 2] }],
    fixes: [fix({ link: 9, bank: [1], ledger: [1, 2], replaced: [{ id: 7, bank: [2], ledger: [2] }], months: ['2026-11'] })], ...over
  });
  it('offers Undo for a changed match, naming what it put together', () => {
    expect(buildMonth(changed(), '2026-11')!.fixes.map((f) => f.what)).toEqual(['Nov 16 Bank 1 $45.00 with Nov 15 Entry 1 $25.00 and Nov 15 Entry 2 $20.00, instead of Nov 17 Bank 2 $20.00']);
  });
  it.each([['auto', 1], ['hand', 0]] as const)('with a freed row matched again (%s), offers Undo %i times', (how, n) => {
    const d = changed();
    expect(buildMonth({ ...d, ledger: [...d.ledger, led(3, '2026-11-17', 20)], links: [...d.links, { id: 10, how, move: false, bank: [2], ledger: [3] }] }, '2026-11')!.fixes).toHaveLength(n);
  });
  it('doesn’t offer Undo once the old match would no longer add up', () => {
    const d = changed();
    const edited = d.ledger.map((l) => (l.id === 2 ? { ...l, amount: 21 } : l));
    expect(buildMonth({ ...d, ledger: edited }, '2026-11')!.fixes).toEqual([]);
  });
  it('finds an entry by who entered it and how it was paid', () => {
    const text = searchText(buildMonth(data({ bank: [bank(1, '2026-11-01', 1)], ledger: [led(1, '2026-11-10', 5, { method: 'check', detail: { who: null, event: null, bucket: null, enteredBy: 'Pat Leader', enteredAt: '2026-11-12T18:00:00Z', voidedAt: null, voidReason: null } })] }), '2026-11')!.rows.find((r) => r.type === 'ledger')!);
    expect(['pat leader', 'check', 'nov 12, 2026'].filter((t) => !text.includes(t))).toEqual([]);
  });
  it('offers Undo in every month a change touched, until one is reconciled', () => {
    const at = (finishedAt: string | null) => {
      const d = changed({ months: [month('2026-10', { finishedAt }), month('2026-11')], balances: [...bal('2026-10', 0), ...bal('2026-11', 65)] });
      return buildMonth({ ...d, fixes: d.fixes.map((f) => ({ ...f, month: '2026-10', months: ['2026-10', '2026-11'] })) }, '2026-11')!.fixes.length;
    };
    expect([at(null), at('2026-11-02')]).toEqual([1, 0]);
  });
});

describe('undo and the list', () => {
  it('drops Undo for “two different payments” once a row is sorted out', () => {
    const d = data({ bank: [bank(1, '2026-11-10', -52.4)], ledger: [led(1, '2026-11-10', -25.4)], rejected: ['1:1'], fixes: [fix({ action: 'bank.reject', bank: [1], ledger: [1] })] });
    expect([buildMonth(d, '2026-11')!.fixes.length, buildMonth({ ...d, waiting: [1] }, '2026-11')!.fixes.length]).toEqual([1, 0]);
  });
  it('drops Undo when the bank row was deleted and uploaded again', () => {
    const d = data({ bank: [bank(2, '2026-11-10', -40)], ledger: [led(1, '2026-11-10', -40)], fixes: [fix({ action: 'bank.unlink', bank: [1], ledger: [1] })] });
    expect(buildMonth(d, '2026-11')!.fixes).toEqual([]);
  });
  it('lists a skipped month', () => {
    const d = data({ months: [month('2026-10'), month('2026-12')], balances: [...bal('2026-10', 0), ...bal('2026-12', 0)] });
    expect(buildList(d).map((r) => [r.month, r.label])).toEqual([['2026-12', 'Ready to finish'], ['2026-11', 'No statement uploaded'], ['2026-10', 'Ready to finish']]);
  });
});
