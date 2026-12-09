import { describe, it, expect, vi, afterAll, beforeAll } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { bucketIdsNow, deleteNewEmptyBuckets } from './helpers/bucket-cleanup';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/require-capability', () => ({
  requireCapability: async () => ({ personId: null, label: 'ZZVitest Leader' })
}));
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn() }));
vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  return { createAdminClient: () => make() };
});

import { savePost, publishPost, unpublishPost } from '../src/app/admin/(workspace)/posts/save-post';

/**
 * The one post editor's save (Posts admin UX step 5 / Posts Phase 4e), against the real local database. One save for
 * every post: a story takes a date (and gives it back) in the same write, and the story fields behave the same on
 * either kind. Carries the Phase 4b date tests over from addPostDate/removePostDate. Test-owned rows only.
 */
const sb = adminClient();
const ids: number[] = [];

async function story(extra: Record<string, unknown> = {}) {
  const { data, error } = await sb
    .from('calendar_entries')
    .insert({ entry_date: '2001-02-03', is_dated: false, on_calendar: false, category: 'Scout News', title: 'ZZVITEST save story', published_at: '2001-02-03T18:00:00Z', ...extra })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  ids.push(data.id);
  return data.id as number;
}

function form(over: Record<string, string> = {}): FormData {
  const f = new FormData();
  const base: Record<string, string> = { title: 'ZZVITEST save story', category: 'Scout News', body: 'Words.', home: 'other', ...over };
  for (const [k, v] of Object.entries(base)) f.set(k, v);
  return f;
}

const row = async (id: number) =>
  (
    await sb
      .from('calendar_entries')
      .select('is_dated, entry_date, end_date, on_calendar, start_time, home_placement, featured_order, promo_end, slug, status, author_name')
      .eq('id', id)
      .single()
  ).data!;

let bucketsBefore: Set<number> = new Set();
beforeAll(async () => {
  bucketsBefore = await bucketIdsNow(sb);
});

afterAll(async () => {
  if (ids.length) {
    // Recaps first (recap_of points at their source), then the rest.
    await sb.from('calendar_entries').update({ recap_of: null }).in('id', ids);
    await sb.from('calendar_entries').delete().in('id', ids);
  }
  await deleteNewEmptyBuckets(sb, bucketsBefore);
});

async function testBucket(): Promise<number> {
  const { data, error } = await sb.from('buckets').insert({ name: `ZZVITEST save bucket ${Date.now()}` }).select('id').single();
  if (error) throw new Error(error.message);
  return data.id as number;
}

describe('savePost: creating', () => {
  it('Leader_CreatesADraftStory_CreditedToThem', async () => {
    const res = await savePost(null, form({ title: 'ZZVITEST brand new story' }));
    ids.push(res.id!);
    expect(await row(res.id!)).toMatchObject({ status: 'draft', is_dated: false, author_name: 'ZZVitest Leader', slug: 'zzvitest-brand-new-story' });
  });

  it('Leader_CreatesADatedPost_OnTheCalendar', async () => {
    const res = await savePost(null, form({ is_dated: '1', entry_date: '2091-07-04', category: 'Campout / Overnight' }));
    ids.push(res.id!);
    expect(await row(res.id!)).toMatchObject({ is_dated: true, entry_date: '2091-07-04', on_calendar: true });
  });

  // Meeting Plan IV's cutover: a troop meeting created from now on starts on the card plan.
  it('Leader_CreatesATroopMeeting_ItStartsOnTheCardPlan', async () => {
    const res = await savePost(null, form({ is_dated: '1', entry_date: '2091-07-05', category: 'Troop Meeting' }));
    ids.push(res.id!);
    const { data } = await sb.from('meeting_plan_meta').select('model').eq('calendar_entry_id', res.id!).maybeSingle();
    expect(data?.model).toBe('cards');
  });

  it('Leader_CannotCreate_WithoutATitle', async () => {
    expect(await savePost(null, form({ title: '' }))).toEqual({ ok: false, error: 'Can’t save yet: the post needs a title.' });
  });
});

