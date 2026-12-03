/**
 * The Posts list's address (Plans/Completed/Posts.md, Phase 4a): every bit of list state lives in the query string, so a view
 * is linkable and survives back-nav. Pure and plain (no 'use client'), so the server page and the client list build
 * the same links.
 */
import type { ListTab, PostsSort } from '@/lib/posts-list';

export const POSTS_PATH = '/admin/posts';

/** All first: every post but archived, in segments (step 4). Upcoming stays the default tab (build decision B12). */
export const POST_TABS: readonly { key: ListTab; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'drafts', label: 'Drafts' },
  { key: 'proposed', label: 'Proposed' },
  { key: 'news', label: 'News' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
  { key: 'archived', label: 'Archived' }
];

export const DEFAULT_POST_TAB: ListTab = 'upcoming';

const SORTS: readonly PostsSort[] = ['when', 'title', 'category', 'author'];
/** Tabs read newest first by default (lib/posts-list's NEWEST_FIRST). */
const NEWEST_FIRST: readonly ListTab[] = ['past', 'news', 'archived'];

export type PostsSearchParams = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined): string => ((Array.isArray(v) ? v[0] : v) ?? '').trim();

export interface PostsListState {
  tab: ListTab;
  q: string;
  category: string;
  /** Meeting posts show (the default) unless ?hidemeetings=1. */
  meetings: boolean;
  sort: PostsSort;
  /** The direction the list is actually in: the URL's, else the tab's default. */
  dir: 'asc' | 'desc';
  /** True when ?dir= was given (the loader then honours it over the tab default). */
  dirSet: boolean;
  page: number;
  newOpen: boolean;
  /** ?do=meetings: the Meetings menu's "Meetings" shortcut, which the page turns into the meeting-category filter. */
  meetingsView: boolean;
}

export function parsePostsParams(sp: PostsSearchParams): PostsListState {
  const rawTab = one(sp.tab);
  const tab = (POST_TABS.find((t) => t.key === rawTab)?.key ?? DEFAULT_POST_TAB) as ListTab;
  const rawSort = one(sp.sort) as PostsSort;
  const sort = SORTS.includes(rawSort) ? rawSort : 'when';
  const rawDir = one(sp.dir);
  const dirSet = rawDir === 'asc' || rawDir === 'desc';
  const dir = dirSet ? (rawDir as 'asc' | 'desc') : NEWEST_FIRST.includes(tab) && sort === 'when' ? 'desc' : 'asc';
  return {
    tab,
    q: one(sp.q),
    category: one(sp.category),
    // Shown unless hidden; an old ?meetings=1 ("Include meetings") link simply shows them, as everything now does.
    meetings: one(sp.hidemeetings) !== '1',
    sort,
    dir,
    dirSet,
    page: Math.max(1, parseInt(one(sp.page) || '1', 10) || 1),
    // ?new=1 (old Calendar bookmarks) or ?do='new-event' (the registry's "Add a calendar entry" shortcut).
    newOpen: one(sp.new) === '1' || one(sp.do) === 'new-event',
    meetingsView: one(sp.do) === 'meetings'
  };
}

/** The current query with `over` merged in; null or '' drops a key. */
export function postsHref(sp: PostsSearchParams, over: Record<string, string | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const s = one(v);
    if (s) q.set(k, s);
  }
  for (const [k, v] of Object.entries(over)) {
    if (v === null || v === '') q.delete(k);
    else q.set(k, v);
  }
  const s = q.toString();
  return s ? `${POSTS_PATH}?${s}` : POSTS_PATH;
}

/** A tab link: search and category carry over; the page and any column sort reset (each tab has its own order). */
export function tabHref(sp: PostsSearchParams, tab: ListTab): string {
  return postsHref(sp, { tab: tab === DEFAULT_POST_TAB ? null : tab, page: null, sort: null, dir: null, new: null });
}
