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

import { loadPostIdBySlug, loadPostSlug } from '../src/lib/post-lookup';
import OldEventPage from '../src/app/(public)/events/[id]/page';
import OldEventSignupPage from '../src/app/(public)/events/[id]/signup/page';

/**
 * Posts Phase 2: a post lives at /posts/<slug>. Every old /events/<id> link — in emails, the Bugle, phones' calendar
 * subscriptions, Stripe's return URL — answers with a permanent redirect, keeping the /signup part and the query
 * string (?household=, ?saved=1, ?welcome=1). Test-owned rows only.
 */
const sb = adminClient();
let id = 0;
let slug = '';

beforeAll(async () => {
  const { data, error } = await sb
    .from('calendar_entries')
    .insert({ entry_date: '2088-06-01', category: 'Day Activity / Outing', title: `ZZVITEST Post Routes ${process.pid}` })
    .select('id, slug')
    .single();
  if (error) throw new Error(error.message);
  id = data.id;
  slug = data.slug;
});

afterAll(async () => {
  if (id) await sb.from('calendar_entries').delete().eq('id', id);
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

describe('post lookups', () => {
  it('ASlug_FindsItsPost', async () => {
    expect(await loadPostIdBySlug(slug)).toBe(id);
  });

  it('AnUnknownSlug_FindsNothing', async () => {
    expect(await loadPostIdBySlug('zzvitest-no-such-post')).toBeNull();
  });

  it('AnId_FindsItsSlug', async () => {
    expect(await loadPostSlug(id)).toBe(slug);
  });
});

describe('old /events/<id> addresses redirect permanently', () => {
  it('TheEventPage_RedirectsToThePost_KeepingTheQuery', async () => {
    const to = await landing(() =>
      OldEventPage({ params: Promise.resolve({ id: String(id) }), searchParams: Promise.resolve({ from: 'bugle' }) })
    );
    expect(to).toBe(`/posts/${slug}?from=bugle`);
  });

  it('TheSignupPage_RedirectsToThePostsSignup_KeepingTheQuery', async () => {
    const to = await landing(() =>
      OldEventSignupPage({
        params: Promise.resolve({ id: String(id) }),
        searchParams: Promise.resolve({ household: 'h41', saved: '1' })
      })
    );
    expect(to).toBe(`/posts/${slug}/signup?household=h41&saved=1`);
  });

  it('AnUnknownId_IsNotFound', async () => {
    const to = await landing(() =>
      OldEventPage({ params: Promise.resolve({ id: '999999999' }), searchParams: Promise.resolve({}) })
    );
    expect(to).toBe('404');
  });

  it('ANonNumericId_IsNotFound', async () => {
    const to = await landing(() =>
      OldEventPage({ params: Promise.resolve({ id: 'winter-camp' }), searchParams: Promise.resolve({}) })
    );
    expect(to).toBe('404');
  });
});
