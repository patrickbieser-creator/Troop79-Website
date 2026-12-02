import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';

vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  return { createAdminClient: () => make() };
});

import { loadArticleBySlug, loadArticlePreviewBySlug, loadHomeArticles, loadNewsIndex, loadCategoryPage } from '../src/lib/news-feed';

/**
 * Posts Phase 3: the news readers read undated posts. Each test owns its rows (ZZVITEST), published far in the past so
 * they don't push real stories off the first page, and found by slug or by a test-only category.
 */
const sb = adminClient();
const tag = `zzvitest-news-${process.pid}`;
const CAT = `ZZVITEST News ${process.pid}`;
const ids: number[] = [];
let catSlug = '';

async function post(slug: string, extra: Record<string, unknown> = {}) {
  const { data, error } = await sb
    .from('calendar_entries')
    .insert({
      entry_date: '2001-02-03',
      is_dated: false,
      on_calendar: false,
      category: CAT,
      title: `ZZVITEST ${slug}`,
      details_md: 'Story body',
      description: 'Story summary',
      author_name: 'ZZ Writer',
      author_role: 'leader',
      published_at: '2001-02-03T18:00:00Z',
      slug: `${tag}-${slug}`,
      ...extra
    })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  ids.push(data.id);
  return `${tag}-${slug}`;
}

beforeAll(async () => {
  // The category slug is generated from its label.
  const { data, error } = await sb.from('calendar_categories').insert({ label: CAT, color: '#556677', sort_order: 9991 }).select('slug').single();
  if (error) throw new Error(`fixture category: ${error.message}`);
  catSlug = data.slug as string;
});

afterAll(async () => {
  if (ids.length) await sb.from('calendar_entries').delete().in('id', ids);
  await sb.from('calendar_categories').delete().eq('label', CAT);
});

describe('news readers read undated posts', () => {
  it('APublishedStory_OpensBySlug_WithItsBodyAndCategory', async () => {
    const slug = await post('open');
    const card = await loadArticleBySlug(slug);
    expect([card?.body, card?.excerpt, card?.categories.map((c) => c.label)]).toEqual(['Story body', 'Story summary', [CAT]]);
  });

  it('ADraft_IsNotPublic_ButALeaderCanPreviewIt', async () => {
    const slug = await post('draft', { status: 'draft', published_at: null });
    expect([await loadArticleBySlug(slug), (await loadArticlePreviewBySlug(slug))?.status]).toEqual([null, 'draft']);
  });

  it('ADatedEvent_IsNeverReadAsAStory', async () => {
    const { data } = await sb
      .from('calendar_entries')
      .insert({ entry_date: '2001-02-03', category: CAT, title: 'ZZVITEST dated', slug: `${tag}-dated` })
      .select('id')
      .single();
    ids.push(data!.id);
    expect(await loadArticlePreviewBySlug(`${tag}-dated`)).toBeNull();
  });

  it('AnArchivedStory_IsInTheArchive_NotTheIndex', async () => {
    const slug = await post('archived', { archived_at: '2001-03-01T12:00:00Z', archived_by: 'ZZ' });
    const archive = await loadNewsIndex(1, true);
    const index = await loadCategoryPage(catSlug, 1);
    expect([archive.rows.length > 0, index?.rows.some((r) => r.slug === slug)]).toEqual([true, false]);
  });

  it('TheCategoryPage_ListsTheStoriesInThatCategory', async () => {
    const slug = await post('in-cat');
    const page = await loadCategoryPage(catSlug, 1);
    expect(page?.rows.map((r) => r.slug)).toContain(slug);
  });

  it('AFeaturedStory_IsOnTheHomePagesFirstPage', async () => {
    const slug = await post('featured', { featured: true, featured_order: 999 });
    const home = await loadHomeArticles(1);
    expect(home.articles.map((a) => a.slug)).toContain(slug);
  });
});
