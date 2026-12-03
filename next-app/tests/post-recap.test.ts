import { describe, it, expect } from 'vitest';
import { suggestCloneTitle, recapTitle, recapRefusal } from '../src/lib/post-recap';

/** Posts 4c (Plans/Completed/Posts.md decision 8): the recap fork and Clone's title suggestion (decision 18). */
describe('suggestCloneTitle', () => {
  it('Clone_SuggestsTheNextYear_WhenTheTitleHasOne', () => {
    expect(suggestCloneTitle('HAT 2027')).toBe('HAT 2028');
  });

  it('Clone_BumpsOnlyTheLastYear', () => {
    expect(suggestCloneTitle('Class of 2019 reunion 2027')).toBe('Class of 2019 reunion 2028');
  });

  it('Clone_MarksTheCopy_WhenThereIsNoYear', () => {
    expect(suggestCloneTitle('Winter Camp', { markCopy: true })).toBe('Winter Camp (copy)');
  });

  it('Clone_KeepsTheTitle_WhenThereIsNoYearAndNoMark', () => {
    expect(suggestCloneTitle('Troop Meeting')).toBe('Troop Meeting');
  });
});

describe('recapTitle', () => {
  it('Recap_AppendsRecap', () => {
    expect(recapTitle('HAT 2027')).toBe('HAT 2027 Recap');
  });

  it('Recap_DoesNotDoubleUp', () => {
    expect(recapTitle('HAT 2027 recap')).toBe('HAT 2027 recap');
  });
});

describe('recapRefusal', () => {
  const past = { isDated: true, lastDay: '2026-11-20', today: '2026-12-02', isMeeting: false, hasRecap: false, archived: false };

  it('Leader_CanWriteARecap_ForAPastDatedPost', () => {
    expect(recapRefusal(past, 'copy')).toBeNull();
  });

  it('Leader_CannotWriteARecap_BeforeTheLastDay', () => {
    expect(recapRefusal({ ...past, lastDay: '2026-12-02' }, 'copy')).toMatch(/after its last day/);
  });

  it('Leader_CannotWriteARecap_ForAStory', () => {
    expect(recapRefusal({ ...past, isDated: false }, 'copy')).toMatch(/dated/);
  });

  it('Leader_CannotWriteARecap_ForATroopMeeting', () => {
    expect(recapRefusal({ ...past, isMeeting: true }, 'copy')).toMatch(/meeting/);
  });

  it('Leader_CannotStartASecondRecap', () => {
    expect(recapRefusal({ ...past, hasRecap: true }, 'copy')).toMatch(/already has a recap/);
  });

  it('Leader_CanArchiveOnly_EvenWhenARecapExists', () => {
    expect(recapRefusal({ ...past, hasRecap: true }, 'archive')).toBeNull();
  });

  it('Leader_CannotRecapAnArchivedPost', () => {
    expect(recapRefusal({ ...past, archived: true }, 'archive')).toMatch(/archived/);
  });
});
