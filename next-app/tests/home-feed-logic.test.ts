import { describe, it, expect } from 'vitest';
import {
  composeHome,
  headlineQueue,
  headlineSchedule,
  homeDay,
  homePositions,
  inShowWindow,
  orderFrontPage,
  otherNews,
  toHomePosts,
  type FeedArticleBase,
  type HomeFieldsBase,
  type PromotedEntryBase
} from '../src/lib/feed-logic';

/**
 * The home page's two lists (Posts admin UX step 7, decisions 4-7 and 19): the Headline queue, In Other News, the
 * headline plus up to 9, and where each post stands. The headline handoff must be today's exactly.
 */
type A = FeedArticleBase & HomeFieldsBase;
type E = PromotedEntryBase & HomeFieldsBase;

const TODAY = new Date(2026, 11, 2); // Dec 2, 2026, local

function story(id: number, publishedDay: string, over: Partial<A> = {}): A {
  return {
    id,
    published_at: `${publishedDay}T18:00:00Z`,
    created_at: `${publishedDay}T18:00:00Z`,
    featured: false,
    featured_order: null,
    home_placement: 'other_news',
    other_news_order: null,
    promo_start: null,
    promo_end: null,
    auto_archive_at: null,
    ...over
  };
}

function dated(id: number, day: string, over: Partial<E> = {}): E {
  return {
    id,
    entry_date: day,
    end_date: null,
    description: null,
    show_on_homepage: true,
    featured: false,
    featured_order: null,
    promo_start: null,
    promo_end: null,
    auto_archive_at: null,
    created_at: '2026-11-01T12:00:00Z',
    home_placement: 'other_news',
    other_news_order: null,
    ...over
  };
}
const headline = <T extends A | E>(x: T, order: number | null): T => ({ ...x, featured: true, featured_order: order, home_placement: 'headline' });
const ids = (xs: { id: number }[]) => xs.map((x) => x.id);

describe('the Headline queue', () => {
  it('Visitor_SeesFirstLiveHeadline_WhenQueueHasSeveral', () => {
    const posts = toHomePosts([headline(story(1, '2026-11-20'), 2)], [headline(dated(2, '2026-12-20'), 1)]);
    expect(composeHome(posts, TODAY).hero?.id).toBe(2);
  });

  it('Visitor_SeesNextHeadline_WhenFirstEnds', () => {
    const posts = toHomePosts([headline(story(1, '2026-11-20'), 2)], [headline(dated(2, '2026-12-01'), 1)]);
    expect(composeHome(posts, TODAY).hero?.id).toBe(1);
  });

  it('Visitor_SeesQueuedHeadlineInOtherNews_UntilItsTurn', () => {
    const posts = toHomePosts([headline(story(1, '2026-11-20'), 2), story(3, '2026-11-25')], [headline(dated(2, '2026-12-20'), 1)]);
    expect(ids(otherNews(posts, TODAY))).toEqual([1, 3]);
  });

  it('Visitor_SeesOtherNewsLeadAsHeadline_WhenEveryHeadlineEnded', () => {
    const posts = toHomePosts([story(3, '2026-11-25')], [headline(dated(2, '2026-12-01'), 1), dated(4, '2026-12-10')]);
    expect(composeHome(posts, TODAY).hero?.id).toBe(4);
  });
});

describe('In Other News', () => {
  it('Visitor_SeesOtherNewsInDateOrder_WhenNothingArranged', () => {
    const posts = toHomePosts([story(1, '2026-11-10'), story(2, '2026-11-28')], [dated(3, '2027-01-23'), dated(4, '2026-12-12')]);
    expect(ids(otherNews(posts, TODAY))).toEqual([4, 3, 2, 1]);
  });

  it('Visitor_SeesArrangedOrder_WhenLeaderDragged', () => {
    const posts = toHomePosts([story(1, '2026-11-10', { other_news_order: 1 }), story(2, '2026-11-28')], [dated(3, '2027-01-23', { other_news_order: 2 }), dated(4, '2026-12-12')]);
    expect(ids(otherNews(posts, TODAY))).toEqual([1, 3, 4, 2]);
  });

  it('Visitor_DoesNotSeeArrangedPost_AfterShowUntil', () => {
    const posts = toHomePosts([story(1, '2026-11-10', { other_news_order: 1, promo_end: '2026-12-01' })], []);
    expect(otherNews(posts, TODAY)).toEqual([]);
  });

  it('Visitor_SeesNineMoreAfterTheHeadline', () => {
    const stories = Array.from({ length: 14 }, (_, i) => story(i + 1, `2026-11-${String(i + 10).padStart(2, '0')}`));
    const { hero, more } = composeHome(toHomePosts(stories, []), TODAY);
    expect([hero?.id, more.length]).toEqual([14, 9]);
  });
});

