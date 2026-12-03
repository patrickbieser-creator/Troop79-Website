import { redirect } from 'next/navigation';
import { postsListUrlFromNews } from '@/lib/posts-list-url';

/**
 * Admin › News's list moved into the one Posts list (Plans/Completed/Posts.md, Phase 4a): ?status=pending → Proposed,
 * ?status=draft → Drafts, ?archived=1 → Archived, else News; the search and category come along. The story editor
 * (/admin/news/articles/[id] and /new) now redirect to the one post editor (Phase 4e).
 */
export default async function NewsListRedirect({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(postsListUrlFromNews(await searchParams));
}
