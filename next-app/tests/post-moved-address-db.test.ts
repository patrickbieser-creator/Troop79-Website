import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';

vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  return { createAdminClient: () => make() };
});
const redirects: string[] = [];
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  permanentRedirect: (to: string) => {
    redirects.push(`308 ${to}`);
    throw new Error('NEXT_REDIRECT');
  },
  redirect: (to: string) => {
    redirects.push(`307 ${to}`);
    throw new Error('NEXT_REDIRECT');
  },
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  }
}));

import PostPage from '../src/app/(public)/posts/[slug]/page';
import PostSignupPage from '../src/app/(public)/posts/[slug]/signup/page';

/**
 * A post whose web address changed: the old /posts/<slug> and its /signup forward to the new ones, because the old links
 * are in inboxes and the Bugle. Test-owned rows; old_article_id is negative so it can never meet a real article id.
 */
const sb = adminClient();
const OLD = `zzvitest-former-${process.pid}`;
const OLD_DRAFT = `zzvitest-former-draft-${process.pid}`;
const ids: number[] = [];
let slug = '';

beforeAll(async () => {
  for (const [i, status, old] of [[1, 'published', OLD], [2, 'draft', OLD_DRAFT]] as const) {
    const { data, error } = await sb
      .from('calendar_entries')
      .insert({ entry_date: '2088-07-01', category: 'Day Activity / Outing', title: `ZZVITEST Moved ${status} ${process.pid}`, status })
      .select('id, slug')
      .single();
    if (error) throw new Error(error.message);
    ids.push(data.id);
    if (status === 'published') slug = data.slug;
    const r = await sb
      .from('post_redirects')
      .insert({ old_article_id: -(process.pid % 100000) * 10 - 500000 - i, old_slug: old, calendar_entry_id: data.id });
    if (r.error) throw new Error(r.error.message);
  }
});

afterAll(async () => {
  if (ids.length) await sb.from('calendar_entries').delete().in('id', ids); // cascades the redirect rows
});

async function landing(run: () => Promise<unknown>): Promise<string> {
  redirects.length = 0;
  try {
    await run();
  } catch (e) {
    if ((e as Error).message === 'NEXT_NOT_FOUND') return '404';
    if ((e as Error).message !== 'NEXT_REDIRECT') throw e;
  }
  return redirects[0] ?? 'none';
}
const at = <Q extends object>(s: string, q: Q) => ({ params: Promise.resolve({ slug: s }), searchParams: Promise.resolve(q) });

describe('a post address that changed', () => {
  it('TheOldPage_ForwardsToTheNewOne_KeepingTheQuery', async () => {
    expect(await landing(() => PostPage(at(OLD, { view: 'list' })))).toBe(`308 /posts/${slug}?view=list`);
  });

  it('TheOldSignup_ForwardsToTheNewOne_KeepingTheQuery', async () => {
    expect(await landing(() => PostSignupPage(at(OLD, { household: 'h41', card: 'return' })))).toBe(
      `308 /posts/${slug}/signup?household=h41&card=return`
    );
  });

  it('AnUnpublishedPostsOldPage_IsNotFound', async () => {
    expect(await landing(() => PostPage(at(OLD_DRAFT, {})))).toBe('404');
  });

  it('AnUnpublishedPostsOldSignup_IsNotFound', async () => {
    expect(await landing(() => PostSignupPage(at(OLD_DRAFT, {})))).toBe('404');
  });

  it('AnAddressNoPostEverHad_IsNotFound', async () => {
    expect(await landing(() => PostPage(at('zzvitest-never-was', {})))).toBe('404');
  });
});