describe('savePost: adding a date', () => {
  it('Leader_CanAddADate_ToAStory_AndItJoinsTheCalendar', async () => {
    const id = await story();
    const res = await savePost(id, form({ is_dated: '1', entry_date: '2091-07-04', end_date: '2091-07-06', start_time: '17:00' }));
    expect([res.ok, await row(id)]).toMatchObject([
      true,
      { is_dated: true, entry_date: '2091-07-04', end_date: '2091-07-06', on_calendar: true, start_time: '17:00:00' }
    ]);
  });

  it('Leader_CannotAddADate_ToAProposal', async () => {
    const id = await story({ status: 'pending', published_at: null });
    expect(await savePost(id, form({ is_dated: '1', entry_date: '2091-07-04' }))).toEqual({
      ok: false,
      error: 'Approve the proposal first: a proposal is a story until a leader publishes it.'
    });
  });

  it('Leader_CannotAddADate_WhenTheEndIsBeforeTheStart', async () => {
    const id = await story();
    expect((await savePost(id, form({ is_dated: '1', entry_date: '2091-07-04', end_date: '2091-07-01' }))).error).toBe(
      'Can’t save yet: the last day is before the first day.'
    );
  });
});

describe('savePost: removing the date', () => {
  it('Leader_CanRemoveTheDate_WhenNothingDependsOnIt_AndItBecomesAStoryAgain', async () => {
    const id = await story();
    await savePost(id, form({ is_dated: '1', entry_date: '2091-07-04', start_time: '17:00' }));
    const res = await savePost(id, form());
    expect([res.ok, await row(id)]).toMatchObject([
      true,
      { is_dated: false, entry_date: '2001-02-03', end_date: null, on_calendar: false, start_time: null }
    ]);
  });

  it('Leader_IsToldWhy_WhenTheDatedPostHasASignup', async () => {
    const id = await story();
    await savePost(id, form({ is_dated: '1', entry_date: '2091-07-04' }));
    await sb.from('event_signups').insert({ calendar_entry_id: id, deadline: '2091-07-01T21:00:00-05:00' });
    expect((await savePost(id, form())).error).toBe('This post still has a signup, so it needs its date.');
    await sb.from('event_signups').delete().eq('calendar_entry_id', id);
  });

  it('Leader_IsToldToChangeTheCategory_WhenRemovingTheDateOfAMeeting', async () => {
    const id = await story();
    await savePost(id, form({ is_dated: '1', entry_date: '2091-07-04' }));
    expect((await savePost(id, form({ category: 'Troop Meeting' }))).error).toBe('The meeting category needs a date. Change the category first.');
  });
});

describe('savePost: story fields and placement', () => {
  it('Slug_FollowsTheTitle_UntilFirstPublish', async () => {
    const id = await story({ published_at: null, status: 'draft', slug: 'zzvitest-first-title', title: 'ZZVITEST first title' });
    await savePost(id, form({ title: 'ZZVITEST second title' }));
    expect((await row(id)).slug).toBe('zzvitest-second-title');
  });

  it('Slug_StaysPut_OncePublished', async () => {
    const id = await story({ status: 'published', slug: 'zzvitest-live-address' });
    await savePost(id, form({ title: 'ZZVITEST renamed', slug: 'zzvitest-something-else' }));
    expect((await row(id)).slug).toBe('zzvitest-live-address');
  });

  it('BlankByline_KeepsTheCurrentAuthor', async () => {
    const id = await story({ author_name: 'Someone Else' });
    await savePost(id, form({ author_name: '' }));
    expect((await row(id)).author_name).toBe('Someone Else');
  });

  it('DatedPostOffTheHomePage_KeepsItsShowUntil', async () => {
    const id = await story();
    await savePost(id, form({ is_dated: '1', entry_date: '2091-07-04', home: 'none', promo_end: '2091-07-05' }));
    expect(await row(id)).toMatchObject({ home_placement: 'none', promo_end: '2091-07-05' });
  });

  it('DatedHeadline_IsAHeadline', async () => {
    const id = await story();
    await savePost(id, form({ is_dated: '1', entry_date: '2091-07-04', home: 'headline' }));
    expect(await row(id)).toMatchObject({ home_placement: 'headline' });
  });

  it('Leader_SavesPlacement_AsHomePlacement', async () => {
    const id = await story();
    await savePost(id, form({ is_dated: '1', entry_date: '2091-07-04', home: 'other' }));
    expect((await row(id)).home_placement).toBe('other_news');
  });

  it('ThePanelAndTheEditor_ChangeTheSameStoredOrder', async () => {
    const [a, b] = [await story(), await story()];
    await sb.rpc('save_front_page', { p_headline: [a, b], p_other_news: [], p_removed: [], p_arranged_count: 0 });
    // The editor moves b to In Other News: it leaves the queue (its place cleared) and joins at its date position.
    await savePost(b, form({ home: 'other' }));
    const [ra, rb] = [await row(a), await row(b)];
    expect([ra.home_placement, ra.featured_order, rb.home_placement, rb.featured_order]).toEqual(['headline', 1, 'other_news', null]);
  });

  it('KeepingTheHeadline_KeepsItsPlaceInTheQueue', async () => {
    const id = await story({ home_placement: 'headline', featured_order: 3 });
    await savePost(id, form({ home: 'headline', title: 'Retitled' }));
    expect((await row(id)).featured_order).toBe(3);
  });
});

