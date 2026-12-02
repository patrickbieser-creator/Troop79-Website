import { describe, it, expect, vi, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/require-capability', () => ({
  requireCapability: async () => ({ personId: null, label: 'ZZVitest' })
}));
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn() }));
vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  return { createAdminClient: () => make() };
});

import { addPostDate, removePostDate } from '../src/app/admin/(workspace)/posts/actions';

/**
 * Posts Phase 4b: a story grows into a dated post by adding a date (decision 6), and a dated post can go back to a
 * story while nothing hangs off the date. A proposal is approved before it can take a date (decision 4). The database
 * enforces the same rules (Phase 1); these actions ask first and say why in plain words. Test-owned rows only.
 */
const sb = adminClient();
const ids: number[] = [];

async function story(extra: Record<string, unknown> = {}) {
  const { data, error } = await sb
    .from('calendar_entries')
    .insert({ entry_date: '2001-02-03', is_dated: false, on_calendar: false, category: 'Scout News', title: 'ZZVITEST date story', published_at: '2001-02-03T18:00:00Z', ...extra })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  ids.push(data.id);
  return data.id as number;
}

const row = async (id: number) =>
  (await sb.from('calendar_entries').select('is_dated, entry_date, end_date, on_calendar, start_time').eq('id', id).single()).data!;

afterAll(async () => {
  if (ids.length) await sb.from('calendar_entries').delete().in('id', ids);
});

describe('adding a date', () => {
  it('Leader_CanAddADate_ToAStory_AndItJoinsTheCalendar', async () => {
    const id = await story();
    const res = await addPostDate(id, { date: '2091-07-04', endDate: '2091-07-06', startTime: '17:00', endTime: '', onCalendar: true });
    expect([res.ok, await row(id)]).toEqual([
      true,
      { is_dated: true, entry_date: '2091-07-04', end_date: '2091-07-06', on_calendar: true, start_time: '17:00:00' }
    ]);
  });

  it('Leader_CannotAddADate_ToAProposal', async () => {
    const id = await story({ status: 'pending', published_at: null });
    expect(await addPostDate(id, { date: '2091-07-04', onCalendar: true })).toEqual({
      ok: false,
      error: 'Approve the proposal first: a proposal is a story until a leader publishes it.'
    });
  });

  it('Leader_CannotAddADate_WhenTheEndIsBeforeTheStart', async () => {
    const id = await story();
    expect((await addPostDate(id, { date: '2091-07-04', endDate: '2091-07-01', onCalendar: true })).error).toBe(
      'The last day is before the first day.'
    );
  });

  it('Leader_CannotAddADate_WithoutADate', async () => {
    const id = await story();
    expect((await addPostDate(id, { date: '', onCalendar: true })).error).toBe('Pick the date.');
  });
});

describe('removing the date', () => {
  it('Leader_CanRemoveTheDate_WhenNothingDependsOnIt_AndItBecomesAStoryAgain', async () => {
    const id = await story();
    await addPostDate(id, { date: '2091-07-04', startTime: '17:00', onCalendar: true });
    const res = await removePostDate(id);
    expect([res.ok, await row(id)]).toEqual([
      true,
      { is_dated: false, entry_date: '2001-02-03', end_date: null, on_calendar: false, start_time: null }
    ]);
  });

  it('Leader_IsToldWhy_WhenTheDatedPostHasASignup', async () => {
    const id = await story();
    await addPostDate(id, { date: '2091-07-04', onCalendar: true });
    await sb.from('event_signups').insert({ calendar_entry_id: id, deadline: '2091-07-01T21:00:00-05:00' });
    expect((await removePostDate(id)).error).toBe('This post still has a signup, so it needs its date.');
  });

  it('Leader_IsToldToChangeTheCategory_WhenRemovingTheDateOfAMeeting', async () => {
    const id = await story();
    await addPostDate(id, { date: '2091-07-04', onCalendar: true });
    await sb.from('calendar_entries').update({ category: 'Troop Meeting' }).eq('id', id);
    expect((await removePostDate(id)).error).toBe('The meeting category needs a date. Change the category first.');
  });
});
