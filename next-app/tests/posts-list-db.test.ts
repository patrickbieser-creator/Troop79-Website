import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { loadPostsList, loadPostsTabCounts, countProposed, allTabSegments } from '../src/lib/posts-list';

/**
 * Posts Phase 4a: the one Posts list. Each tab is a query; counts follow the search and category; meetings show in
 * Upcoming and All unless a leader hides them (Patrick, 2026-12-02: they had looked missing behind an opt-in switch). Test-owned rows in a test-only category, plus one meeting in the real
 * Troop Meeting category (only one category may carry meeting behavior), all dated in 2090 so no real post shares
 * their window; every query is narrowed by the category filter.
 */
const sb = adminClient();
const TODAY = '2090-06-15';
const CAT = `ZZVITEST PL ${process.pid}`;
const MEET = 'Troop Meeting';
const ids: Record<string, number> = {};

async function post(name: string, row: Record<string, unknown>) {
  const { data, error } = await sb
    .from('calendar_entries')
    .insert({ category: CAT, title: `ZZVITEST PL ${name}`, entry_date: '2090-06-20', ...row })
    .select('id')
    .single();
  if (error) throw new Error(`${name}: ${error.message}`);
  ids[name] = data.id;
}

beforeAll(async () => {
  const { error } = await sb.from('calendar_categories').insert({ label: CAT, color: '#556677', sort_order: 9981 });
  if (error) throw new Error(error.message);
  const story = { is_dated: false, on_calendar: false, entry_date: '2090-06-01' };
  await post('story', { ...story });
  await post('proposal', { ...story, status: 'pending', title: 'ZZVITEST PL proposal, (with) commas' });
  await post('storyDraft', { ...story, status: 'draft' });
  await post('eventDraft', { status: 'draft' });
  await post('upcoming', { entry_date: '2090-06-20' });
  await post('underway', { entry_date: '2090-06-10', end_date: '2090-06-16' });
  await post('past', { entry_date: '2090-06-01' });
  await post('meeting', { category: MEET, entry_date: '2090-06-21' });
  await post('archivedStory', { ...story, archived_at: '2090-06-02T12:00:00Z', archived_by: 'ZZ' });
  await post('archivedEvent', { entry_date: '2090-05-01', archived_at: '2090-06-02T12:00:00Z', archived_by: 'ZZ' });
});

afterAll(async () => {
  await sb.from('calendar_entries').delete().in('id', Object.values(ids));
  await sb.from('calendar_categories').delete().eq('label', CAT);
});

const list = async (tab: Parameters<typeof loadPostsList>[1]['tab'], extra: Partial<Parameters<typeof loadPostsList>[1]> = {}) =>
  (await loadPostsList(sb, { tab, category: CAT, page: 1, ...extra }, TODAY)).rows.map((r) => r.id);
const has = (got: number[], ...names: string[]) => names.map((n) => got.includes(ids[n]));

