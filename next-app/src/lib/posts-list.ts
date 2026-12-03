import type { SupabaseClient } from '@supabase/supabase-js';
import type { PostTab } from '@/lib/post-stage';

/**
 * The Posts list's reads (Plans/Completed/Posts.md, Phase 4a): one query per tab over calendar_entries, the one posts table.
 * Drafts and Archived hold both kinds (stories and dated posts), so the reads here are raw by design —
 * tests/dated-entries-census.test.ts lists this file with its reason. Everything is URL-driven and paged.
 */
export const POSTS_PAGE_SIZE = 25;

export const POSTS_LIST_COLUMNS =
  'id, slug, title, category, is_dated, status, archived_at, entry_date, end_date, start_time, published_at, created_at, author_name, author_role, featured_order, home_placement, on_calendar, promo_start, promo_end, location, bucket_id';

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
  featured_order: number | null;
  home_placement: 'none' | 'headline' | 'other_news';
  on_calendar: boolean;
  promo_start: string | null;
  promo_end: string | null;
  location: string | null;
  bucket_id: number | null;
}

export type PostsSort = 'when' | 'title' | 'category' | 'author';

/** The list's tabs: each post tab, plus All (every post but archived, in segments; step 4). */
export type ListTab = PostTab | 'all';

/** All's segments, in order (decision 17 / the plan's tab spec): proposed → drafts → upcoming → news → past. */
export const ALL_SEGMENTS = ['proposed', 'drafts', 'upcoming', 'news', 'past'] as const;
type Segment = (typeof ALL_SEGMENTS)[number];

/**
 * Which slice of which segment a page of All covers: PostgREST can only order by columns, so All is the five tab
 * queries laid end to end, and a page reads only the one or two it overlaps (tech-lead, 2026-12-02). Inclusive ranges.
 */
export function allTabSegments(counts: Record<Segment, number>, from: number, size: number): { tab: Segment; from: number; to: number }[] {
  const out: { tab: Segment; from: number; to: number }[] = [];
  const end = from + size; // exclusive
  let start = 0;
  for (const tab of ALL_SEGMENTS) {
    const n = counts[tab];
    const lo = Math.max(from, start);
    const hi = Math.min(end, start + n);
    if (lo < hi) out.push({ tab, from: lo - start, to: hi - start - 1 });
    start += n;
  }
  return out;
}

