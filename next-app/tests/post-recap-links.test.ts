import { describe, it, expect } from 'vitest';
import { whoWentNames, type AttendeeRow } from '../src/lib/post-recap-links';

/** Who went, on a recap (Plans/Completed/Posts.md decision 12). */
const row = (o: Partial<AttendeeRow>): AttendeeRow => ({
  display_name: 'X Y',
  first_name: 'X',
  last_name: 'Y',
  nickname: null,
  is_test: false,
  youth: false,
  ...o
});

describe('whoWentNames', () => {
  const rows = [
    row({ display_name: 'Pat Bieser', first_name: 'Pat', last_name: 'Bieser' }),
    row({ display_name: 'Alex Moore', first_name: 'Alex', last_name: 'Moore', youth: true }),
    row({ display_name: 'Charlie Walters', first_name: 'Charlie', last_name: 'Walters', youth: true, is_test: true })
  ];

  it('Visitor_SeesAdultsByFullName_AndScoutsAsFirstL', () => {
    expect(whoWentNames(rows, false)).toEqual({ adults: ['Pat Bieser'], scouts: ['Alex M.'] });
  });

  it('TroopMember_SeesScoutsFullNames', () => {
    expect(whoWentNames(rows, true).scouts).toEqual(['Alex Moore']);
  });

  it('Nobody_SeesTestPeople', () => {
    expect(whoWentNames(rows, true).scouts).not.toContain('Charlie Walters');
  });
});
