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

import { setPostHome } from '../src/app/admin/(workspace)/posts/actions';

/**
 * The Posts list's one-click home switch (row menu), which replaced setEntryPromoted and setFeatured when the legacy
 * flags were dropped (2026-12-03). It writes home_placement only. Test-owned rows.
 */
const sb = adminClient();
const ids: number[] = [];

async function post(extra: Record<string, unknown> = {}): Promise<number> {
  const { data, error } = await sb
    .from('calendar_entries')
    .insert({ entry_date: '2091-05-01', is_dated: true, on_calendar: true, category: 'Campout / Overnight', title: 'ZZVITEST home switch', status: 'published', published_at: '2091-01-01T12:00:00Z', ...extra })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  ids.push(data.id);
  return data.id as number;
}
const story = () => post({ is_dated: false, on_calendar: false, category: 'Scout News' });
const read = async (id: number) =>
  (await sb.from('calendar_entries').select('home_placement, featured_order').eq('id', id).single()).data as { home_placement: string; featured_order: number | null };

afterAll(async () => {
  if (ids.length) await sb.from('calendar_entries').delete().in('id', ids);
});

describe('setPostHome', () => {
  it('Leader_PutsADatedPostOnTheHomePage_InOtherNews', async () => {
    const id = await post();
    await setPostHome(id, 'other_news');
    expect((await read(id)).home_placement).toBe('other_news');
  });

  it('Leader_TakesADatedPostOffTheHomePage', async () => {
    const id = await post({ home_placement: 'other_news' });
    await setPostHome(id, 'none');
    expect((await read(id)).home_placement).toBe('none');
  });

  it('Leader_MakesAStoryAHeadline_AtTheEndOfTheQueue', async () => {
    const before = (await sb.from('calendar_entries').select('featured_order').eq('home_placement', 'headline').not('featured_order', 'is', null).order('featured_order', { ascending: false }).limit(1)).data?.[0]?.featured_order ?? 0;
    const id = await story();
    await setPostHome(id, 'headline');
    expect(await read(id)).toEqual({ home_placement: 'headline', featured_order: (before as number) + 1 });
  });

  it('AStoryTakenOffTheHomePage_GoesBackToTheFeed', async () => {
    const id = await story();
    await sb.from('calendar_entries').update({ home_placement: 'headline', featured_order: 5 }).eq('id', id);
    await setPostHome(id, 'none');
    expect(await read(id)).toEqual({ home_placement: 'other_news', featured_order: null });
  });

  it('ABadPlacement_IsRefused', async () => {
    const id = await post();
    expect((await setPostHome(id, 'pinned' as never)).ok).toBe(false);
  });
});