export interface PostsListQuery {
  tab: ListTab;
  q?: string;
  category?: string;
  /** Upcoming and All: false hides meeting-category posts. They show by default (Patrick, 2026-12-02: behind an
   *  opt-in switch they looked missing). */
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

export async function meetingLabels(sb: Pick<SupabaseClient, 'from'>): Promise<string[]> {
  const { data, error } = await sb.from('calendar_categories').select('label').eq('behavior', 'meeting');
  if (error) throw new Error(`posts list: meeting categories: ${error.message}`);
  return ((data ?? []) as { label: string }[]).map((r) => r.label);
}

export async function loadPostsList(
  sb: Pick<SupabaseClient, 'from'>,
  query: PostsListQuery,
  today: string
): Promise<{ rows: PostsListRow[]; total: number; meetingsHidden: number }> {
  if (query.tab === 'all') return loadAllTab(sb, query, today);
  const hideMeetings = query.tab === 'upcoming' && query.meetings === false;
  const meetings = hideMeetings ? await meetingLabels(sb) : [];
  let q = filtered(forTab(sb, query.tab, POSTS_LIST_COLUMNS, today, { count: 'exact' }), query);
  if (meetings.length) q = q.not('category', 'in', inList(meetings));
  const sort = query.sort ?? 'when';
  const ascending = query.dir ? query.dir === 'asc' : !NEWEST_FIRST.includes(query.tab);
  const from = (Math.max(1, query.page) - 1) * POSTS_PAGE_SIZE;
  q = q.order(SORT_COLUMN[sort], { ascending, nullsFirst: false }).order('id', { ascending }).range(from, from + POSTS_PAGE_SIZE - 1);
  const { data, count, error } = await q;
  if (error) throw new Error(`posts list (${query.tab}): ${error.message}`);

  const meetingsHidden = meetings.length ? await countHiddenMeetings(sb, query, meetings, today) : 0;
  return { rows: (data ?? []) as PostsListRow[], total: count ?? 0, meetingsHidden };
}

async function countHiddenMeetings(sb: Pick<SupabaseClient, 'from'>, f: { q?: string; category?: string }, meetings: string[], today: string): Promise<number> {
  const hidden = await filtered(forTab(sb, 'upcoming', 'id', today, { count: 'exact', head: true }), f).in('category', meetings);
  if (hidden.error) throw new Error(`posts list: hidden meetings: ${hidden.error.message}`);
  return hidden.count ?? 0;
}

/** All: each segment in its own tab's default order (soonest first ahead, newest first behind); the sort headers are
 *  off on this tab. The meetings switch narrows the Upcoming segment, as it does the Upcoming tab. */
async function loadAllTab(
  sb: Pick<SupabaseClient, 'from'>,
  query: PostsListQuery,
  today: string
): Promise<{ rows: PostsListRow[]; total: number; meetingsHidden: number }> {
  const meetings = query.meetings === false ? await meetingLabels(sb) : [];
  const counts = await loadPostsTabCounts(sb, { q: query.q, category: query.category, meetings: query.meetings }, today);
  const from = (Math.max(1, query.page) - 1) * POSTS_PAGE_SIZE;
  const parts = await Promise.all(
    allTabSegments(counts, from, POSTS_PAGE_SIZE).map(async (seg) => {
      let q = filtered(forTab(sb, seg.tab, POSTS_LIST_COLUMNS, today), query);
      if (seg.tab === 'upcoming' && meetings.length) q = q.not('category', 'in', inList(meetings));
      const ascending = !NEWEST_FIRST.includes(seg.tab);
      const { data, error } = await q
        .order('entry_date', { ascending, nullsFirst: false })
        .order('id', { ascending })
        .range(seg.from, seg.to);
      if (error) throw new Error(`posts list (all: ${seg.tab}): ${error.message}`);
      return (data ?? []) as PostsListRow[];
    })
  );
  const meetingsHidden = meetings.length ? await countHiddenMeetings(sb, query, meetings, today) : 0;
  return { rows: parts.flat(), total: counts.all, meetingsHidden };
}

const TABS: readonly PostTab[] = ['drafts', 'proposed', 'news', 'upcoming', 'past', 'archived'];

/** Each tab's count under the current search and category (Upcoming honours the meetings switch, as its list does). */
export async function loadPostsTabCounts(
  sb: Pick<SupabaseClient, 'from'>,
  f: { q?: string; category?: string; meetings?: boolean },
  today: string
): Promise<Record<ListTab, number>> {
  const meetings = f.meetings === false ? await meetingLabels(sb) : [];
  const results = await Promise.all(
    TABS.map((tab) => {
      let q = filtered(forTab(sb, tab, 'id', today, { count: 'exact', head: true }), f);
      if (tab === 'upcoming' && meetings.length) q = q.not('category', 'in', inList(meetings));
      return q;
    })
  );
  const out = {} as Record<ListTab, number>;
  TABS.forEach((tab, i) => {
    const r = results[i] as { count: number | null; error: { message: string } | null };
    if (r.error) throw new Error(`posts list count (${tab}): ${r.error.message}`);
    out[tab] = r.count ?? 0;
  });
  // The five non-archived tabs' predicates are disjoint, so All is their sum (tested against a direct count).
  out.all = ALL_SEGMENTS.reduce((n, t) => n + out[t], 0);
  return out;
}

/** Proposals waiting for a leader — a "something is waiting" signal, so never narrowed by the search or tab. */
export async function countProposed(sb: Pick<SupabaseClient, 'from'>): Promise<number> {
  const { count, error } = await forTab(sb, 'proposed', 'id', '', { count: 'exact', head: true });
  if (error) throw new Error(`posts list: proposed count: ${error.message}`);
  return count ?? 0;
}
