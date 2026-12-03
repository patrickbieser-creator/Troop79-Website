import { describe, it, expect, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { placementColumns, type HomePlacement } from '../src/lib/post-form';

/**
 * Posts Phase 5 storage (Plans/Posts-Admin-UX.md step 7): home_placement + other_news_order, mirrored to the legacy
 * featured / show_on_homepage pair in both directions while old code may still write them, and the front page panel's
 * one-transaction save. Test-owned rows only.
 */
const sb = adminClient();
const ids: number[] = [];

async function post(extra: Record<string, unknown> = {}): Promise<number> {
  const { data, error } = await sb
    .from('calendar_entries')
    .insert({ entry_date: '2091-05-01', is_dated: true, on_calendar: true, category: 'Campout / Overnight', title: 'ZZVITEST home', status: 'published', published_at: '2091-01-01T12:00:00Z', ...extra })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  ids.push(data.id);
  return data.id as number;
}
const story = (extra: Record<string, unknown> = {}) => post({ is_dated: false, on_calendar: false, category: 'Scout News', ...extra });

type Row = { home_placement: HomePlacement | 'other_news'; featured: boolean; show_on_homepage: boolean; featured_order: number | null; other_news_order: number | null };
const read = async (id: number): Promise<Row> =>
  (await sb.from('calendar_entries').select('home_placement, featured, show_on_homepage, featured_order, other_news_order').eq('id', id).single()).data as Row;

afterAll(async () => {
  if (ids.length) await sb.from('calendar_entries').delete().in('id', ids);
});

describe('the legacy mirror', () => {
  it('NewStory_IsInTheFeed_ByItself', async () => {
    expect((await read(await story())).home_placement).toBe('other_news');
  });

  it('OldCodeInsert_DerivesThePlacement_FromTheFlags', async () => {
    const id = await post({ featured: true, show_on_homepage: true });
    expect((await read(id)).home_placement).toBe('headline');
  });

  it('OldCodeUpdate_DerivesThePlacement_FromTheFlags', async () => {
    const id = await post();
    await sb.from('calendar_entries').update({ show_on_homepage: true }).eq('id', id);
    expect((await read(id)).home_placement).toBe('other_news');
  });

  it.each([
    [true, 'headline'],
    [true, 'other_news'],
    [true, 'none'],
    [false, 'headline'],
    [false, 'other_news']
  ] as const)('LegacyFlags_MatchTheEditorsPlacementColumns_Dated%s_%s', async (isDated, placement) => {
    const id = isDated ? await post() : await story();
    await sb.from('calendar_entries').update({ home_placement: placement }).eq('id', id);
    const r = await read(id);
    const ui = placement === 'other_news' ? 'other' : placement;
    expect({ featured: r.featured, show_on_homepage: r.show_on_homepage }).toEqual(placementColumns(ui, isDated));
  });

  it('AStory_CannotLeaveTheFeed', async () => {
    const id = await story();
    await sb.from('calendar_entries').update({ home_placement: 'none' }).eq('id', id);
    expect((await read(id)).home_placement).toBe('other_news');
  });

  it('AddingADate_KeepsThePlacement_AndPromotesIt', async () => {
    const id = await story();
    await sb.from('calendar_entries').update({ is_dated: true, on_calendar: true, entry_date: '2091-05-01' }).eq('id', id);
    expect(await read(id)).toMatchObject({ home_placement: 'other_news', show_on_homepage: true });
  });
});

describe('leaving a list', () => {
  it('LeavingTheHeadlineQueue_ClearsItsPlace', async () => {
    const id = await post({ home_placement: 'headline', featured_order: 2 });
    await sb.from('calendar_entries').update({ home_placement: 'other_news' }).eq('id', id);
    expect((await read(id)).featured_order).toBeNull();
  });

  it('LeavingOtherNews_ClearsItsPlace', async () => {
    const id = await post({ home_placement: 'other_news', other_news_order: 4 });
    await sb.from('calendar_entries').update({ home_placement: 'headline' }).eq('id', id);
    expect((await read(id)).other_news_order).toBeNull();
  });
});

describe('save_front_page', () => {
  it('WritesBothListsInOrder_AndRemovesWhatWasTakenOff', async () => {
    const [h1, h2, o1, o2, gone, storyGone] = [await post(), await post(), await post(), await story(), await post({ home_placement: 'other_news' }), await story({ home_placement: 'headline' })];
    const { error } = await sb.rpc('save_front_page', { p_headline: [h2, h1], p_other_news: [o2, o1], p_removed: [gone, storyGone], p_arranged_count: 2 });
    expect(error).toBeNull();
    const rows = await Promise.all([h1, h2, o1, o2, gone, storyGone].map(read));
    expect(rows.map((r) => [r.home_placement, r.featured_order, r.other_news_order])).toEqual([
      ['headline', 2, null],
      ['headline', 1, null],
      ['other_news', null, 2],
      ['other_news', null, 1],
      ['none', null, null],
      ['other_news', null, null]
    ]);
  });

  it('ArrangesOnlyTheLeadingRows', async () => {
    const [a, b] = [await post(), await post()];
    await sb.rpc('save_front_page', { p_headline: [], p_other_news: [a, b], p_removed: [], p_arranged_count: 1 });
    expect([(await read(a)).other_news_order, (await read(b)).other_news_order]).toEqual([1, null]);
  });

  it('APostThePanelDidntList_KeepsItsHandOrder', async () => {
    const [listed, unlisted] = [await post({ home_placement: 'other_news' }), await post({ home_placement: 'other_news', other_news_order: 7 })];
    await sb.rpc('save_front_page', { p_headline: [], p_other_news: [listed], p_removed: [], p_arranged_count: 0 });
    expect((await read(unlisted)).other_news_order).toBe(7);
  });

  it('OtherNewsOrder_IsNull_ForDateOrder', async () => {
    const a = await post({ home_placement: 'other_news', other_news_order: 1 });
    await sb.rpc('save_front_page', { p_headline: [], p_other_news: [a], p_removed: [], p_arranged_count: 0 });
    expect((await read(a)).other_news_order).toBeNull();
  });

  it('IsAtomic_WhenAPostIsGone', async () => {
    const a = await post();
    const { error } = await sb.rpc('save_front_page', { p_headline: [a, 987654321], p_other_news: [], p_removed: [], p_arranged_count: 0 });
    expect([error?.message, (await read(a)).home_placement]).toEqual(['Post 987654321 no longer exists.', 'none']);
  });

  it('RefusesAPostInTwoLists', async () => {
    const a = await post();
    const { error } = await sb.rpc('save_front_page', { p_headline: [a], p_other_news: [a], p_removed: [], p_arranged_count: 0 });
    expect(error?.message).toBe('A post can be in one list only.');
  });
});
