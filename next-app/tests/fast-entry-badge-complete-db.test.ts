import { describe, it, expect, vi, afterEach } from 'vitest';
import { adminClient } from './helpers/admin-client';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), updateTag: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock('@/lib/require-capability', () => ({
  requireCapability: async () => ({ personId: null, label: 'vitest-fe-complete' })
}));
vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  return { createAdminClient: () => make() };
});

import { addLedgerEntries } from '../src/app/admin/(workspace)/advancement/fast-entry/actions';

/**
 * Catch it at entry (Patrick, 2026-12-06: "I like 1. Catch the completion during data entry"): a Fast Entry save that
 * completes a merit badge for a scout with no award says so, so the leader can record the badge in one click. The rule
 * is the Merit Badges Ready to Award audit's own (findReadyBadges). Charlie Walters (D03) is the test scout; Basketry
 * has 7 leaves, every one required. Every row this file writes carries entered_by 'vitest-fe-complete' and is
 * hard-deleted after.
 */
const admin = adminClient();
const SCOUT = 'D03';
const ENTERED_BY = 'vitest-fe-complete';
const LEAVES = ['1a', '1b', '2a', '2b', '3a', '3b', '3c'];

async function seed(codes: string[]) {
  const { error } = await admin.from('ledger_entries').insert(
    codes.map((c) => ({ scout_id: SCOUT, date: '2026-11-01', kind: 'merit_badge_requirement', code: `basketry-${c}`, label: c, by: 'KPD', entered_by: ENTERED_BY }))
  );
  if (error) throw new Error(error.message);
}
function save(items: { kind: string; code: string; label: string; unit: string }[]) {
  const fd = new FormData();
  fd.set('date', '2026-11-08');
  fd.set('by', 'KPD');
  fd.set('notes', '');
  fd.set('items', JSON.stringify(items.map((i) => ({ scout_id: SCOUT, ...i }))));
  return addLedgerEntries(fd);
}
const req = (c: string) => ({ kind: 'merit_badge_requirement', code: `basketry-${c}`, label: c, unit: 'complete' });

afterEach(async () => {
  await admin.from('ledger_entries').delete().eq('entered_by', ENTERED_BY);
});

describe('Fast Entry — a save that completes a badge', () => {
  it('FastEntry_ReportsABadgeTheSaveCompleted', async () => {
    await seed(LEAVES.slice(0, -1));
    const res = await save([req('3c')]);
    expect(res.completedBadges?.map((b) => [b.scoutId, b.code])).toEqual([[SCOUT, 'MB:basketry']]);
  });

  it('FastEntry_OffersTheAwardWithFastEntrysOwnLabel', async () => {
    await seed(LEAVES.slice(0, -1));
    const res = await save([req('3c')]);
    expect(res.completedBadges?.[0]?.label).toBe('Basketry — Merit Badge Earned');
  });

  it('FastEntry_ReportsNothing_WhenTheBadgeIsStillOpen', async () => {
    await seed(LEAVES.slice(0, -2));
    const res = await save([req('3b')]);
    expect(res.completedBadges ?? []).toEqual([]);
  });

  it('FastEntry_ReportsNothing_WhenTheSaveAlsoAwardsTheBadge', async () => {
    await seed(LEAVES.slice(0, -1));
    const res = await save([req('3c'), { kind: 'merit_badge_award', code: 'MB:basketry', label: 'Basketry — Merit Badge Earned', unit: 'award' }]);
    expect(res.completedBadges ?? []).toEqual([]);
  });

  it('FastEntry_OffersTheBadge_WhenItsEarlierAwardWasDeleted', async () => {
    await seed(LEAVES.slice(0, -1));
    const { error } = await admin.from('ledger_entries').insert({ scout_id: SCOUT, date: '2026-10-01', kind: 'merit_badge_award', code: 'MB:basketry', label: 'Basketry — Merit Badge Earned', unit: 'award', by: 'KPD', entered_by: ENTERED_BY, deleted_at: new Date().toISOString(), deleted_reason: 'vitest: entered in error' });
    if (error) throw new Error(error.message);
    const res = await save([req('3c')]);
    expect(res.completedBadges?.map((b) => b.code)).toEqual(['MB:basketry']);
  });

  it('FastEntry_ReportsOnlyTheBadgesThisSaveTouched', async () => {
    await seed(LEAVES); // Basketry complete, never awarded: the audit's to report, not this save's
    const res = await save([{ kind: 'merit_badge_requirement', code: 'family-life-1', label: '1', unit: 'complete' }]);
    expect(res.completedBadges ?? []).toEqual([]);
  });

  it('FastEntry_RecordingTheOfferedBadge_WritesTheAward', async () => {
    await seed(LEAVES.slice(0, -1));
    const offer = (await save([req('3c')])).completedBadges![0];
    await save([{ kind: 'merit_badge_award', code: offer.code, label: offer.label, unit: 'award' }]);
    const { data } = await admin.from('ledger_entries').select('unit').eq('entered_by', ENTERED_BY).eq('kind', 'merit_badge_award');
    expect(data).toEqual([{ unit: 'award' }]);
  });
});
