import { redirect } from 'next/navigation';
import { postsListUrlFromNews } from '@/lib/posts-list-url';

/**
 * Admin › News's list moved into the one Posts list (Plans/Posts.md, Phase 4a): ?status=pending → Proposed,
 * ?status=draft → Drafts, ?archived=1 → Archived, else News; the search and category come along. The story editor
 * (/admin/news/articles/[id] and /new) is unchanged until Phase 4b merges the editors.
 */
export default async function NewsListRedirect({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(postsListUrlFromNews(await searchParams));
}
