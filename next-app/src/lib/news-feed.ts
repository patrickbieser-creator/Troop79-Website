import { createAdminClient } from '@/lib/supabase/server';
import { mustList } from '@/lib/db';
import type { Article, Media } from '@/lib/supabase/types';
import { datedEntries } from '@/lib/dated-entries';
import { centralToday } from '@/lib/dates';
import { NEWS_POST_COLUMNS, articleFromPost, archivedNews, newsPosts, publicNews, type NewsPostRow } from '@/lib/news-posts';

const PAGE_SIZE = 10;

/** A category from the ONE taxonomy (calendar_categories) as news renders it
 *  (Patrick, 2026-08-21: "One taxonomy for both"). */
export interface NewsCategory {
  label: string;
  slug: string;
  color: string;
}

export interface ArticleCard extends Article {
  heroMedia: Media | null;
  /** The article's categories — the same vocabulary calendar entries use. */
  categories: NewsCategory[];
}

/* Posts Phase 3: a story is an undated post (lib/news-posts), shown through the Article view model. One category per
   post (decision 3), embedded through calendar_entries.category → calendar_categories. */
type RawArticleRow = NewsPostRow & {
  hero_media: Media | null;
  calendar_categories: NewsCategory | null;
};

function toCard(row: RawArticleRow): ArticleCard {
  return {
    ...articleFromPost(row),
    heroMedia: row.hero_media,
    categories: row.calendar_categories ? [row.calendar_categories] : []
  };
}

const CARD_SELECT = `${NEWS_POST_COLUMNS}, hero_media:hero_media_id(*), calendar_categories(label, slug, color)`;

/* The home page's two lists (Posts Phase 5) also need each story's placement and Show window. */
const HOME_STORY_SELECT = `${CARD_SELECT}, home_placement, other_news_order, promo_start, promo_end`;
type HomeStoryRow = RawArticleRow & {
  home_placement: 'none' | 'headline' | 'other_news';
  other_news_order: number | null;
  promo_start: string | null;
  promo_end: string | null;
};

/** Published, live stories as home page cards, narrowed by `narrow` (a bounded query: callers limit or filter). */
export async function loadHomeStoryCards(
  narrow: (q: ReturnType<typeof publicNews>) => PromiseLike<{ data: unknown; error: { message: string } | null }>
) {
  const supabase = createAdminClient();
  const res = await narrow(publicNews(supabase, HOME_STORY_SELECT, centralToday()));
  if (res.error) throw new Error(`homepage: stories: ${res.error.message}`);
  return ((res.data ?? []) as HomeStoryRow[]).map((r) => ({
    ...toCard(r),
    home_placement: r.home_placement,
    other_news_order: r.other_news_order,
    promo_start: r.promo_start,
    promo_end: r.promo_end
  }));
}

/**
 * Articles for the homepage: page 1 carries EVERY featured article (the
 * curated set — order is applied by feed-logic orderFrontPage, not here) plus
 * the newest unfeatured page; pages 2+ are unfeatured articles only.
 */
export async function loadHomeArticles(page: number) {
  const supabase = createAdminClient();
  const today = centralToday();

  const [featuredRes, restCountRes] = await Promise.all([
    page === 1
      ? publicNews(supabase, CARD_SELECT, today).eq('featured', true)
      : Promise.resolve({ data: [] as RawArticleRow[] }),
    publicNews(supabase, 'id', today, { count: 'exact' }).eq('featured', false).limit(1)
  ]);
  const featured = ((featuredRes.data ?? []) as unknown as RawArticleRow[]).map(toCard);

  const from = (page - 1) * PAGE_SIZE;
  const { data: restData } = await publicNews(supabase, CARD_SELECT, today)
    .eq('featured', false)
    .order('published_at', { ascending: false })
    .range(from, from + PAGE_SIZE - 1);
  const rest = ((restData ?? []) as unknown as RawArticleRow[]).map(toCard);

  const restCount = restCountRes.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(restCount / PAGE_SIZE));
  return { articles: [...featured, ...rest], totalPages, page, total: restCount + featured.length };
}

/* loadUpcomingEvents is GONE (Event→News promotion): it read event-ARTICLES,
   so the homepage sidebar only knew about events someone had hand-written a
   duplicate article for. The sidebar now reads the real calendar
   (loadCalendarEntries().upcoming). */

/**
 * The /news index ("News & Events"): a flat, paginated article list —
 * featured articles are NOT split out (that's homepage curation; here
 * everything reads chronologically). `archive` flips to the
 * articles_archived view (manual + auto-archived, still published) — the
 * public archive surface OMG has at /news?archive=1, ported.
 */
export async function loadNewsIndex(page: number, archive: boolean) {
  const supabase = createAdminClient();
  const today = centralToday();
  const from = (page - 1) * PAGE_SIZE;
  const res = await (archive ? archivedNews : publicNews)(supabase, CARD_SELECT, today, { count: 'exact' })
    .order('published_at', { ascending: false })
    .range(from, from + PAGE_SIZE - 1);
  const { count } = res;
  return {
    rows: mustList<RawArticleRow>(res as never, `news: ${archive ? 'archive' : 'index'} page ${page}`).map(toCard),
    totalPages: Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE))
  };
}

/** One entry of the "Browse by category" cloud — only categories that have
 *  something to show, with live counts (Patrick, 2026-08-21: "dynamically
 *  updated… news, event, and resources could all be tagged"). */
export interface CategoryCloudEntry extends NewsCategory {
  articles: number;
  events: number;
  resources: number;
}

