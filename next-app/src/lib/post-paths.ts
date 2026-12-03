/**
 * Where a post lives (Plans/Completed/Posts.md decision 1): /posts/<slug>. Every link to a post is built here, never by hand
 * (tests/post-links-census.test.ts). The old /events/<id> address redirects permanently (app/(public)/events/[id]).
 * Plain module: safe in client components.
 */
export function postPath(slug: string): string {
  return `/posts/${slug}`;
}

export function postSignupPath(slug: string): string {
  return `${postPath(slug)}/signup`;
}

/** A path plus a page's searchParams, every value kept (repeats, and empty ones like ?household=). */
export function withQuery(path: string, params: Record<string, string | string[] | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    for (const one of Array.isArray(v) ? v : [v]) q.append(k, one);
  }
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/** Route patterns for revalidatePath(pattern, 'page'): every post page and every signup page at once. A server action
 *  knows the entry id, not the slug, and flushing the pattern needs no lookup. */
export const POST_PAGE_ROUTES = ['/posts/[slug]', '/posts/[slug]/signup'] as const;

/** The one post editor (Posts Phase 4e): every post, dated or not, opens here. One helper, so the planned move to
 *  /admin/posts/<id> is a one-line change. */
export function adminPostHref(id: number, tab?: string): string {
  return tab ? `/admin/calendar/${id}?tab=${tab}` : `/admin/calendar/${id}`;
}
