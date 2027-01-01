import { describe, it, expect } from 'vitest';
import { autoMatch, movePair, position, openRows, monthOwn, type ReconBank, type ReconLedger, type ReconState } from '../src/lib/bank-recon';

/** Bank reconciliation arithmetic and matching (Plans/Bank-Reconciliation.md). Made-up rows. */
let seq = 0;
function bank(id: number, date: string, amount: number, extra: Partial<ReconBank> = {}): ReconBank {
  return { id, account: 'checking', date, time: `10:00:${String(seq++ % 60).padStart(2, '0')}`, amount, description: 'eCheck Deposit', checkNumber: null, oldMoney: false, ...extra };
}
function led(id: number, date: string, amount: number, extra: Partial<ReconLedger> = {}): ReconLedger {
  return { id, date, amount, memo: null, kind: 'fundraiser', method: 'check', orderKey: null, ...extra };
}
function state(over: Partial<ReconState> = {}): ReconState {
  return { bank: [], ledger: [], links: [], waiting: new Set(), rejected: new Set(), startBalance: 0, oldMoneyClosed: null, ...over };
}

describe('the move to a new bank (tech-lead’s worked example)', () => {
  // Before the move the ledger says 1000: it includes an uncashed $50 check and is already $30 too high.
  const base = () =>
    state({
      ledger: [led(1, '2026-09-01', 1050), led(2, '2026-10-20', -50), led(3, '2026-10-28', 100), led(4, '2026-11-10', 200)],
      bank: [
        bank(11, '2026-10-27', 600, { oldMoney: true }),
        bank(12, '2026-10-29', 100),
        bank(13, '2026-11-04', 420, { oldMoney: true }),
        bank(14, '2026-11-11', 200),
        bank(15, '2026-11-12', -50)
      ],
      links: [
        { bank: [12], ledger: [3], move: false },
        { bank: [14], ledger: [4], move: false },
        { bank: [15], ledger: [2], move: false }
      ],
      waiting: new Set([2])
    });
  it('leaves the first month with nothing unexplained while money is still due', () => {
    expect(position(base(), '2026-10-31').unexplained).toBe(0);
  });
  it('says how much is still to come', () => {
    expect(position(base(), '2026-10-31').stillToCome).toBe(450);
  });
  it('leaves the second month with nothing unexplained', () => {
    expect(position(base(), '2026-11-30').unexplained).toBe(0);
  });
  it('shows the old error once the treasurer says all the money has come', () => {
    expect(position({ ...base(), oldMoneyClosed: { month: '2026-11', accepted: 0 } }, '2026-11-30').unexplained).toBe(-30);
  });
  it('does not change the month before the old money was closed', () => {
    expect(position({ ...base(), oldMoneyClosed: { month: '2026-11', accepted: 0 } }, '2026-10-31').unexplained).toBe(0);
  });
  it('settles the old error when it is accepted', () => {
    expect(position({ ...base(), oldMoneyClosed: { month: '2026-11', accepted: -30 } }, '2026-11-30').unexplained).toBe(0);
  });
  it('never lists an entry from before the first bank row as a row to sort out', () => {
    expect(openRows(base(), '2026-11-30').ledger.map((l) => l.id)).toEqual([]);
  });
});

describe('position', () => {
  it('counts a waiting check instead of calling it a difference', () => {
    const s = state({ bank: [bank(1, '2026-11-01', 100, { oldMoney: true })], ledger: [led(9, '2026-10-01', 100), led(1, '2026-11-20', -25)], waiting: new Set([1]) });
    expect(position(s, '2026-11-30')).toMatchObject({ ledger: 75, waiting: -25, unexplained: 0 });
  });
  it('counts a bank row that arrives before its ledger date as early', () => {
    const s = state({ bank: [bank(1, '2026-11-30', 40)], ledger: [led(1, '2026-12-01', 40)], links: [{ bank: [1], ledger: [1], move: false }] });
    expect(position(s, '2026-11-30')).toMatchObject({ early: 40, unexplained: 0 });
  });
  it('splits a batch that straddles a month end without a difference', () => {
    const s = state({
      bank: [bank(1, '2026-12-01', 60)],
      ledger: [led(1, '2026-11-29', 20), led(2, '2026-12-01', 40)],
      links: [{ bank: [1], ledger: [1, 2], move: false }]
    });
    // Another row opens the bank's history in November, so both ledger entries come after it.
    expect(position({ ...s, bank: [bank(5, '2026-11-01', 7, { oldMoney: false }), ...s.bank] }, '2026-11-30')).toMatchObject({ waiting: 20, unexplained: 7 });
  });
  it('is unmoved by money going between the two accounts', () => {
    const s = state({
      bank: [bank(1, '2026-11-02', 500), bank(2, '2026-11-05', -300), bank(3, '2026-11-05', 300, { account: 'savings' })],
      ledger: [led(1, '2026-11-02', 500)],
      links: [{ bank: [1], ledger: [1], move: false }, { bank: [2, 3], ledger: [], move: true }]
    });
    expect(position(s, '2026-11-30')).toMatchObject({ bank: 500, unexplained: 0 });
  });
  it('equals the open bank rows less the open ledger entries', () => {
    const s = state({ bank: [bank(1, '2026-11-02', 10.1), bank(2, '2026-11-03', 0.2)], ledger: [led(1, '2026-11-04', -38), led(2, '2026-11-05', 5.55)] });
    expect(position(s, '2026-11-30').unexplained).toBe(42.75);
  });
  it('uses the balance the bank shows, so missing rows cannot hide', () => {
    const s = state({ bank: [bank(1, '2026-11-02', 10)], ledger: [led(1, '2026-11-02', 10)], links: [{ bank: [1], ledger: [1], move: false }] });
    expect(position(s, '2026-11-30', 25).unexplained).toBe(15);
  });
});