export async function loadCategoryCloud(): Promise<CategoryCloudEntry[]> {
  const supabase = createAdminClient();
  const today = new Date().toISOString().slice(0, 10);
  const [cats, arts, evs, res] = await Promise.all([
    supabase.from('calendar_categories').select('label, slug, color, sort_order, behavior').order('sort_order'),
    publicNews(supabase, 'category', today),
    datedEntries(supabase, 'category')
      .eq('status', 'published')
      .gte('entry_date', today),
    supabase.from('library_resources').select('category_label').eq('status', 'published').not('category_label', 'is', null)
  ]);
  const count = (rows: { [k: string]: unknown }[] | null, key: string) => {
    const m = new Map<string, number>();
    for (const r of rows ?? []) {
      const k = String(r[key] ?? '');
      if (k) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  };
  const a = count(arts.data as unknown as { category: string }[] | null, 'category');
  const e = count(evs.data as { category: string }[] | null, 'category');
  const r = count(res.data as { category_label: string }[] | null, 'category_label');
  // A BEHAVIOR category (the weekly meeting) is operational, not a topic — a
  // "Troop Meeting" browse page helps nobody.
  return ((cats.data ?? []) as (NewsCategory & { sort_order: number; behavior: string | null })[])
    .filter((c) => !c.behavior)
    .map((c) => ({
      label: c.label,
      slug: c.slug,
      color: c.color,
      articles: a.get(c.label) ?? 0,
      events: e.get(c.label) ?? 0,
      resources: r.get(c.label) ?? 0
    }))
    .filter((c) => c.articles + c.events + c.resources > 0);
}

export async function loadArticleBySlug(slug: string): Promise<ArticleCard | null> {
  const supabase = createAdminClient();
  const { data, error } = await publicNews(supabase, CARD_SELECT, centralToday()).eq('slug', slug).maybeSingle();
  if (error || !data) return null;
  return toCard(data as unknown as RawArticleRow);
}

/**
 * A leader's preview of an article in ANY status (draft / pending / published /
 * archived) — the editor's "Preview (unpublished)" button (D-244). Reads the
 * base table, not articles_public, so it must only ever be called behind a
 * leader-session check: the public page falls back to it after the public
 * lookup misses, never before.
 */
export async function loadArticlePreviewBySlug(slug: string): Promise<ArticleCard | null> {
  const supabase = createAdminClient();
  const { data, error } = await newsPosts(supabase, CARD_SELECT).eq('slug', slug).maybeSingle();
  if (error || !data) return null;
  return toCard(data as unknown as RawArticleRow);
}

export interface CategoryEvent {
  id: number;
  slug: string;
  title: string;
  entry_date: string;
  end_date: string | null;
  location: string | null;
  category: string;
}
export interface CategoryResource {
  id: number;
  title: string;
  blurb: string | null;
  kind: string;
  url: string | null;
}

/**
 * /category/[slug] — a search-result view of one category across the whole site
 * (Patrick, 2026-08-21): upcoming and recent events, news articles (paged),
 * and resources (when they carry a category — none do yet, by design).
 */
export async function loadCategoryPage(slug: string, page: number) {
  const supabase = createAdminClient();
  const { data: category } = await supabase
    .from('calendar_categories')
    .select('label, slug, color')
    .eq('slug', slug)
    .maybeSingle();
  if (!category) return null;
  const cat = category as NewsCategory;
  const today = new Date().toISOString().slice(0, 10);

  const [upcomingRes, pastRes, resourcesRes] = await Promise.all([
    datedEntries(supabase, 'id, slug, title, entry_date, end_date, location, category')
      .eq('status', 'published')
      .eq('category', cat.label)
      .gte('entry_date', today)
      .order('entry_date', { ascending: true })
      .limit(10),
    datedEntries(supabase, 'id, slug, title, entry_date, end_date, location, category')
      .eq('status', 'published')
      .eq('category', cat.label)
      .lt('entry_date', today)
      .order('entry_date', { ascending: false })
      .limit(5),
    supabase
      .from('library_resources')
      .select('id, title, blurb, kind, url')
      .eq('status', 'published')
      .eq('visibility', 'public')
      .eq('category_label', cat.label)
      .order('title')
  ]);

  // Stories in this category: one category per post now (decision 3), so no join table.
  const from = (page - 1) * PAGE_SIZE;
  const res = await publicNews(supabase, CARD_SELECT, centralToday(), { count: 'exact' })
    .eq('category', cat.label)
    .order('published_at', { ascending: false })
    .range(from, from + PAGE_SIZE - 1);
  const rows = mustList<RawArticleRow>(res as never, `news: category page ${page}`).map(toCard);
  const totalPages = Math.max(1, Math.ceil((res.count ?? 0) / PAGE_SIZE));
  return {
    category: cat,
    rows,
    totalPages,
    upcoming: (upcomingRes.data ?? []) as CategoryEvent[],
    past: (pastRes.data ?? []) as CategoryEvent[],
    resources: (resourcesRes.data ?? []) as CategoryResource[]
  };
}
export function articleTypeLabel(type: Article['type']): string {
  if (type === 'news') return 'News';
  // Legacy 'event' rows may exist until the drop_legacy migration converts
  // them; label them as news rather than crashing or lying.
  if ((type as string) === 'event') return 'News';
  return 'Recognition';
}

const TIME_ZONE = 'America/Chicago';

export function formatEventDateParts(iso: string): { month: string; day: string } {
  const d = new Date(iso);
  const month = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: TIME_ZONE }).format(d).toUpperCase();
  const day = new Intl.DateTimeFormat('en-US', { day: 'numeric', timeZone: TIME_ZONE }).format(d);
  return { month, day };
}

export function formatDateLong(iso: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: TIME_ZONE
  }).format(new Date(iso));
}

export function formatEventDateTime(iso: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: TIME_ZONE
  }).format(new Date(iso));
}
