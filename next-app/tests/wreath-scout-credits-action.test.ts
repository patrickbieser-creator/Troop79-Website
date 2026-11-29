import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { makeWreathFixture, NOW_R1, type WreathFixture } from './helpers/wreath-fixture';
import { placeOrder } from '../src/lib/wreaths/place-order';
import type { Capability } from '../src/lib/capabilities';

/**
 * Wreath Sale › Scout credits: postScoutCredits against the real local database (qa-lead, 2026-11-28). Only the
 * framework edges are mocked — the signed-in actor and the cache calls — as in wreath-admin.test.ts.
 */
const admin = adminClient();
const state = vi.hoisted(() => ({ caps: new Set<string>(['finance.manage']) }));
vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  return { createAdminClient: () => make() };
});
vi.mock('@/lib/admin-actor', () => ({
  resolveAdminActor: async () => ({ kind: 'identity', label: 'Vitest Treasurer', personId: 82, capabilities: state.caps as Set<Capability>, legacyRole: null, subjectKind: 'adult' }),
  actorHas: () => true
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), updateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));
const { postScoutCredits } = await import('../src/app/admin/(workspace)/finance/wreaths/credits-actions');

let fx: WreathFixture;
// One paid order of 2 × 20″ Wreath ($26, cost $16.07) credited to seller A: 30% of $19.86 = $5.96.
const PROPOSED = 5.96;

beforeAll(async () => {
  fx = await makeWreathFixture('open');
  const res = await placeOrder(
    {
      idempotencyKey: `vitest-credits-${Date.now()}`,
      sellerSlug: null,
      lines: [{ itemId: fx.item.w20, quantity: 2, donated: false }],
      gift: 0,
      coverFee: false,
      fulfillment: 'pickup',
      customer: { name: 'Vitest Buyer', email: 'credits@example.test', phone: '414-555-0100', street: '', city: '', zip: '' },
      outsideAreaRelative: false,
      startedAt: NOW_R1 - 120_000,
      mountedAt: NOW_R1 - 60_000,
      website: ''
    },
    { supabase: admin, now: () => NOW_R1, ip: '10.77.0.1', send: async () => ({ status: 'sent', to: [] }), householdEmails: async () => [], siteUrl: 'https://wreaths.test', replyTo: 'troop@example.test', saleId: fx.saleId }
  );
  if (!res.ok) throw new Error(res.error);
  await admin.from('wreath_orders').update({ credited_person_id: fx.sellerA.personId, payment_status: 'paid', paid_method: 'venmo', paid_amount: 52, paid_at: new Date(NOW_R1).toISOString() }).eq('public_token', res.token);
});
afterAll(async () => {
  await fx.cleanup();
});
beforeEach(() => {
  state.caps = new Set(['finance.manage']);
});

const entry = (over: Partial<{ personId: number; amount: number; reason: string; seenProposed: number; seenCredited: number }> = {}) => ({
  personId: fx.sellerA.personId,
  amount: PROPOSED,
  reason: '',
  seenProposed: PROPOSED,
  seenCredited: 0,
  ...over
});

describe('postScoutCredits', () => {
  it('PostScoutCredits_RequiresFinanceManage', async () => {
    state.caps = new Set();
    await expect(postScoutCredits(fx.saleId, [entry()])).rejects.toThrow();
  });

  it('PostScoutCredits_RefusesTheSameScoutTwiceInOneRequest', async () => {
    const res = await postScoutCredits(fx.saleId, [entry(), entry()]);
    expect(res.ok ? '' : res.error).toMatch(/more than once/);
  });

  it('PostScoutCredits_RefusesWhenTheScreenSawOtherFigures', async () => {
    const res = await postScoutCredits(fx.saleId, [entry({ seenProposed: 9.99 })]);
    expect(res.ok ? '' : res.error).toMatch(/figures changed/);
  });

  it('PostScoutCredits_PostsTheProposal_ToTheScoutsAccount', async () => {
    const res = await postScoutCredits(fx.saleId, [entry()]);
    const { data } = await admin.from('financial_transactions').select('amount, memo').eq('wreath_sale_id', fx.saleId).eq('person_id', fx.sellerA.personId);
    expect([res, data]).toEqual([{ ok: true, posted: 1, total: PROPOSED }, [{ amount: PROPOSED, memo: `Wreath sale ${fx.year}: 30% of profit + 15% of donations` }]]);
  });

  it('PostScoutCredits_RefusesToPostTheSameMoneyAgain_FromAStaleScreen', async () => {
    const res = await postScoutCredits(fx.saleId, [entry()]);
    expect(res.ok ? '' : res.error).toMatch(/figures changed/);
  });
});
