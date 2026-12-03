import { describe, it, expect } from 'vitest';
import { CAPABILITIES } from '../src/lib/capabilities';

/**
 * One editing right for posts (Plans/Completed/Posts-Admin-UX.md decision 12): news.write and calendar.write merged into
 * posts.write by 20270112100000_posts_write_capability.sql. The old rows were removed in the Posts cleanup
 * (20270116100000), whose own test (posts-cleanup-db) checks that no one holds them.
 */
describe('posts.write capability', () => {
  it('Vocabulary_HasOnePostsRight_AndNoRetiredOnes', () => {
    const vocab: readonly string[] = CAPABILITIES;
    expect(vocab).toContain('posts.write');
    expect(vocab).not.toContain('news.write');
    expect(vocab).not.toContain('calendar.write');
  });
});