describe('show window', () => {
  it('ADatedPost_LeavesAfterItsLastDay', () => {
    const [p] = toHomePosts([], [dated(1, '2026-11-29', { end_date: '2026-12-01' })]);
    expect(inShowWindow(p, TODAY)).toBe(false);
  });

  it('AStoryWithNoShowUntil_StaysUntilPushedDown', () => {
    const [p] = toHomePosts([story(1, '2025-01-01')], []);
    expect(inShowWindow(p, TODAY)).toBe(true);
  });

  it('AStoryPastItsShowUntil_IsNotShown', () => {
    const [p] = toHomePosts([story(1, '2025-01-01', { promo_end: '2025-02-01' })], []);
    expect(inShowWindow(p, TODAY)).toBe(false);
  });

  it('AStoryBeforeItsShowFrom_IsNotShown', () => {
    const [p] = toHomePosts([story(1, '2025-01-01', { promo_start: '2099-01-01' })], []);
    expect(inShowWindow(p, TODAY)).toBe(false);
  });

  it('AnUnplacedDatedPost_IsNotShown', () => {
    const [p] = toHomePosts([], [dated(1, '2026-12-20', { home_placement: 'none', show_on_homepage: false })]);
    expect(inShowWindow(p, TODAY)).toBe(false);
  });
});

describe('positions and the schedule', () => {
  it('HomePositions_CountsQueuedHeadlines', () => {
    const posts = toHomePosts([headline(story(1, '2026-11-20'), 2), story(3, '2026-11-25')], [headline(dated(2, '2026-12-20'), 1), dated(5, '2026-11-01', { end_date: null })]);
    const pos = homePositions(posts, TODAY);
    expect([pos.get(2), pos.get(1), pos.get(3), pos.get(5)]).toEqual([
      { list: 'headline', position: 0, state: 'showing' },
      { list: 'headline', position: 1, state: 'queued' },
      { list: 'other_news', position: 2, state: 'showing' },
      { list: 'other_news', position: null, state: 'ended' }
    ]);
  });

  it('HeadlineSchedule_FlagsEndsBeforeItsTurn', () => {
    const queue = headlineQueue(
      toHomePosts([], [headline(dated(1, '2026-12-20'), 1), headline(dated(2, '2026-12-18'), 2), headline(dated(3, '2027-02-21'), 3)]),
      TODAY
    );
    expect(headlineSchedule(queue).map((t) => [t.id, t.status, t.after])).toEqual([
      [1, 'showing', null],
      [2, 'never', '2026-12-20'],
      [3, 'next', '2026-12-20']
    ]);
  });

  it('HeadlineSchedule_WaitsBehindAnOpenEndedHeadline', () => {
    const queue = headlineQueue(toHomePosts([headline(story(1, '2026-11-20'), 1)], [headline(dated(2, '2026-12-20'), 2)]), TODAY);
    expect(headlineSchedule(queue).map((t) => t.status)).toEqual(['showing', 'waiting']);
  });
});

describe('today’s headline handoff is unchanged', () => {
  // The shape of today's page: two featured items in an arranged order, one featured event out of its window, promoted
  // events, and unfeatured stories. The old order's featured prefix (and so the hero) must be the new queue exactly.
  const articles: A[] = [
    headline(story(10, '2026-11-15'), 2),
    story(11, '2026-11-29'),
    story(12, '2026-11-02'),
    headline(story(13, '2026-11-01'), null)
  ];
  const entries: E[] = [
    headline(dated(20, '2026-12-13'), 1),
    headline(dated(21, '2026-11-20'), 3), // ended: dormant today
    dated(22, '2026-12-05'),
    dated(23, '2027-01-09')
  ];

  it('Homepage_HeadlineUnchanged_ForTodaysFixture', () => {
    const old = orderFrontPage(articles, entries, TODAY);
    const isFeatured = (it: (typeof old)[number]) => (it.kind === 'article' ? it.article.featured : it.entry.featured && it.entry.show_on_homepage && it.entry.entry_date >= '2026-12-02');
    const oldPrefix = old.filter(isFeatured).map((it) => (it.kind === 'article' ? it.article.id : it.entry.id));
    const queue = ids(headlineQueue(toHomePosts(articles, entries), TODAY));
    expect([queue, composeHome(toHomePosts(articles, entries), TODAY).hero?.id]).toEqual([oldPrefix, old[0].kind === 'article' ? old[0].article.id : old[0].entry.id]);
  });
});

describe('homeDay', () => {
  it('APostShowingFromToday_IsShowing_OnTheCentralDay', () => {
    const p = { id: 1, item: 1, placement: 'headline' as const, featuredOrder: null, otherNewsOrder: null, isDated: false, entryDate: null, lastDay: null, promoStart: '2026-12-03', promoEnd: null, autoArchiveAt: null, sortMs: 0 };
    expect(headlineQueue([p], homeDay('2026-12-03')).map((x) => x.id)).toEqual([1]);
  });
});
