import { describe, it, expect } from 'vitest';
import { arrangedCount, dateOrder, withAdded, headlineStatuses, otherNewsReason, removedIds, type FrontPageRow } from '../src/lib/front-page';

/** The Front page order panel's rules (Posts admin UX step 7, design §3). */
function row(id: number, over: Partial<FrontPageRow> = {}): FrontPageRow {
  return { key: `p${id}`, id, title: `Post ${id}`, isDated: false, entryDate: null, until: null, startsOn: null, sortMs: id, publishedDay: '2026-11-24', ...over };
}

describe('dateOrder', () => {
  it('PutsUpcomingSoonestFirst_ThenNewsNewestFirst', () => {
    const rows = [row(1, { sortMs: 1 }), row(2, { isDated: true, entryDate: '2027-01-23' }), row(3, { sortMs: 9 }), row(4, { isDated: true, entryDate: '2026-12-12' })];
    expect(dateOrder(rows).map((r) => r.id)).toEqual([4, 2, 3, 1]);
  });
});

describe('otherNewsReason', () => {
  it('SaysUpcoming_ForADatedPost', () => {
    expect(otherNewsReason(row(1, { isDated: true, entryDate: '2027-01-23', until: '2027-01-23' }))).toBe('Upcoming · Jan 23, 2027 · until Jan 23, 2027');
  });

  it('SaysNews_ForAStory', () => {
    expect(otherNewsReason(row(1))).toBe('News · Nov 24, 2026');
  });
});

describe('headlineStatuses', () => {
  it('Leader_SeesNeverShowsWarning_WhenQueuedHeadlineEndsFirst', () => {
    const s = headlineStatuses([row(1, { until: '2026-12-20' }), row(2, { until: '2026-12-18' }), row(3, { until: '2027-02-21' })]);
    expect(s.map((x) => x.never)).toEqual([false, true, false]);
  });

  it('SaysShowingNow_ThenNext', () => {
    const s = headlineStatuses([row(1, { until: '2026-12-20' }), row(2, { until: '2027-02-21' })]);
    expect(s.map((x) => x.text)).toEqual(['Showing now · until Dec 20, 2026', 'Next · takes over after Dec 20, 2026 · until Feb 21, 2027']);
  });

  it('WaitsBehindAHeadlineWithNoEndDate', () => {
    const s = headlineStatuses([row(1), row(2, { until: '2027-02-21' })]);
    expect(s[1].text).toMatch(/^Next · waits until the headline above it is taken off/);
  });
});

describe('arrangedCount', () => {
  it('LiftingOneStory_ArrangesOneRow_NotTheWholeList', () => {
    // date order: 4 (newest), 3, 2, 1; the leader lifted 2 to the top.
    const rows = [row(2, { sortMs: 2 }), row(4, { sortMs: 4 }), row(3, { sortMs: 3 }), row(1, { sortMs: 1 })];
    expect(arrangedCount(rows)).toBe(1);
  });

  it('MovingARowDown_ArrangesDownToIt', () => {
    // date order 4, 3, 2, 1; the leader dropped 4 below 2.
    const rows = [row(3, { sortMs: 3 }), row(2, { sortMs: 2 }), row(4, { sortMs: 4 }), row(1, { sortMs: 1 })];
    expect(arrangedCount(rows)).toBe(2);
  });

  it('Leader_CanResetOtherNews_ToDateOrder', () => {
    const rows = [row(2, { sortMs: 2 }), row(4, { sortMs: 4 })];
    expect(arrangedCount(dateOrder(rows))).toBe(0);
  });
});

describe('withAdded', () => {
  it('SlotsANewPostIn_ByDate_AfterTheArrangedRows', () => {
    const rows = [row(1, { sortMs: 1 }), row(4, { sortMs: 4 }), row(3, { sortMs: 3 })];
    const added = row(9, { isDated: true, entryDate: '2026-12-12' });
    expect(withAdded(rows, added).map((r) => r.id)).toEqual([1, 9, 4, 3]);
  });
});

describe('removedIds', () => {
  it('NamesWhatLeftBothLists', () => {
    expect(removedIds([1, 2, 3], [1], [3])).toEqual([2]);
  });
});