describe('publishPost and unpublishPost', () => {
  it('Leader_PublishesADraft_AndPutsItBack', async () => {
    const id = await story({ status: 'draft', published_at: null });
    expect((await publishPost(id)).ok).toBe(true);
    expect((await row(id)).status).toBe('published');
    expect((await unpublishPost(id)).ok).toBe(true);
    expect((await row(id)).status).toBe('draft');
  });

  it('Leader_ApprovesAProposal_ByPublishingIt', async () => {
    const id = await story({ status: 'pending', published_at: null });
    await publishPost(id);
    expect((await row(id)).status).toBe('published');
  });

  it('Unpublish_SaysSo_WhenThePostIsNotPublished', async () => {
    const id = await story({ status: 'draft', published_at: null });
    expect((await unpublishPost(id)).error).toBe('Only a published post can go back to a draft.');
  });
});

describe('savePost: what the form doesn’t carry is left alone (QA, step 5)', () => {
  it('ADatedSave_KeepsBucketRecapLinkArchiveAndFrontPageOrder', async () => {
    const bucket = await testBucket();
    const source = await story({ is_dated: true, on_calendar: true, entry_date: '2091-06-01', category: 'Campout / Overnight' });
    const id = await story({
      is_dated: true,
      on_calendar: true,
      entry_date: '2091-07-04',
      category: 'Campout / Overnight',
      bucket_id: bucket,
      recap_of: source,
      archived_at: '2091-07-10T12:00:00Z',
      archived_by: 'ZZVitest',
      // A queue position belongs to a headline (step 7: leaving the Headline queue clears it).
      home_placement: 'headline',
      featured_order: 3
    });
    await savePost(id, form({ is_dated: '1', entry_date: '2091-07-04', category: 'Campout / Overnight', title: 'ZZVITEST kept', home: 'headline' }));
    const r = (await sb.from('calendar_entries').select('bucket_id, recap_of, archived_at, featured_order').eq('id', id).single()).data!;
    expect(r).toEqual({ bucket_id: bucket, recap_of: source, archived_at: '2091-07-10T12:00:00+00:00', featured_order: 3 });
  });

  it('RemovingTheDate_LetsGoOfTheBucket', async () => {
    const bucket = await testBucket();
    const id = await story({ is_dated: true, on_calendar: true, entry_date: '2091-07-04', category: 'Campout / Overnight', bucket_id: bucket });
    await savePost(id, form());
    expect((await sb.from('calendar_entries').select('bucket_id').eq('id', id).single()).data!.bucket_id).toBeNull();
  });

  it('AProposal_StaysAProposal_WhenSaved', async () => {
    const id = await story({ status: 'pending', published_at: null });
    await savePost(id, form({ title: 'ZZVITEST edited proposal' }));
    expect((await row(id)).status).toBe('pending');
  });

  it('AHandTypedDraftSlug_SurvivesTheNextSave', async () => {
    const id = await story({ status: 'draft', published_at: null, slug: 'zzvitest-first' });
    await savePost(id, form({ slug: 'zzvitest-typed-address' }));
    await savePost(id, form({ body: 'More words.' }));
    expect((await row(id)).slug).toBe('zzvitest-typed-address');
  });

  it('ATakenSlug_GetsTheNextNumber', async () => {
    await story({ slug: 'zzvitest-twin-title', title: 'ZZVITEST twin title' });
    const res = await savePost(null, form({ title: 'ZZVITEST twin title' }));
    ids.push(res.id!);
    expect((await row(res.id!)).slug).toBe('zzvitest-twin-title-2');
  });

  it('PublishedOn_Backdates_AndPublishKeepsIt', async () => {
    const id = await story({ status: 'draft', published_at: null });
    await savePost(id, form({ published_on: '2026-03-01' }));
    await publishPost(id);
    const r = (await sb.from('calendar_entries').select('published_at, entry_date').eq('id', id).single()).data!;
    expect([String(r.published_at).slice(0, 10), r.entry_date]).toEqual(['2026-03-01', '2026-03-01']);
  });

  it('AnUnknownPost_SaysItIsGone', async () => {
    expect(await savePost(987654321, form())).toEqual({ ok: false, error: 'That post no longer exists.' });
  });
});
