import { describe, it, expect, vi, afterEach } from 'vitest';
import { adminClient } from './helpers/admin-client';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/require-capability', () => ({
  requireCapability: async () => ({ personId: null, label: 'vitest-audit-fill' })
}));
vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  return { createAdminClient: () => make() };
});

import { fillMissingRankRequirements } from '../src/app/admin/(workspace)/advancement/audits/actions';

/**
 * The Audits Fill In writing a merit badge award (Merit Badges Ready to Award, 2026-12-06). Charlie Walters (D03) is
 * the test scout; every row this file writes carries entered_by 'vitest-audit-fill' and is hard-deleted after.
 */
const admin = adminClient();
const SCOUT = 'D03';
const ENTERED_BY = 'vitest-audit-fill';

function form(items: unknown[]): FormData {
  const fd = new FormData();
  fd.set('scout_id', SCOUT);
  fd.set('date', '2026-11-08');
  fd.set('by', 'KPD');
  fd.set('items', JSON.stringify(items));
  return fd;
}
const climbingAward = { code: 'MB:climbing', label: 'Climbing merit badge earned', kind: 'merit_badge_award' };
async function written() {
  const { data } = await admin.from('ledger_entries').select('kind, code').eq('entered_by', ENTERED_BY);
  return data ?? [];
}

afterEach(async () => {
  await admin.from('ledger_entries').delete().eq('entered_by', ENTERED_BY);
});

describe('audit Fill In — merit badge awards', () => {
  it('AuditFill_WritesAMeritBadgeAwardRow', async () => {
    await fillMissingRankRequirements(form([climbingAward]));
    expect(await written()).toEqual([{ kind: 'merit_badge_award', code: 'MB:climbing' }]);
  });

  it('AuditFill_WritesTheAwardWithFastEntrysUnit', async () => {
    await fillMissingRankRequirements(form([climbingAward]));
    const { data } = await admin.from('ledger_entries').select('unit').eq('entered_by', ENTERED_BY);
    expect(data).toEqual([{ unit: 'award' }]);
  });

  it('AuditFill_DoesNotWriteTheSameAwardTwice', async () => {
    await fillMissingRankRequirements(form([climbingAward]));
    await fillMissingRankRequirements(form([climbingAward]));
    expect((await written()).length).toBe(1);
  });

  it('AuditFill_RefusesAKindOutsideTheAllowList', async () => {
    const res = await fillMissingRankRequirements(form([{ code: 'X', label: 'x', kind: 'service_hours' }]));
    expect([res.ok, (await written()).length]).toEqual([false, 0]);
  });

  it('AuditFill_RefusesABadgeNotInTheCatalog', async () => {
    const res = await fillMissingRankRequirements(form([{ ...climbingAward, code: 'MB:zz-not-a-badge' }]));
    expect([res.ok, (await written()).length]).toEqual([false, 0]);
  });

  it('AuditFill_RefusesAnAward_WhenSomeRequirementsAreStillOpen', async () => {
    await admin.from('ledger_entries').insert({ scout_id: SCOUT, date: '2026-11-01', kind: 'merit_badge_requirement', code: 'climbing-1a', label: 'x', by: 'KPD', entered_by: ENTERED_BY });
    const res = await fillMissingRankRequirements(form([climbingAward]));
    expect([res.ok, (await written()).filter((r) => r.kind === 'merit_badge_award').length]).toEqual([false, 0]);
  });

  it('AuditFill_RejectsAMalformedItem_WithoutThrowing', async () => {
    const res = await fillMissingRankRequirements(form([{ code: 1, label: 'x', kind: 'merit_badge_award' }]));
    expect(res.ok).toBe(false);
  });

  it('AuditFill_WritesOneRow_WhenThePayloadRepeatsAnItem', async () => {
    await fillMissingRankRequirements(form([climbingAward, climbingAward]));
    expect((await written()).length).toBe(1);
  });

  it('AuditFill_RefusesAnAwardCodeWithoutTheMbPrefix', async () => {
    const res = await fillMissingRankRequirements(form([{ ...climbingAward, code: 'climbing' }]));
    expect(res.ok).toBe(false);
  });
});
