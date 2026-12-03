import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FrontPageData } from '../src/app/admin/(workspace)/posts/front-page-data';
import type { FrontPageRow } from '../src/lib/front-page';

const saveFrontPage = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/admin/posts',
  useSearchParams: () => new URLSearchParams()
}));
vi.mock('../src/app/admin/(workspace)/posts/actions', () => ({
  saveFrontPage: (...a: unknown[]) => saveFrontPage(...a)
}));

const { FrontPageOrder } = await import('../src/app/admin/(workspace)/posts/front-page-order');

/** The Front page order panel (Posts admin UX step 7, design §3): two lists, one save bar. */
function row(id: number, over: Partial<FrontPageRow> = {}): FrontPageRow {
  return { key: `p${id}`, id, title: `Post ${id}`, isDated: false, entryDate: null, until: null, startsOn: null, sortMs: id, publishedDay: '2026-11-24', ...over };
}

function data(over: Partial<FrontPageData> = {}): FrontPageData {
  return {
    headline: [row(1, { until: '2026-12-20' }), row(2, { until: '2027-02-21' })],
    otherNews: [row(5, { sortMs: 5 }), row(4, { sortMs: 4 }), row(3, { sortMs: 3 })],
    queuedHere: [],
    ended: { headline: [], otherNews: [] },
    otherNotYet: [],
    available: [],
    arranged: false,
    ...over
  };
}

const titles = (scope: HTMLElement) => within(scope).getAllByRole('link', { name: /^Post \d+$/ }).map((a) => a.textContent);

beforeEach(() => {
  saveFrontPage.mockReset();
  saveFrontPage.mockResolvedValue({ ok: true });
});

describe('Front page order', () => {
  it('Leader_CannotSaveOrder_WhenNothingChanged', () => {
    render(<FrontPageOrder data={data()} />);
    expect((screen.getByRole('button', { name: 'Saved' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('Leader_CanReorderHeadlineQueue_ByArrows', async () => {
    render(<FrontPageOrder data={data()} />);
    const queue = screen.getByRole('heading', { name: 'Headline queue' }).parentElement!;
    await userEvent.click(within(queue).getAllByRole('button', { name: 'Move down' })[0]);
    await userEvent.click(screen.getByRole('button', { name: 'Save order' }));
    expect(saveFrontPage).toHaveBeenCalledWith(expect.objectContaining({ headline: [2, 1] }));
  });

  it('Leader_SeesArrangedByHand_AndGoesBackToDateOrder', async () => {
    render(<FrontPageOrder data={data()} />);
    const other = screen.getByRole('heading', { name: 'In Other News' }).closest('div')!.parentElement!;
    await userEvent.click(within(other).getAllByRole('button', { name: 'Move up' })[2]);
    expect(within(other).queryByText('Arranged by hand')).not.toBeNull();
    await userEvent.click(within(other).getByRole('button', { name: 'Back to date order' }));
    expect([within(other).getByText('Date order').textContent, ...titles(other)]).toEqual(['Date order', 'Post 5', 'Post 4', 'Post 3']);
  });

  it('SavesOnlyTheArrangedRows_AsArranged', async () => {
    render(<FrontPageOrder data={data()} />);
    const other = screen.getByRole('heading', { name: 'In Other News' }).closest('div')!.parentElement!;
    // Lift Post 3 (the oldest story) to the top: one row arranged, the rest still in date order.
    await userEvent.click(within(other).getAllByRole('button', { name: 'Move up' })[2]);
    await userEvent.click(within(other).getAllByRole('button', { name: 'Move up' })[1]);
    await userEvent.click(screen.getByRole('button', { name: 'Save order' }));
    expect(saveFrontPage).toHaveBeenCalledWith({ headline: [1, 2], otherNews: [3, 5, 4], removed: [], arrangedCount: 1 });
  });

  it('Leader_SeesNeverShowsWarning_WhenQueuedHeadlineEndsFirst', () => {
    render(<FrontPageOrder data={data({ headline: [row(1, { until: '2026-12-20' }), row(2, { until: '2026-12-18' })] })} />);
    expect(screen.getByRole('status').textContent).toContain('would never show');
  });

  it('Leader_SeesNotShowingNow_ForPostsPastShowUntil', () => {
    render(<FrontPageOrder data={data({ ended: { headline: [row(9, { title: 'Wreath Pickup', until: '2026-11-22' })], otherNews: [] } })} />);
    expect(screen.getByText('Wreath Pickup').closest('li')!.textContent).toContain('Ended Nov 22, 2026');
  });

  it('AStory_HasNoTakeOffButton_InOtherNews', () => {
    render(<FrontPageOrder data={data()} />);
    const other = screen.getByRole('heading', { name: 'In Other News' }).closest('div')!.parentElement!;
    expect(within(other).queryAllByRole('button', { name: 'Take off the home page' })).toHaveLength(0);
  });

  it('TakingADatedPostOff_SendsItAsRemoved', async () => {
    render(<FrontPageOrder data={data({ otherNews: [row(6, { isDated: true, entryDate: '2027-01-23' }), row(5)] })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Take off the home page' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save order' }));
    expect(saveFrontPage).toHaveBeenCalledWith(expect.objectContaining({ otherNews: [5], removed: [6] }));
  });

  it('TakingAStoryOffTheQueue_PutsItBackInTheFeed', async () => {
    render(<FrontPageOrder data={data()} />);
    const queue = screen.getByRole('heading', { name: 'Headline queue' }).parentElement!;
    await userEvent.click(within(queue).getAllByRole('button', { name: 'Take off the Headline queue' })[1]);
    await userEvent.click(screen.getByRole('button', { name: 'Save order' }));
    expect(saveFrontPage).toHaveBeenCalledWith(expect.objectContaining({ headline: [1], removed: [] }));
  });
});
