import { describe, it, expect } from 'vitest';
import { homePill, homePlaceSentence } from '../src/lib/home-place';

/** The Home pill and the editor's Placement line (Posts admin UX step 7). */
describe('homePill', () => {
  it('Leader_SeesHeadline_ForTheHeadline', () => {
    expect(homePill({ list: 'headline', position: 0, state: 'showing' }, true)).toMatchObject({ text: 'Headline', tone: 'info' });
  });

  it('Leader_SeesHomePosition_InHomePill', () => {
    expect(homePill({ list: 'other_news', position: 4, state: 'showing' }, true)?.text).toBe('Other news 4');
  });

  it('Leader_SeesQueued_ForAWaitingHeadline', () => {
    expect(homePill({ list: 'headline', position: 2, state: 'queued' }, false)?.text).toBe('Queued');
  });

  it('Leader_SeesEnded_Grey_OncePastShowUntil', () => {
    expect(homePill({ list: 'other_news', position: null, state: 'ended' }, true)).toMatchObject({ text: 'Ended', tone: 'closed' });
  });

  it('AnOlderStoryPastThePage_HasNoPill', () => {
    expect(homePill({ list: 'other_news', position: 12, state: 'beyond' }, false)).toBeNull();
  });

  it('ADatedPostPastThePage_IsGrey', () => {
    expect(homePill({ list: 'other_news', position: 12, state: 'beyond' }, true)?.tone).toBe('closed');
  });

  it('AnUnplacedPost_HasNoPill', () => {
    expect(homePill(undefined, true)).toBeNull();
  });
});

describe('homePlaceSentence', () => {
  it('Leader_SeesPlacementPlace_ReadOnly', () => {
    expect(homePlaceSentence({ list: 'other_news', position: 3, state: 'showing' }, true)).toBe('Card 3 of 9 in In Other News today.');
  });

  it('AnUnplacedDatedPost_IsNotOnTheHomePage', () => {
    expect(homePlaceSentence(undefined, true)).toBe('Not on the home page.');
  });
});
