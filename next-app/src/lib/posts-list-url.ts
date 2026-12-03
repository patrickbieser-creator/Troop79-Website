/**
 * The old Admin › Calendar and Admin › News list addresses, mapped onto the Posts list (Plans/Completed/Posts.md, Phase 4a).
 * Bookmarks, pinned shortcuts and links in old emails keep their meaning: which tab, the search and the category.
 * Pure, so the redirect stubs stay one line and the mapping is tested on its own.
 */
type Params = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v) || undefined;

function build(tab: string, sp: Params, keep: readonly string[]): string {
  const q = new URLSearchParams({ tab });
  for (const k of keep) {
    const v = one(sp[k]);
    if (v) q.set(k, v);
  }
  return `/admin/posts?${q.toString()}`;
}

/** /admin/calendar: Upcoming unless ?tab=past. ?past=all (the rolling-year switch) is retired: the list pages now. */
export function postsListUrlFromCalendar(sp: Params): string {
  return build(one(sp.tab) === 'past' ? 'past' : 'upcoming', sp, ['q', 'category', 'new']);
}

/** /admin/news/articles: the Archived tab, or the status filter as a tab, else News. */
export function postsListUrlFromNews(sp: Params): string {
  const status = one(sp.status);
  const tab = one(sp.archived) === '1' ? 'archived' : status === 'pending' ? 'proposed' : status === 'draft' ? 'drafts' : 'news';
  return build(tab, sp, ['q', 'category']);
}
