import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PostRowVM } from '../src/app/admin/(workspace)/posts/posts-list';

const deletePost = vi.fn();
const archivePost = vi.fn();
const writeRecap = vi.fn();
const push = vi.fn();
const setPostHome = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push }),
  usePathname: () => '/admin/posts',
  useSearchParams: () => new URLSearchParams()
}));
vi.mock('../src/app/admin/(workspace)/posts/actions', () => ({
  deletePost: (...a: unknown[]) => deletePost(...a),
  archivePost: (...a: unknown[]) => archivePost(...a),
  unarchivePost: vi.fn(),
  writeRecap: (...a: unknown[]) => writeRecap(...a),
  loadMergeTargets: vi.fn(),
  setPostHome: (...a: unknown[]) => setPostHome(...a)
}));
vi.mock('../src/app/admin/(workspace)/calendar/actions', () => ({
  cloneCalendarEntry: vi.fn(),
  mergeCalendarEntries: vi.fn()
}));
vi.mock('../src/app/admin/(workspace)/news/articles/actions', () => ({
  cloneArticle: vi.fn()
}));
vi.mock('../src/app/admin/(workspace)/posts/save-post', () => ({ publishPost: vi.fn() }));

const { PostsList } = await import('../src/app/admin/(workspace)/posts/posts-list');

/**
 * The Posts list's designed delete and recap fork (Posts 4c): the server is asked first; a post with history offers
 * Archive instead; otherwise the dialog names the consequence. Write the recap is offered on Past rows only.
 */
function row(over: Partial<PostRowVM>): PostRowVM {
  return {
    id: 7,
    slug: 'hat-2026',
    title: 'HAT 2026',
    category: 'Campout / Overnight',
    is_dated: true,
    status: 'published',
    archived_at: null,
    entry_date: '2026-10-09',
    end_date: '2026-10-11',
    start_time: null,
    published_at: '2026-09-01T12:00:00Z',
    created_at: '2026-09-01T12:00:00Z',
    author_name: 'Pat',
    author_role: 'leader',
    featured_order: null,
    home_placement: 'none',
    on_calendar: true,
    promo_start: null,
    promo_end: null,
    location: null,
    bucket_id: null,
    stageKey: 'past',
    stageLabel: 'Past',
    agendaId: null,
    agendaStatus: null,
    signupId: null,
    signupStatus: null,
    attendance: null,
    going: null,
    moneyRows: 0,
    recapId: null,
    ...over
  } as PostRowVM;
}

function renderList(rows: PostRowVM[]) {
  const counts = { all: rows.length, drafts: 0, proposed: 0, news: 0, upcoming: 0, past: rows.length, archived: 0 };
  render(
    <PostsList
      rows={rows}
      sp={{}}
      tab="past"
      counts={counts}
      q=""
      category=""
      meetings={false}
      meetingsHidden={0}
      sort="when"
      dir="desc"
      categories={[
        { label: 'Campout / Overnight', color: '#000', sort_order: 1, behavior: null, template: null, credit_kind: null },
        { label: 'Troop Meeting', color: '#000', sort_order: 2, behavior: 'meeting', template: 'meeting', credit_kind: null }
      ] as never}
      today="2026-12-02"
    />
  );
}

const menu = (title: RegExp) => screen.getByRole('combobox', { name: title });

