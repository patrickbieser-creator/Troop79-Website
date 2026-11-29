import { describe, it, expect } from 'vitest';
import { buildScoutCredits, checkPosting, creditMemo, type CreditPerson } from '../src/lib/wreaths/scout-credits';
import type { AdminOrder } from '../src/lib/wreaths/admin-data';

/**
 * Admin › Wreath Sale › Scout credits (Patrick, 2026-11-28): each scout's earnings on PAID orders, less what this sale
 * has already credited to their scout account, proposed for the treasurer to approve or edit. Pure; no database.
 */
const ANNA = 100;
const BEN = 200;
const TEST = 39;
const SHARES = { profit: 0.3, donation: 0 };

let n = 0;
function order(over: Partial<AdminOrder> = {}): AdminOrder {
  n += 1;
  return {
    id: n,
    orderNumber: `W-${1000 + n}`,
    placedAt: '2026-10-13T15:00:00.000Z',
    round: 1,
    source: 'scout_link',
    fulfillment: 'scout',
    creditedPersonId: ANNA,
    creditedName: 'Anna Able',
    deliveringPersonId: ANNA,
    customerName: `Customer ${n}`,
    customerEmail: '',
    customerPhone: '',
    customerAddress: '',
    customerCity: '',
    customerZip: '',
    outsideAreaRelative: false,
    itemsSubtotal: 52,
    deliveryFee: 0,
    feeCovered: 0,
    gift: 0,
    total: 52,
    paymentStatus: 'paid',
    paidMethod: 'venmo',
    paidAt: '2026-10-14T15:00:00.000Z',
    paidAmount: 52,
    status: 'placed',
    stripeFee: null,
    refundedAt: null,
    needsRefund: null,
    cardStarted: false,
    enteredByPersonId: null,
    enteredByName: null,
    collectedByScout: false,
    paymentNote: '',
    customerNote: '',
    orderNote: '',
    orderNoteBy: null,
    orderNoteAt: null,
    // Profit 2 × (26 − 16) = $20; 30% = $6.00.
    lines: [{ itemId: 1, label: '20″ Wreath', catalogNumber: 1, quantity: 2, donated: false, amount: 52, unitPrice: 26, unitCost: 16 }],
    ...over
  };
}
const unpaid = (over: Partial<AdminOrder> = {}) => order({ paymentStatus: 'unpaid', paidMethod: null, paidAt: null, paidAmount: null, ...over });

const PEOPLE = new Map<number, CreditPerson>([
  [ANNA, { name: 'Anna Able', chip: null, isTest: false }],
  [BEN, { name: 'Ben Baker', chip: 'inactive', isTest: false }],
  [TEST, { name: 'Charlie Walters', chip: null, isTest: true }]
]);

const build = (orders: AdminOrder[], credited: { personId: number; amount: number }[] = []) =>
  buildScoutCredits({ orders, people: PEOPLE, credited, shares: SHARES });

describe('scout credits: the proposal', () => {
  it('ScoutCredits_EarnOnPaidOrdersOnly', () => {
    expect(build([order(), unpaid()]).rows[0].earned).toBe(6);
  });

  it('ScoutCredits_LeaveOutCancelledAndRefundedOrders', () => {
    expect(build([order(), order({ status: 'cancelled' }), order({ paymentStatus: 'refunded' })]).rows[0].earned).toBe(6);
  });

  it('ScoutCredits_ShowWhatIsStillUnpaid', () => {
    const r = build([order(), unpaid(), unpaid({ total: 30 })]).rows[0];
    expect([r.unpaidOrders, r.unpaidAmount]).toEqual([2, 82]);
  });

  it('ScoutCredits_ProposeEarnedLessAlreadyCredited', () => {
    const r = build([order(), order()], [{ personId: ANNA, amount: 5 }]).rows[0];
    expect([r.earned, r.credited, r.delta, r.proposed]).toEqual([12, 5, 7, 7]);
  });

  it('ScoutCredits_ProposeNothing_WhenCreditedMoreThanEarned', () => {
    const r = build([order()], [{ personId: ANNA, amount: 10 }]).rows[0];
    expect([r.delta, r.proposed]).toEqual([-4, 0]);
  });

  it('ScoutCredits_KeepAScoutWithCreditsButNoPaidOrders_SoACorrectionCanBePosted', () => {
    expect(build([order({ status: 'cancelled' })], [{ personId: ANNA, amount: 6 }]).rows.map((r) => [r.personId, r.delta])).toEqual([[ANNA, -6]]);
  });

  it('ScoutCredits_LeaveOutTestPeople', () => {
    expect(build([order(), order({ creditedPersonId: TEST })]).rows.map((r) => r.personId)).toEqual([ANNA]);
  });

  it('ScoutCredits_LeaveOutTheTroopStore', () => {
    expect(build([order({ creditedPersonId: null })]).rows).toEqual([]);
  });

  it('ScoutCredits_ListScoutsByName_WithTheirChip', () => {
    expect(build([order({ creditedPersonId: BEN }), order()]).rows.map((r) => [r.name, r.chip])).toEqual([
      ['Anna Able', null],
      ['Ben Baker', 'inactive']
    ]);
  });

  it('ScoutCredits_TotalTheProposal', () => {
    expect(build([order(), order({ creditedPersonId: BEN })], [{ personId: BEN, amount: 1.5 }]).totals).toEqual({ earned: 12, credited: 1.5, proposed: 10.5 });
  });
});

