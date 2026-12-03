import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';

vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  return { createAdminClient: () => make() };
});
const redirects: string[] = [];
vi.mock('next/navigation', () => ({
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

// The visitor is anonymous unless a test signs in a posts editor.
const editor = { signedIn: false };
vi.mock('@/lib/admin-actor', () => ({
  resolveAdminActor: async () => (editor.signedIn ? { id: 82 } : null),
  actorHas: (actor: unknown, cap: string) => actor != null && cap === 'posts.write'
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
let draftId = 0;
let draftSlug = '';

beforeAll(async () => {
  const { data, error } = await sb
    .from('calendar_entries')
    .insert({ entry_date: '2088-06-01', category: 'Day Activity / Outing', title: `ZZVITEST Post Routes ${process.pid}`, status: 'published' })
    .select('id, slug')
    .single();
  if (error) throw new Error(error.message);
  id = data.id;
  slug = data.slug;
  const draft = await sb
    .from('calendar_entries')
    .insert({ entry_date: '2088-06-02', category: 'Day Activity / Outing', title: `ZZVITEST Secret Draft ${process.pid}`, status: 'draft' })
    .select('id, slug')
    .single();
  if (draft.error) throw new Error(draft.error.message);
  draftId = draft.data.id;
  draftSlug = draft.data.slug;
});

afterAll(async () => {
  await sb.from('calendar_entries').delete().in('id', [id, draftId].filter(Boolean));
});

async function landing(run: () => Promise<unknown>, asEditor = false): Promise<string> {
  redirects.length = 0;
  editor.signedIn = asEditor;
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
    expect(to).toBe(`308 /posts/${slug}?from=bugle`);
  });

  it('TheSignupPage_RedirectsToThePostsSignup_KeepingTheQuery', async () => {
    const to = await landing(() =>
      OldEventSignupPage({
        params: Promise.resolve({ id: String(id) }),
        searchParams: Promise.resolve({ household: 'h41', saved: '1' })
      })
    );
    expect(to).toBe(`308 /posts/${slug}/signup?household=h41&saved=1`);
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

  it('AnIdWithExtraCharacters_IsNotFound', async () => {
    const to = await landing(() => OldEventPage({ params: Promise.resolve({ id: `${id}e0` }), searchParams: Promise.resolve({}) }));
    expect(to).toBe('404');
  });
});

/** QA W1: an unpublished post's slug is built from its title, so a redirect to it would leak the title. */
describe('old /events/<id> addresses of an unpublished post', () => {
  it('AVisitor_GetsNotFound_ForADraft', async () => {
    const to = await landing(() => OldEventPage({ params: Promise.resolve({ id: String(draftId) }), searchParams: Promise.resolve({}) }));
    expect(to).toBe('404');
  });

  it('AVisitor_GetsNotFound_ForADraftsSignup', async () => {
    const to = await landing(() =>
      OldEventSignupPage({ params: Promise.resolve({ id: String(draftId) }), searchParams: Promise.resolve({}) })
    );
    expect(to).toBe('404');
  });

  it('APostsEditor_IsSentOn_WithATemporaryRedirect', async () => {
    const to = await landing(
      () => OldEventPage({ params: Promise.resolve({ id: String(draftId) }), searchParams: Promise.resolve({}) }),
      true
    );
    expect(to).toBe(`307 /posts/${draftSlug}`);
  });
});
