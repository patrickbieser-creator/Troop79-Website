import { notFound, permanentRedirect, redirect } from 'next/navigation';
import { actorHas, resolveAdminActor } from '@/lib/admin-actor';
import { loadPostSlugForRedirect } from '@/lib/post-lookup';
import { postPath, withQuery } from '@/lib/post-paths';

/**
 * The old event address. A post lives at /posts/<slug> (Plans/Completed/Posts.md, Phase 2); /events/<id> links live on in
 * emails, the Bugle, phones' calendar subscriptions and Stripe's return URL, so this answers every one with a
 * permanent redirect, query string kept. Never removed.
 */
export default async function OldEventPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) notFound();
  const post = await loadPostSlugForRedirect(Number(id));
  if (!post) notFound();
  const to = withQuery(postPath(post.slug), await searchParams);
  if (post.published) permanentRedirect(to);
  // Unpublished: its slug is built from its title, so only a posts editor may see it, and the redirect is temporary
  // (a draft's slug can still change).
  if (!actorHas(await resolveAdminActor(), 'posts.write')) notFound();
  redirect(to);
}
