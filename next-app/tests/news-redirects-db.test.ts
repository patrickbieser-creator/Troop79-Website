import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';

vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  return { createAdminClient: () => make() };
});
const redirects: string[] = [];
vi.mock('next/navigation', () => ({
  permanentRedirect: (to: string) => {
    redirects.push(to);
    throw new Error('NEXT_REDIRECT');
  },
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  }
}));

import OldNewsStory from '../src/app/(public)/news/[slug]/page';
import OldNewsIndex from '../src/app/(public)/news/page';

/**
 * Posts Phase 3: /news/<slug> answers with a permanent redirect to the post the article became (post_redirects), and
 * /news to /posts. Test-owned rows: a post and a redirect row whose old slug is test-only (old_article_id negative so it
 * can never meet a real article id).
 */
const sb = adminClient();
const OLD_ID = -(process.pid % 100000) - 1;
const OLD_SLUG = `zzvitest-old-story-${process.pid}`;
let postSlug = '';
let postId = 0;

beforeAll(async () => {
  const { data, error } = await sb
    .from('calendar_entries')
    .insert({ entry_date: '2001-02-03', is_dated: false, on_calendar: false, category: 'Scout News', title: `ZZVITEST Renamed ${process.pid}` })
    .select('id, slug')
    .single();
  if (error) throw new Error(error.message);
  postId = data.id;
  postSlug = data.slug;
  const { error: rErr } = await sb.from('post_redirects').insert({ old_article_id: OLD_ID, old_slug: OLD_SLUG, calendar_entry_id: postId });
  if (rErr) throw new Error(rErr.message);
});

afterAll(async () => {
  if (postId) await sb.from('calendar_entries').delete().eq('id', postId); // cascades the redirect row
});

async function landing(run: () => Promise<unknown>): Promise<string> {
  redirects.length = 0;
  try {
    await run();
  } catch (e) {
    if ((e as Error).message === 'NEXT_NOT_FOUND') return '404';
  }
  return redirects[0] ?? 'none';
}

describe('old /news addresses redirect permanently', () => {
  it('AnOldStorySlug_GoesToThePostItBecame', async () => {
    const to = await landing(() => OldNewsStory({ params: Promise.resolve({ slug: OLD_SLUG }), searchParams: Promise.resolve({ utm_source: 'bugle' }) }));
    expect(to).toBe(`/posts/${postSlug}?utm_source=bugle`);
  });

  it('ASlugAPostNowHolds_GoesToThatPost', async () => {
    const to = await landing(() => OldNewsStory({ params: Promise.resolve({ slug: postSlug }), searchParams: Promise.resolve({}) }));
    expect(to).toBe(`/posts/${postSlug}`);
  });

  it('AnUnknownStory_IsNotFound', async () => {
    const to = await landing(() => OldNewsStory({ params: Promise.resolve({ slug: 'zzvitest-never-was' }), searchParams: Promise.resolve({}) }));
    expect(to).toBe('404');
  });

  it('TheOldNewsIndex_GoesToPosts_KeepingThePage', async () => {
    const to = await landing(() => OldNewsIndex({ searchParams: Promise.resolve({ archive: '1', page: '2' }) }));
    expect(to).toBe('/posts?archive=1&page=2');
  });
});
