import type { SupabaseClient } from '@supabase/supabase-js';
import type { Article } from '@/lib/supabase/types';

/**
 * News stories are posts (Plans/Posts.md, Phase 3): undated calendar_entries rows. The screens that grew up around
 * `articles` (the news editor, the home page feed, /posts, the category page) keep their Article view model; this
 * module is the one place that maps a post row to it and back, until Phase 4 replaces those screens.
 *
 *   articles.body    ↔ calendar_entries.details_md
 *   articles.excerpt ↔ calendar_entries.description
 *   articles.type    ← the category: 'Ceremony / Recognition' is a recognition story (decision 15), anything else news
 */
export const RECOGNITION_CATEGORY = 'Ceremony / Recognition';
/** Where a story with no category goes (decision 6: "Category defaults to News"). */
export const DEFAULT_NEWS_CATEGORY = 'Scout News';

export const NEWS_POST_COLUMNS =
  'id, slug, title, category, description, details_md, hero_media_id, show_hero, status, author_name, author_role, published_at, featured, featured_order, archived_at, archived_by, auto_archive_at, created_at, updated_at';

export interface NewsPostRow {
  id: number;
  slug: string;
  title: string;
  category: string;
  description: string | null;
  details_md: string | null;
  hero_media_id: number | null;
  show_hero: boolean;
  status: Article['status'];
  author_name: string | null;
  author_role: Article['author_role'] | null;
  published_at: string | null;
  featured: boolean;
  featured_order: number | null;
  archived_at: string | null;
  archived_by: string | null;
  auto_archive_at: string | null;
  created_at: string;
  updated_at: string;
}

export function articleFromPost(r: NewsPostRow): Article {
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    type: r.category === RECOGNITION_CATEGORY ? 'recognition' : 'news',
    excerpt: r.description,
    hero_media_id: r.hero_media_id,
    show_hero: r.show_hero,
    body: r.details_md ?? '',
    status: r.status,
    author_name: r.author_name ?? '',
    author_role: r.author_role ?? 'leader',
    published_at: r.published_at,
    featured: r.featured,
    featured_order: r.featured_order,
    archived_at: r.archived_at,
    archived_by: r.archived_by,
    auto_archive_at: r.auto_archive_at,
    created_at: r.created_at,
    updated_at: r.updated_at
  };
}

/** One category per post (decision 3): the first one chosen, or the default. */
export function newsCategory(labels: readonly string[]): string {
  return labels.find((l) => l.trim()) ?? DEFAULT_NEWS_CATEGORY;
}

/** Undated posts — the news stories. List reads of news start here (tests/dated-entries-census.test.ts). */
export function newsPosts(
  sb: Pick<SupabaseClient, 'from'>,
  columns: string,
  options?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }
) {
  // Typed as select('*') for the same reason as datedEntries: a generic column string runs tsc out of memory.
  return sb.from('calendar_entries').select(columns as '*', options).eq('is_dated', false);
}

/** What the public sees: published, not archived, not past its auto-archive day (the old articles_public view). */
export function publicNews(sb: Pick<SupabaseClient, 'from'>, columns: string, today: string, options?: { count?: 'exact' }) {
  return newsPosts(sb, columns, options)
    .eq('status', 'published')
    .is('archived_at', null)
    .or(`auto_archive_at.is.null,auto_archive_at.gt.${today}`);
}

/** The public archive: published, and archived by hand or past its auto-archive day (the old articles_archived view). */
export function archivedNews(sb: Pick<SupabaseClient, 'from'>, columns: string, today: string, options?: { count?: 'exact' }) {
  return newsPosts(sb, columns, options)
    .eq('status', 'published')
    .or(`archived_at.not.is.null,auto_archive_at.lte.${today}`);
}