describe('scout credits: checking a posting', () => {
  const rows = build([order(), order({ creditedPersonId: BEN })], [{ personId: BEN, amount: 2 }]).rows;

  it('CheckPosting_PostsTheProposedAmounts_WithWhatWasAlreadyCredited', () => {
    const r = checkPosting(rows, [
      { personId: ANNA, amount: 6, reason: '' },
      { personId: BEN, amount: 4, reason: '' }
    ]);
    expect(r).toEqual({
      ok: true,
      posts: [
        { personId: ANNA, amount: 6, proposed: 6, reason: '', expectedCredited: 0 },
        { personId: BEN, amount: 4, proposed: 4, reason: '', expectedCredited: 2 }
      ]
    });
  });

  it('CheckPosting_SkipsZeroAmounts', () => {
    const r = checkPosting(rows, [{ personId: ANNA, amount: 0, reason: '' }]);
    expect(r).toEqual({ ok: false, problems: [{ personId: null, message: 'Nothing to post: every amount is $0.00.' }] });
  });

  it('CheckPosting_NeedsAReason_WhenAnAmountIsEdited', () => {
    const r = checkPosting(rows, [{ personId: ANNA, amount: 5, reason: '  ' }]);
    expect(r.ok ? [] : r.problems).toEqual([{ personId: ANNA, message: 'Say why Anna Able’s amount differs from $6.00.' }]);
  });

  it('CheckPosting_AcceptsAnEditedAmount_WithAReason', () => {
    expect(checkPosting(rows, [{ personId: ANNA, amount: 5, reason: 'Kept $1 for a lost wreath' }]).ok).toBe(true);
  });

  it('CheckPosting_RefusesToTakeASalesCreditsBelowZero', () => {
    const r = checkPosting(rows, [{ personId: BEN, amount: -3, reason: 'Order cancelled' }]);
    expect(r.ok ? [] : r.problems).toEqual([{ personId: BEN, message: 'Ben Baker has $2.00 credited from this sale, so no more than $2.00 can come off.' }]);
  });

  it('CheckPosting_RefusesFractionsOfACent', () => {
    const r = checkPosting(rows, [{ personId: ANNA, amount: 6.005, reason: 'x' }]);
    expect(r.ok ? [] : r.problems).toEqual([{ personId: ANNA, message: 'Anna Able’s amount must be dollars and cents.' }]);
  });

  it('CheckPosting_RefusesSomeoneNotOnTheList', () => {
    const r = checkPosting(rows, [{ personId: TEST, amount: 1, reason: 'x' }]);
    expect(r.ok ? [] : r.problems).toEqual([{ personId: TEST, message: 'That person has no wreath sales to credit.' }]);
  });
});

describe('scout credits: the ledger memo', () => {
  it('CreditMemo_NamesTheSaleAndTheShare', () => {
    expect(creditMemo(2026, { profit: 0.3, donation: 0 }, '')).toBe('Wreath sale 2026: 30% of profit');
  });

  it('CreditMemo_AddsTheDonationShare_WhenThereIsOne', () => {
    expect(creditMemo(2026, { profit: 0.3, donation: 0.5 }, '')).toBe('Wreath sale 2026: 30% of profit + 50% of donations');
  });

  it('CreditMemo_CarriesTheReasonForAnEditedAmount', () => {
    expect(creditMemo(2026, { profit: 0.3, donation: 0 }, 'Kept $1 for a lost wreath')).toBe('Wreath sale 2026: 30% of profit · Kept $1 for a lost wreath');
  });
});
