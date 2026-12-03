import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';

vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  return { createAdminClient: () => make() };
});
// Anonymous unless a test signs in a posts editor.
const editor = { signedIn: false };
vi.mock('@/lib/admin-actor', () => ({
  resolveAdminActor: async () => (editor.signedIn ? { id: 82 } : null),
  actorHas: (actor: unknown, cap: string) => actor != null && cap === 'posts.write'
}));

import { loadStoryForVisitor } from '../src/app/(public)/posts/[slug]/story-view';

/**
 * QA T1: what /posts/<slug> shows for a story. A visitor sees only a published, unarchived story that is not past its
 * auto-archive day; a draft, a family's pending proposal or an archived story is not found for them (the page 404s on
 * a null article). A posts editor gets any of them as a preview. Test-owned rows only.
 */
const sb = adminClient();
const tag = `zzvitest-vis-${process.pid}`;
const CAT = `ZZVITEST Visibility ${process.pid}`;
const ids: number[] = [];

async function story(name: string, extra: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await sb
    .from('calendar_entries')
    .insert({
      entry_date: '2001-02-03',
      is_dated: false,
      on_calendar: false,
      category: CAT,
      title: `ZZVITEST ${name}`,
      details_md: 'Body',
      published_at: '2001-02-03T18:00:00Z',
      slug: `${tag}-${name}`,
      status: 'published',
      ...extra
    })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  ids.push(data.id);
  return `${tag}-${name}`;
}

const slugs: Record<string, string> = {};

beforeAll(async () => {
  const { error } = await sb.from('calendar_categories').insert({ label: CAT, color: '#556677', sort_order: 9992 });
  if (error) throw new Error(`fixture category: ${error.message}`);
  slugs.published = await story('published');
  slugs.draft = await story('draft', { status: 'draft', published_at: null });
  slugs.pending = await story('pending', { status: 'pending', published_at: null });
  slugs.archived = await story('archived', { archived_at: '2001-03-01T00:00:00Z' });
  slugs.autoArchived = await story('auto-archived', { auto_archive_at: '2001-03-01' });
});

afterAll(async () => {
  if (ids.length) await sb.from('calendar_entries').delete().in('id', ids);
  await sb.from('calendar_categories').delete().eq('label', CAT);
});

async function asVisitor(slug: string) {
  editor.signedIn = false;
  return loadStoryForVisitor(slug);
}

describe('a visitor at /posts/<slug> of a story', () => {
  it('SeesAPublishedStory', async () => {
    expect((await asVisitor(slugs.published)).article?.slug).toBe(slugs.published);
  });

  it.each(['draft', 'pending', 'archived', 'autoArchived'])('GetsNotFound_ForA_%s_Story', async (kind) => {
    expect((await asVisitor(slugs[kind])).article).toBeNull();
  });
});

describe('a posts editor at /posts/<slug> of an unpublished story', () => {
  it('GetsAPreview', async () => {
    editor.signedIn = true;
    const seen = await loadStoryForVisitor(slugs.draft);
    expect({ slug: seen.article?.slug, preview: seen.preview }).toEqual({ slug: slugs.draft, preview: true });
  });
});
