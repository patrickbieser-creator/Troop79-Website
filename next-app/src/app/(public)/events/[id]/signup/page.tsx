import { notFound, permanentRedirect } from 'next/navigation';
import { loadPostSlug } from '@/lib/post-lookup';
import { postSignupPath, withQuery } from '@/lib/post-paths';

/**
 * The old signup address: a permanent redirect to /posts/<slug>/signup, query string kept (?household=, ?saved=1,
 * ?welcome=1, a card return's ?card=…). Bugle "Register Now" links and in-flight Stripe sessions land here. Never
 * removed (Plans/Posts.md, Phase 2).
 */
export default async function OldEventSignupPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const slug = await loadPostSlug(n);
  if (!slug) notFound();
  permanentRedirect(withQuery(postSignupPath(slug), await searchParams));
}