describe('Posts list — designed delete and recap (Posts 4c)', () => {
  beforeEach(() => {
    deletePost.mockReset();
    archivePost.mockReset();
    writeRecap.mockReset();
    push.mockReset();
  });

  it('Leader_SeesArchiveInstead_WhenThePostHasHistory', async () => {
    deletePost.mockResolvedValue({ ok: false, archiveInstead: true, error: 'It has sign-ups: archive it instead, so that history still reads.' });
    archivePost.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    renderList([row({})]);
    await user.selectOptions(menu(/Actions for HAT 2026/), 'delete');
    expect(await screen.findByText(/It has sign-ups: archive it instead/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete post' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Archive it instead' }));
    expect(archivePost).toHaveBeenCalledWith(7);
    expect(deletePost).toHaveBeenCalledTimes(1);
  });

  it('Leader_SeesTheConsequence_ThenDeletes_WhenThePostHasNoHistory', async () => {
    deletePost
      .mockResolvedValueOnce({ ok: false, needsConfirm: true, consequence: 'Deletes “HAT 2026” and its page /posts/hat-2026. This can’t be undone.' })
      .mockResolvedValueOnce({ ok: true });
    const user = userEvent.setup();
    renderList([row({})]);
    await user.selectOptions(menu(/Actions for HAT 2026/), 'delete');
    expect(await screen.findByText(/Deletes “HAT 2026” and its page/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Delete post' }));
    expect(deletePost).toHaveBeenLastCalledWith(7, true);
  });

  it('Leader_IsOfferedWriteTheRecap_OnlyOnPastRows', () => {
    renderList([row({}), row({ id: 8, title: 'Spring Camp', stageKey: 'upcoming', stageLabel: 'Upcoming' })]);
    const past = within(menu(/Actions for HAT 2026/)).queryByRole('option', { name: 'Write the recap…' });
    const upcoming = within(menu(/Actions for Spring Camp/)).queryByRole('option', { name: 'Write the recap…' });
    expect(past).not.toBeNull();
    expect(upcoming).toBeNull();
  });

  it('Leader_IsNotOfferedARecap_ForATroopMeeting', () => {
    renderList([row({ title: 'Troop Meeting', category: 'Troop Meeting' })]);
    expect(within(menu(/Actions for Troop Meeting/)).queryByRole('option', { name: 'Write the recap…' })).toBeNull();
  });

  it('Leader_StartsTheRecap_AndLandsOnTheDraft', async () => {
    writeRecap.mockResolvedValue({ ok: true, id: 99 });
    const user = userEvent.setup();
    renderList([row({})]);
    await user.selectOptions(menu(/Actions for HAT 2026/), 'recap');
    await user.click(screen.getByRole('button', { name: 'Archive and start the recap' }));
    expect(writeRecap).toHaveBeenCalledWith(7, 'copy');
    expect(push).toHaveBeenCalledWith('/admin/calendar/99');
  });

  it('Leader_CanArchiveOnly_FromTheRecapDialog', async () => {
    writeRecap.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    renderList([row({})]);
    await user.selectOptions(menu(/Actions for HAT 2026/), 'recap');
    await user.click(screen.getByRole('radio', { name: /Archive only/ }));
    await user.click(screen.getByRole('button', { name: 'Archive it' }));
    expect(writeRecap).toHaveBeenCalledWith(7, 'archive');
  });

  it('Leader_PutsADatedPostOnTheHomePage_FromTheMenu', async () => {
    setPostHome.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    renderList([row({})]);
    await user.selectOptions(menu(/Actions for HAT 2026/), 'home-other_news');
    expect(setPostHome).toHaveBeenCalledWith(7, 'other_news');
  });

  it('Leader_IsOfferedTakeOff_WhenThePostIsOnTheHomePage', () => {
    renderList([row({ home_placement: 'other_news' })]);
    expect(within(menu(/Actions for HAT 2026/)).queryByRole('option', { name: 'Take off the home page' })).not.toBeNull();
  });

  it('Leader_IsOfferedMakeItAHeadline_ForAStory', () => {
    renderList([row({ is_dated: false, home_placement: 'other_news', end_date: null })]);
    expect(within(menu(/Actions for HAT 2026/)).queryByRole('option', { name: 'Make it a headline' })).not.toBeNull();
  });

  it('Leader_TakesAStoryOutOfTheHeadline_BackToTheFeed', async () => {
    setPostHome.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    renderList([row({ is_dated: false, home_placement: 'headline', end_date: null })]);
    await user.selectOptions(menu(/Actions for HAT 2026/), 'home-other_news');
    expect(setPostHome).toHaveBeenCalledWith(7, 'other_news');
  });
});
