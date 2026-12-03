import { describe, it, expect } from 'vitest';
import { parsePostForm, postFormProblems, placementColumns, placementOf, storedPlacement, slugFollowsTitle, type HomePlacement } from '../src/lib/post-form';

/** The one post editor's form rules (Posts admin UX step 5 / Posts Phase 4e). */
function fd(over: Record<string, string> = {}): FormData {
  const f = new FormData();
  const base: Record<string, string> = { title: 'HAT 2026', category: 'Campout / Overnight', body: 'We hiked.', ...over };
  for (const [k, v] of Object.entries(base)) f.set(k, v);
  return f;
}

describe('parsePostForm', () => {
  it('Story_IgnoresDateFields_WhenNotDated', () => {
    const f = parsePostForm(fd({ entry_date: '2026-10-09', location: 'Camp', on_calendar: '1' }));
    expect(f).toMatchObject({ isDated: false, endDate: null, location: null, onCalendar: false });
  });

  it('DatedPost_IsOnTheCalendar_UnlessTurnedOff', () => {
    expect(parsePostForm(fd({ is_dated: '1', entry_date: '2026-10-09' })).onCalendar).toBe(true);
    expect(parsePostForm(fd({ is_dated: '1', entry_date: '2026-10-09', on_calendar: '0' })).onCalendar).toBe(false);
  });

  it('Hero_IsShown_UnlessTurnedOff', () => {
    expect(parsePostForm(fd()).showHero).toBe(true);
    expect(parsePostForm(fd({ show_hero: '0' })).showHero).toBe(false);
  });

  it('Placement_FallsBackToNone_ForAnUnknownValue', () => {
    expect(parsePostForm(fd({ home: 'pinned' })).home).toBe('none');
  });
});

describe('postFormProblems', () => {
  it('Leader_CannotSave_WithoutATitle', () => {
    expect(postFormProblems(parsePostForm(fd({ title: ' ' })))).toEqual([{ field: 'title', message: 'the post needs a title' }]);
  });

  it('Leader_CannotSaveADatedPost_WithoutADate', () => {
    expect(postFormProblems(parsePostForm(fd({ is_dated: '1' })))[0]).toEqual({ field: 'entryDate', message: 'pick the date' });
  });

  it('Leader_CannotSave_ALastDayBeforeTheFirst', () => {
    const p = postFormProblems(parsePostForm(fd({ is_dated: '1', entry_date: '2026-10-09', end_date: '2026-10-08' })));
    expect(p).toEqual([{ field: 'endDate', message: 'the last day is before the first day' }]);
  });

  it('Leader_CannotSave_ShowUntilBeforeShowFrom', () => {
    const p = postFormProblems(parsePostForm(fd({ is_dated: '1', entry_date: '2026-10-09', home: 'other', promo_start: '2026-10-09', promo_end: '2026-10-01' })));
    expect(p).toEqual([{ field: 'promoEnd', message: 'Show until is before Show from' }]);
  });

  it('AHiddenShowWindow_NeverBlocksSave', () => {
    const offHome = fd({ is_dated: '1', entry_date: '2026-10-09', home: 'none', promo_start: '2026-10-09', promo_end: '2026-10-01' });
    expect(postFormProblems(parsePostForm(offHome))).toEqual([]);
  });

  it('AStorysShowWindow_IsChecked_ItIsOnScreen', () => {
    const story = fd({ promo_start: '2026-10-09', promo_end: '2026-10-01' });
    expect(postFormProblems(parsePostForm(story)).map((p) => p.field)).toEqual(['promoEnd']);
  });

  it('DatedPost_NeedsACategory', () => {
    expect(postFormProblems(parsePostForm(fd({ is_dated: '1', entry_date: '2026-10-09', category: '' })))).toEqual([
      { field: 'category', message: 'pick a category' }
    ]);
  });

  it('AWholeStory_HasNoProblems', () => {
    expect(postFormProblems(parsePostForm(fd({ slug: 'hat-2026' })))).toEqual([]);
  });
});

describe('placement', () => {
  it('DatedHeadline_IsFeaturedAndOnTheHomePage', () => {
    expect(placementColumns('headline', true)).toEqual({ featured: true, show_on_homepage: true });
  });

  it('DatedOtherNews_IsOnTheHomePageNotFeatured', () => {
    expect(placementColumns('other', true)).toEqual({ featured: false, show_on_homepage: true });
  });

  it('Story_NeverSetsShowOnHomepage', () => {
    expect(placementColumns('headline', false)).toEqual({ featured: true, show_on_homepage: false });
    expect(placementColumns('none', false)).toEqual({ featured: false, show_on_homepage: false });
  });

  it('ReadsBack_WhatItStores', () => {
    for (const isDated of [true, false]) {
      const homes: HomePlacement[] = isDated ? ['headline', 'other', 'none'] : ['headline', 'other'];
      for (const home of homes) {
        expect(placementOf({ is_dated: isDated, home_placement: storedPlacement(home, isDated) })).toBe(home);
      }
    }
  });

  it('Leader_SavesPlacement_AsHomePlacement', () => {
    expect([storedPlacement('headline', true), storedPlacement('other', true), storedPlacement('none', true)]).toEqual(['headline', 'other_news', 'none']);
  });

  it('AStory_IsNeverStoredOffTheHomePage', () => {
    expect(storedPlacement('none', false)).toBe('other_news');
  });
});

describe('slugFollowsTitle', () => {
  it('ATitleMadeSlug_FollowsARetitle', () => {
    expect([slugFollowsTitle('hat-2026', 'HAT 2026'), slugFollowsTitle('hat-2026-2', 'HAT 2026')]).toEqual([true, true]);
  });

  it('AHandTypedSlug_IsKept', () => {
    expect(slugFollowsTitle('my-address', 'HAT 2026')).toBe(false);
  });

  it('ADateSuffixSlug_IsKept', () => {
    expect(slugFollowsTitle('troop-meeting-2027-01-10', 'Troop Meeting')).toBe(false);
  });
});
