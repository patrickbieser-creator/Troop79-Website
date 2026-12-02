import { notFound, permanentRedirect } from 'next/navigation';
import { loadPostSlug } from '@/lib/post-lookup';
import { postPath, withQuery } from '@/lib/post-paths';

/**
 * The old event address. A post lives at /posts/<slug> (Plans/Posts.md, Phase 2); /events/<id> links live on in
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
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) notFound();
  const slug = await loadPostSlug(n);
  if (!slug) notFound();
  permanentRedirect(withQuery(postPath(slug), await searchParams));
}