describe('the Posts list tabs', () => {
  it('Leader_SeesOnlyUndatedPublished_OnNewsTab', async () => {
    expect(has(await list('news'), 'story', 'proposal', 'storyDraft', 'upcoming', 'archivedStory')).toEqual([true, false, false, false, false]);
  });

  it('Leader_SeesDatedAndUndatedDrafts_OnDraftsTab', async () => {
    expect(has(await list('drafts'), 'storyDraft', 'eventDraft', 'story', 'upcoming')).toEqual([true, true, false, false]);
  });

  it('Leader_SeesOnlyPending_OnProposedTab', async () => {
    expect(has(await list('proposed'), 'proposal', 'story', 'storyDraft')).toEqual([true, false, false]);
  });

  it('Leader_SeesAMultiDayEventInUpcoming_UntilItsLastDay', async () => {
    expect(has(await list('upcoming'), 'upcoming', 'underway', 'past', 'eventDraft')).toEqual([true, true, false, false]);
  });

  it('Leader_SeesAPastEvent_OnPastTab', async () => {
    expect(has(await list('past'), 'past', 'underway', 'archivedEvent')).toEqual([true, false, false]);
  });

  it('Leader_SeesMeetingsInUpcoming_ByDefault', async () => {
    const r = await loadPostsList(sb, { tab: 'upcoming', category: MEET, page: 1 }, TODAY);
    expect([r.rows.map((x) => x.id).includes(ids.meeting), r.meetingsHidden]).toEqual([true, 0]);
  });

  it('Leader_DoesNotSeeMeetingsInUpcoming_WhenHideMeetingsOn', async () => {
    const r = await loadPostsList(sb, { tab: 'upcoming', category: MEET, meetings: false, page: 1 }, TODAY);
    expect([r.rows.length, r.meetingsHidden]).toEqual([0, 1]);
  });

  it('Leader_SeesArchivedPostsOfEitherKind_OnArchivedTab', async () => {
    expect(has(await list('archived'), 'archivedStory', 'archivedEvent', 'story')).toEqual([true, true, false]);
  });

  it('Leader_SearchSurvivesCommaAndParens_InTheQuery', async () => {
    expect(has(await list('proposed', { q: 'commas, (with' }), 'proposal')).toEqual([false]);
    expect(has(await list('proposed', { q: '(with) commas' }), 'proposal')).toEqual([true]);
  });

  it('Leader_SeesTabCountsFollowTheCategory', async () => {
    const c = await loadPostsTabCounts(sb, { category: CAT }, TODAY);
    expect(c).toEqual({ all: 7, drafts: 2, proposed: 1, news: 1, upcoming: 2, past: 1, archived: 2 });
  });

  it('Leader_SeesTheProposedCount_WhateverTheFilter', async () => {
    expect(await countProposed(sb)).toBeGreaterThanOrEqual(1);
  });

  it('Leader_SeesTheNewestStoryFirst_OnNewsTab', async () => {
    const r = await loadPostsList(sb, { tab: 'news', page: 1 }, TODAY);
    const dates = r.rows.map((x) => x.entry_date);
    expect(dates).toEqual([...dates].sort().reverse());
  });
});

describe('the All tab (Posts admin UX step 4)', () => {
  it('Leader_SeesEveryPostButArchived_OnAllTab', async () => {
    const got = await list('all', { meetings: true });
    expect(has(got, 'story', 'proposal', 'storyDraft', 'eventDraft', 'upcoming', 'underway', 'past', 'archivedStory', 'archivedEvent')).toEqual([
      true, true, true, true, true, true, true, false, false
    ]);
  });

  it('Leader_SeesAllGrouped_ProposedDraftsUpcomingNewsPast', async () => {
    const got = await list('all', { meetings: true });
    const order = ['proposal', 'storyDraft', 'upcoming', 'story', 'past'].map((n) => got.indexOf(ids[n]));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('Leader_SeesTheFiveTabCountsAddUpToAll', async () => {
    const c = await loadPostsTabCounts(sb, { category: CAT, meetings: true }, TODAY);
    const { count } = await sb.from('calendar_entries').select('id', { count: 'exact', head: true }).eq('category', CAT).is('archived_at', null);
    expect(c.drafts + c.proposed + c.upcoming + c.news + c.past).toBe(count);
    expect(c.all).toBe(count);
  });

  it('Leader_SeesMeetingsInAll_ByDefault', async () => {
    const res = await loadPostsList(sb, { tab: 'all', category: MEET, q: 'ZZVITEST PL', page: 1 }, TODAY);
    expect(res.rows.map((r) => r.id)).toContain(ids.meeting);
  });

  it('Leader_DoesNotSeeMeetingsInAll_WhenHideMeetingsOn', async () => {
    const res = await loadPostsList(sb, { tab: 'all', category: MEET, q: 'ZZVITEST PL', meetings: false, page: 1 }, TODAY);
    expect(res.rows.map((r) => r.id)).not.toContain(ids.meeting);
    expect(res.meetingsHidden).toBe(1);
  });
});

describe('allTabSegments', () => {
  const counts = { proposed: 3, drafts: 0, upcoming: 30, news: 4, past: 100 };

  it('PageOne_TakesProposedThenUpcoming', () => {
    expect(allTabSegments(counts, 0, 25)).toEqual([
      { tab: 'proposed', from: 0, to: 2 },
      { tab: 'upcoming', from: 0, to: 21 }
    ]);
  });

  it('PageTwo_SpansUpcomingNewsAndPast', () => {
    expect(allTabSegments(counts, 25, 25)).toEqual([
      { tab: 'upcoming', from: 22, to: 29 },
      { tab: 'news', from: 0, to: 3 },
      { tab: 'past', from: 0, to: 12 }
    ]);
  });

  it('APastTheEndPage_IsEmpty', () => {
    expect(allTabSegments(counts, 500, 25)).toEqual([]);
  });
});
