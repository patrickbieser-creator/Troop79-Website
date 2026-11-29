import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { makeWreathFixture, type WreathFixture } from './helpers/wreath-fixture';

/**
 * wreath_post_scout_credits (Patrick, 2026-11-28): the database's half of Scout credits. Rows land on the scout's
 * account tagged with the sale; a second posting must agree with what is already credited, so nothing is credited
 * twice; edited amounts need a reason; credits never go below zero; test people are refused.
 * A throwaway sale of its own; its sellers are real local scouts, so every row here is tagged with that sale and the
 * fixture's cleanup deletes them.
 */
const admin = adminClient();
let fx: WreathFixture;
const TODAY = '2026-11-28';

beforeAll(async () => {
  fx = await makeWreathFixture('open');
});
afterAll(async () => {
  await fx.cleanup();
});

type Post = { person_id: number; amount: number; proposed: number; reason: string; memo: string; expected_credited: number };
const post = (posts: Post[]) =>
  admin.rpc('wreath_post_scout_credits', { p: { sale_id: fx.saleId, occurred_on: TODAY, actor_person_id: 82, bucket: `Wreaths '${String(fx.year).slice(-2)}`, posts } });
const row = (personId: number, amount: number, over: Partial<Post> = {}): Post => ({ person_id: personId, amount, proposed: amount, reason: '', memo: 'Wreath sale test', expected_credited: 0, ...over });

async function credited(personId: number): Promise<number> {
  const { data } = await admin
    .from('financial_transactions')
    .select('amount')
    .eq('wreath_sale_id', fx.saleId)
    .eq('person_id', personId)
    .is('voided_at', null);
  return Math.round(((data ?? []) as { amount: number }[]).reduce((n, r) => n + Number(r.amount) * 100, 0)) / 100;
}

describe('wreath_post_scout_credits', () => {
  it('PostScoutCredits_WritesAScoutAccountFundraiserRow_TaggedWithTheSale', async () => {
    const { error } = await post([row(fx.sellerA.personId, 6.25)]);
    const { data } = await admin
      .from('financial_transactions')
      .select('account, kind, method, amount, ledger_role, occurred_on, entered_by_person_id, source')
      .eq('wreath_sale_id', fx.saleId)
      .eq('person_id', fx.sellerA.personId)
      .single();
    expect([error, data]).toEqual([
      null,
      { account: 'scout_account', kind: 'fundraiser', method: null, amount: 6.25, ledger_role: 'scout_credit', occurred_on: TODAY, entered_by_person_id: 82, source: 'app' }
    ]);
  });

  it('PostScoutCredits_RefusesAPostThatMissedAnEarlierOne_AndWritesNothing', async () => {
    const before = await credited(fx.sellerA.personId);
    const { error } = await post([row(fx.sellerB.personId, 3), row(fx.sellerA.personId, 6.25, { expected_credited: 0 })]);
    expect([error?.message.includes('stale'), await credited(fx.sellerA.personId), await credited(fx.sellerB.personId)]).toEqual([true, before, 0]);
  });

  it('PostScoutCredits_TopsUp_WhenTheScreenSawWhatWasCredited', async () => {
    const before = await credited(fx.sellerA.personId);
    const { error } = await post([row(fx.sellerA.personId, 1.75, { expected_credited: before })]);
    expect([error, await credited(fx.sellerA.personId)]).toEqual([null, Math.round((before + 1.75) * 100) / 100]);
  });

  it('PostScoutCredits_NeedsAReason_ForAnEditedAmount', async () => {
    const { error } = await post([row(fx.sellerB.personId, 2, { proposed: 3 })]);
    expect(error?.message).toMatch(/reason/);
  });

  it('PostScoutCredits_NeverTakesTheSalesCreditsBelowZero', async () => {
    const before = await credited(fx.sellerA.personId);
    const { error } = await post([row(fx.sellerA.personId, -(before + 1), { proposed: 0, reason: 'too much', expected_credited: before })]);
    expect(error?.message).toMatch(/below_zero/);
  });

  it('PostScoutCredits_RefusesTestPeople', async () => {
    const { error } = await post([row(39, 1)]);
    expect(error?.message).toMatch(/test_person/);
  });

  it('PostScoutCredits_RecordsWhoPosted_InTheAuditLog', async () => {
    const { data } = await admin.from('audit_log').select('action, actor_person_id').eq('area', 'wreaths').eq('entity_type', 'wreath_sale').eq('entity_id', String(fx.saleId));
    expect((data ?? []).some((r) => (r as { action: string; actor_person_id: number }).action === 'post_scout_credits' && (r as { actor_person_id: number }).actor_person_id === 82)).toBe(true);
  });

  it('FinancialTransactions_RefuseAScoutCreditWithoutItsSale', async () => {
    const { error } = await admin.from('financial_transactions').insert({ occurred_on: TODAY, account: 'scout_account', amount: 1, kind: 'fundraiser', person_id: fx.sellerA.personId, source: 'app', ledger_role: 'scout_credit' });
    expect(error?.message).toMatch(/scout_credit_shape/);
  });
});
