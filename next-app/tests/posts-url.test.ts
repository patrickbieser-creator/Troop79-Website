import { describe, it, expect } from 'vitest';
import { parsePostsParams } from '../src/app/admin/(workspace)/posts/posts-url';

/** The Posts list's address: meetings show unless hidden (Patrick, 2026-12-02), and the Meetings menu's shortcut. */
describe('parsePostsParams', () => {
  it('Leader_SeesMeetings_ByDefault', () => {
    expect(parsePostsParams({}).meetings).toBe(true);
  });

  it('Leader_CanHideMeetings', () => {
    expect(parsePostsParams({ hidemeetings: '1' }).meetings).toBe(false);
  });

  it('AnOldIncludeMeetingsLink_StillShowsThem', () => {
    expect(parsePostsParams({ meetings: '1' }).meetings).toBe(true);
  });

  it('TheMeetingsMenuShortcut_AsksForTheMeetingsView', () => {
    expect([parsePostsParams({ do: 'meetings' }).meetingsView, parsePostsParams({}).meetingsView]).toEqual([true, false]);
  });
});
