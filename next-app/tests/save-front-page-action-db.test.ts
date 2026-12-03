import { describe, it, expect, vi, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), updateTag: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('@/lib/require-capability', () => ({
  requireCapability: async () => ({ personId: null, label: 'ZZVitest Leader' })
}));
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn() }));
vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  return { createAdminClient: () => make() };
});

import { saveFrontPage } from '../src/app/admin/(workspace)/posts/actions';

/** The Front page order panel's Save action (Posts admin UX step 7), against the real local database. */
const sb = adminClient();
const ids: number[] = [];

async function post(): Promise<number> {
  const { data, error } = await sb
    .from('calendar_entries')
    .insert({ entry_date: '2091-05-01', is_dated: true, on_calendar: true, category: 'Campout / Overnight', title: 'ZZVITEST front page', status: 'published', published_at: '2091-01-01T12:00:00Z' })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  ids.push(data.id);
  return data.id as number;
}

afterAll(async () => {
  if (ids.length) await sb.from('calendar_entries').delete().in('id', ids);
});

describe('saveFrontPage', () => {
  it('Leader_SavesBothLists', async () => {
    const [h, o] = [await post(), await post()];
    const res = await saveFrontPage({ headline: [h], otherNews: [o], removed: [], arrangedCount: 0 });
    const rows = (await sb.from('calendar_entries').select('id, home_placement').in('id', [h, o]).order('id')).data!;
    expect([res.ok, ...rows.map((r) => r.home_placement)]).toEqual([true, 'headline', 'other_news']);
  });

  it('SaysTheDatabasesOwnReason_ForAPostInTwoLists', async () => {
    const a = await post();
    expect(await saveFrontPage({ headline: [a], otherNews: [a], removed: [], arrangedCount: 0 })).toEqual({ ok: false, error: 'A post can be in one list only.' });
  });

  it('RefusesAListNoPanelWouldSend', async () => {
    const res = await saveFrontPage({ headline: Array.from({ length: 201 }, (_, i) => i + 1), otherNews: [], removed: [], arrangedCount: 0 });
    expect(res.ok).toBe(false);
  });
});
