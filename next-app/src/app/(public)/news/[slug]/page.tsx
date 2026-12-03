import { notFound, permanentRedirect } from 'next/navigation';
import { loadNewsRedirect } from '@/lib/post-lookup';
import { postPath, withQuery } from '@/lib/post-paths';

/**
 * The old story address. Every news article became a post (Plans/Completed/Posts.md, Phase 3); post_redirects maps each old
 * slug to its post, permanently, because /news/<slug> links live in inboxes and the Bugle archive. Never removed.
 */
export default async function OldNewsStory({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const to = await loadNewsRedirect(slug);
  if (!to) notFound();
  permanentRedirect(withQuery(postPath(to), await searchParams));
}
