import { describe, it, expect } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { CAPABILITIES } from '../src/lib/capabilities';

/**
 * One editing right for posts (Plans/Posts-Admin-UX.md decision 12): news.write and calendar.write merged into
 * posts.write by 20270112100000_posts_write_capability.sql. Read-only against the local prod mirror.
 */
const admin = adminClient();

describe('posts.write capability', () => {
  it('Leader_HoldsPostsWrite_WhenTheyHeldEitherOldRight', async () => {
    const { data, error } = await admin
      .from('person_capabilities')
      .select('person_id, capability')
      .in('capability', ['news.write', 'calendar.write', 'posts.write']);
    expect(error).toBeNull();
    const rows = (data ?? []) as { person_id: number; capability: string }[];
    const holders = new Set(rows.filter((r) => r.capability === 'posts.write').map((r) => r.person_id));
    const missing = rows.filter((r) => r.capability !== 'posts.write' && !holders.has(r.person_id)).map((r) => r.person_id);
    expect(missing).toEqual([]);
  });

  it('Vocabulary_HasOnePostsRight_AndNoRetiredOnes', () => {
    const vocab: readonly string[] = CAPABILITIES;
    expect(vocab).toContain('posts.write');
    expect(vocab).not.toContain('news.write');
    expect(vocab).not.toContain('calendar.write');
  });
});