describe('position, when a matched entry changes afterwards', () => {
  const at = (ledger: ReconLedger[]) => position(state({ bank: [bank(1, '2026-11-05', -40)], ledger, links: [{ bank: [1], ledger: [1], move: false }] }), '2026-11-30');
  it('leaves the change unexplained', () => {
    const p = at([led(1, '2026-11-05', -44)]);
    expect([p.unexplained, p.early]).toEqual([4, 0]);
  });
  it('leaves a voided one unexplained', () => {
    expect(at([]).unexplained).toBe(-40);
  });
});

describe('monthOwn', () => {
  it('counts an old difference once, in its own month', () => {
    const s = state({ bank: [bank(1, '2026-10-05', 6), bank(2, '2026-11-05', 40), bank(3, '2026-12-05', 1)], ledger: [led(1, '2026-11-05', 40), led(2, '2026-12-05', 1)], links: [{ bank: [2], ledger: [1], move: false }, { bank: [3], ledger: [2], move: false }] });
    expect(['2026-10', '2026-11', '2026-12'].map((m) => monthOwn(s, m))).toEqual([6, 0, 0]);
  });
});

describe('autoMatch', () => {
  const run = (over: Partial<ReconState>) => autoMatch(state(over)).map((l) => ({ bank: l.bank, ledger: l.ledger, move: l.move }));
  const venmo = (id: number, date: string, amount: number) => bank(id, date, amount, { description: 'VENMO CASHOUT' });

  it('pairs a move between the two accounts before anything else', () => {
    const at = { time: '14:02:11' };
    expect(
      run({
        bank: [
          bank(1, '2026-11-20', -300, { ...at, description: 'Internet transfer to Savings account XXXXXX1111' }),
          bank(2, '2026-11-20', 300, { ...at, account: 'savings', description: 'Internet transfer from Spending account XXXXXX2222' })
        ],
        ledger: [led(1, '2026-11-20', 300), led(2, '2026-11-20', -300)]
      })
    ).toEqual([{ bank: [1, 2], ledger: [], move: true }]);
  });
  it('keeps an unmatched move apart', () => {
    const at = { time: '14:02:11' };
    expect(run({
      rejected: new Set([movePair(2, 1)]),
      bank: [
        bank(1, '2026-11-20', -300, { ...at, description: 'Internet transfer to Savings account XXXXXX1111' }),
        bank(2, '2026-11-20', 300, { ...at, account: 'savings', description: 'Internet transfer from Spending account XXXXXX2222' })
      ]
    })).toEqual([]);
  });
  it('leaves a reconciled month’s bank rows out, so an open month’s can match', () => {
    expect(run({ finished: new Set(['2026-11']), bank: [bank(1, '2026-11-30', -40), bank(2, '2026-12-03', -40)], ledger: [led(1, '2026-12-01', -40)] })).toEqual([{ bank: [2], ledger: [1], move: false }]);
  });
  it('doesn’t match a waiting entry to a bank row from weeks before it', () => {
    expect(run({ bank: [bank(1, '2026-11-05', -50)], ledger: [led(1, '2026-11-28', -50)], waiting: new Set([1]) })).toEqual([]);
  });
  it('matches a transfer to an outside Ally account to its ledger entry', () => {
    expect(
      run({ bank: [bank(9, '2026-11-01', 1), bank(1, '2026-11-20', -50, { description: 'Internet transfer to Savings account XXXXXX3333' })], ledger: [led(1, '2026-11-19', -50)] })
    ).toEqual([{ bank: [1], ledger: [1], move: false }]);
  });
  it('matches the nearest date when amounts repeat', () => {
    expect(run({ bank: [venmo(1, '2026-11-10', 40)], ledger: [led(1, '2026-11-02', 40, { method: 'venmo' }), led(2, '2026-11-09', 40, { method: 'venmo' })] })[0].ledger).toEqual([2]);
  });
  it('prefers the payment recorded the way the bank says it came', () => {
    expect(run({ bank: [venmo(1, '2026-11-10', 40)], ledger: [led(1, '2026-11-10', 40, { method: 'cash' }), led(2, '2026-11-08', 40, { method: 'venmo' })] })[0].ledger).toEqual([2]);
  });
  it('matches an order and its donation to one deposit', () => {
    expect(
      run({ bank: [venmo(1, '2026-11-10', 52)], ledger: [led(1, '2026-11-09', 42, { method: 'venmo', orderKey: 'w5' }), led(2, '2026-11-09', 10, { method: 'venmo', orderKey: 'w5' })] })[0].ledger
    ).toEqual([1, 2]);
  });
  it('matches a card payout net of its fees', () => {
    const c = { method: 'card' };
    expect(
      run({
        bank: [bank(1, '2026-11-02', 90.6, { description: 'STRIPE TRANSFER' })],
        ledger: [
          led(1, '2026-10-29', 50, { ...c, orderKey: 'w1' }), led(2, '2026-10-29', -1.56, { ...c, orderKey: 'w1', kind: 'expense' }),
          led(3, '2026-10-30', 43.57, { ...c, orderKey: 'w2' }), led(4, '2026-10-30', -1.41, { ...c, orderKey: 'w2', kind: 'expense' })
        ]
      })[0].ledger
    ).toEqual([1, 2, 3, 4]);
  });
  it('does not batch payments that came another way', () => {
    expect(run({ bank: [venmo(1, '2026-11-10', 60)], ledger: [led(1, '2026-11-09', 20, { method: 'cash' }), led(2, '2026-11-09', 40, { method: 'cash' })] })).toEqual([]);
  });
  it('builds a payout only from payments made by then', () => {
    const v = { method: 'venmo' };
    expect(
      run({
        bank: [venmo(1, '2026-11-18', 114)],
        ledger: [led(1, '2026-11-14', 52, v), led(2, '2026-11-17', 30, v), led(3, '2026-11-17', 32, v), led(4, '2026-11-21', 50, v), led(5, '2026-11-21', 64, v)]
      })[0].ledger
    ).toEqual([1, 2, 3]);
  });
  it('keeps a rejected pair apart', () => {
    expect(run({ bank: [bank(1, '2026-11-10', 40)], ledger: [led(1, '2026-11-10', 40)], rejected: new Set(['1:1']) })).toEqual([]);
  });
  it('leaves rows that are already matched alone', () => {
    expect(run({ bank: [bank(1, '2026-11-10', 40)], ledger: [led(1, '2026-11-10', 40)], links: [{ bank: [1], ledger: [1], move: false }] })).toEqual([]);
  });
  it('leaves old-account deposits alone', () => {
    expect(run({ bank: [bank(1, '2026-11-10', 40, { oldMoney: true })], ledger: [led(1, '2026-11-10', 40)] })).toEqual([]);
  });
  it('lets a Venmo payout match a payment from before the first bank row', () => {
    expect(run({ bank: [venmo(1, '2026-11-10', 40)], ledger: [led(1, '2026-11-08', 40, { method: 'venmo' })] })).toHaveLength(1);
  });
  it('does not match any other deposit to an entry from before the first bank row', () => {
    expect(run({ bank: [bank(1, '2026-11-10', 40)], ledger: [led(1, '2026-11-08', 40)] })).toEqual([]);
  });
  it('does match one of those once it is marked waiting, however late', () => {
    expect(run({ bank: [bank(1, '2026-11-01', 5), bank(2, '2027-01-30', -40)], ledger: [led(1, '2026-10-08', -40)], waiting: new Set([1]) })[0]).toMatchObject({ bank: [2], ledger: [1] });
  });
  it('does not match a payment more than ten days late', () => {
    expect(run({ bank: [bank(9, '2026-11-01', 1), bank(1, '2026-11-20', 40)], ledger: [led(1, '2026-11-05', 40)] })).toEqual([]);
  });
  it('gives a numbered check sixty days', () => {
    expect(run({ bank: [bank(9, '2026-11-01', 1), bank(1, '2026-12-20', -40, { checkNumber: '1041' })], ledger: [led(1, '2026-11-05', -40)] })).toHaveLength(1);
  });
  it('only ever links totals that agree to the cent', () => {
    expect(run({ bank: [bank(1, '2026-11-10', 40.01)], ledger: [led(1, '2026-11-10', 40)] })).toEqual([]);
  });
});
