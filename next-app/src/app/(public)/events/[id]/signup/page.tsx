import { notFound, permanentRedirect, redirect } from 'next/navigation';
import { actorHas, resolveAdminActor } from '@/lib/admin-actor';
import { loadPostSlugForRedirect } from '@/lib/post-lookup';
import { postSignupPath, withQuery } from '@/lib/post-paths';

/**
 * The old signup address: a permanent redirect to /posts/<slug>/signup, query string kept (?household=, ?saved=1,
 * ?welcome=1, a card return's ?card=…). Bugle "Register Now" links and in-flight Stripe sessions land here. Never
 * removed (Plans/Completed/Posts.md, Phase 2).
 */
export default async function OldEventSignupPage({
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
  const to = withQuery(postSignupPath(post.slug), await searchParams);
  if (post.published) permanentRedirect(to);
  // Unpublished: its slug is built from its title, so only a posts editor may see it, and the redirect is temporary
  // (a draft's slug can still change).
  if (!actorHas(await resolveAdminActor(), 'posts.write')) notFound();
  redirect(to);
}
