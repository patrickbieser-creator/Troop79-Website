import type { SupabaseClient } from '@supabase/supabase-js';
import type { PostTab } from '@/lib/post-stage';

/**
 * The Posts list's reads (Plans/Posts.md, Phase 4a): one query per tab over calendar_entries, the one posts table.
 * Drafts and Archived hold both kinds (stories and dated posts), so the reads here are raw by design —
 * tests/dated-entries-census.test.ts lists this file with its reason. Everything is URL-driven and paged.
 */
export const POSTS_PAGE_SIZE = 25;

export const POSTS_LIST_COLUMNS =
  'id, slug, title, category, is_dated, status, archived_at, entry_date, end_date, start_time, published_at, created_at, author_name, author_role, featured, featured_order, show_on_homepage, on_calendar, promo_start, promo_end, location, bucket_id';

export interface PostsListRow {
  id: number;
  slug: string;
  title: string;
  category: string;
  is_dated: boolean;
  status: 'pending' | 'draft' | 'published';
  archived_at: string | null;
  entry_date: string;
  end_date: string | null;
  start_time: string | null;
  published_at: string | null;
  created_at: string;
  author_name: string | null;
  author_role: 'leader' | 'scout' | null;
  featured: boolean;
  featured_order: number | null;
  show_on_homepage: boolean;
  on_calendar: boolean;
  promo_start: string | null;
  promo_end: string | null;
  location: string | null;
  bucket_id: number | null;
}

export type PostsSort = 'when' | 'title' | 'category' | 'author';

export interface PostsListQuery {
  tab: PostTab;
  q?: string;
  category?: string;
  /** Upcoming only: include meeting-category posts (decision 13: off by default). */
  meetings?: boolean;
  page: number;
  sort?: PostsSort;
  dir?: 'asc' | 'desc';
}

const SORT_COLUMN: Record<PostsSort, string> = { when: 'entry_date', title: 'title', category: 'category', author: 'author_name' };
/** Newest first where people look back (Past, News, Archived); soonest first where they look ahead. */
const NEWEST_FIRST: readonly PostTab[] = ['past', 'news', 'archived'];

/** An ilike across columns inside .or(), with the value quoted so commas and parentheses in a search can't break the
 *  PostgREST filter (the old lists didn't quote it). */
export function searchFilter(columns: readonly string[], q: string): string {
  const v = `%${q}%`.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return columns.map((c) => `${c}.ilike."${v}"`).join(',');
}

const inList = (labels: readonly string[]) => `(${labels.map((l) => `"${l.replace(/"/g, '\\"')}"`).join(',')})`;

/* eslint-disable @typescript-eslint/no-explicit-any -- a PostgREST builder chained through generic helpers */
function forTab(sb: Pick<SupabaseClient, 'from'>, tab: PostTab, columns: string, today: string, opts?: { count?: 'exact'; head?: boolean }): any {
  const q = sb.from('calendar_entries').select(columns as '*', opts);
  switch (tab) {
    case 'drafts':
      return q.eq('status', 'draft').is('archived_at', null);
    case 'proposed':
      return q.eq('is_dated', false).eq('status', 'pending').is('archived_at', null);
    case 'news':
      return q.eq('is_dated', false).eq('status', 'published').is('archived_at', null);
    case 'upcoming':
      return q
        .eq('is_dated', true)
        .eq('status', 'published')
        .is('archived_at', null)
        .or(`end_date.gte.${today},and(end_date.is.null,entry_date.gte.${today})`);
    case 'past':
      return q
        .eq('is_dated', true)
        .eq('status', 'published')
        .is('archived_at', null)
        .or(`end_date.lt.${today},and(end_date.is.null,entry_date.lt.${today})`);
    case 'archived':
      return q.not('archived_at', 'is', null);
  }
}

function filtered(base: any, f: { q?: string; category?: string }): any {
  let q = base;
  if (f.category) q = q.eq('category', f.category);
  if (f.q?.trim()) q = q.or(searchFilter(['title', 'description', 'location', 'slug'], f.q.trim()));
  return q;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

async function meetingLabels(sb: Pick<SupabaseClient, 'from'>): Promise<string[]> {
  const { data, error } = await sb.from('calendar_categories').select('label').eq('behavior', 'meeting');
  if (error) throw new Error(`posts list: meeting categories: ${error.message}`);
  return ((data ?? []) as { label: string }[]).map((r) => r.label);
}

export async function loadPostsList(
  sb: Pick<SupabaseClient, 'from'>,
  query: PostsListQuery,
  today: string
): Promise<{ rows: PostsListRow[]; total: number; meetingsHidden: number }> {
  const hideMeetings = query.tab === 'upcoming' && !query.meetings;
  const meetings = hideMeetings ? await meetingLabels(sb) : [];
  let q = filtered(forTab(sb, query.tab, POSTS_LIST_COLUMNS, today, { count: 'exact' }), query);
  if (meetings.length) q = q.not('category', 'in', inList(meetings));
  const sort = query.sort ?? 'when';
  const ascending = query.dir ? query.dir === 'asc' : !NEWEST_FIRST.includes(query.tab);
  const from = (Math.max(1, query.page) - 1) * POSTS_PAGE_SIZE;
  q = q.order(SORT_COLUMN[sort], { ascending, nullsFirst: false }).order('id', { ascending }).range(from, from + POSTS_PAGE_SIZE - 1);
  const { data, count, error } = await q;
  if (error) throw new Error(`posts list (${query.tab}): ${error.message}`);

  let meetingsHidden = 0;
  if (meetings.length) {
    const hidden = await filtered(forTab(sb, 'upcoming', 'id', today, { count: 'exact', head: true }), query).in('category', meetings);
    if (hidden.error) throw new Error(`posts list: hidden meetings: ${hidden.error.message}`);
    meetingsHidden = hidden.count ?? 0;
  }
  return { rows: (data ?? []) as PostsListRow[], total: count ?? 0, meetingsHidden };
}

const TABS: readonly PostTab[] = ['drafts', 'proposed', 'news', 'upcoming', 'past', 'archived'];

/** Each tab's count under the current search and category (Upcoming honours the meetings switch, as its list does). */
export async function loadPostsTabCounts(
  sb: Pick<SupabaseClient, 'from'>,
  f: { q?: string; category?: string; meetings?: boolean },
  today: string
): Promise<Record<PostTab, number>> {
  const meetings = f.meetings ? [] : await meetingLabels(sb);
  const results = await Promise.all(
    TABS.map((tab) => {
      let q = filtered(forTab(sb, tab, 'id', today, { count: 'exact', head: true }), f);
      if (tab === 'upcoming' && meetings.length) q = q.not('category', 'in', inList(meetings));
      return q;
    })
  );
  const out = {} as Record<PostTab, number>;
  TABS.forEach((tab, i) => {
    const r = results[i] as { count: number | null; error: { message: string } | null };
    if (r.error) throw new Error(`posts list count (${tab}): ${r.error.message}`);
    out[tab] = r.count ?? 0;
  });
  return out;
}

/** Proposals waiting for a leader — a "something is waiting" signal, so never narrowed by the search or tab. */
export async function countProposed(sb: Pick<SupabaseClient, 'from'>): Promise<number> {
  const { count, error } = await forTab(sb, 'proposed', 'id', '', { count: 'exact', head: true });
  if (error) throw new Error(`posts list: proposed count: ${error.message}`);
  return count ?? 0;
}
