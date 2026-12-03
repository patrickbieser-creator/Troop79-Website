import { notFound, permanentRedirect } from 'next/navigation';
import { requireCapability } from '@/lib/require-capability';
import { createAdminClient } from '@/lib/supabase/server';
import { loadPostIdForOldArticle } from '@/lib/post-lookup';
import { adminPostHref } from '@/lib/post-paths';

/**
 * The news editor retired into the one post editor (Plans/Completed/Posts-Admin-UX.md step 5, Posts Phase 4e). Bookmarks land
 * on the post's editor; an old article id (from before Phase 3) goes to the post it became; /new opens a new post.
 */
export default async function OldArticleEditor({ params }: { params: Promise<{ id: string }> }) {
  await requireCapability('posts.write');
  const { id } = await params;
  if (id === 'new') permanentRedirect('/admin/posts/new');
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) notFound();
  // Same order the news editor used: a story with this id, then an old article id's post, then any post (a story
  // that has since taken a date keeps its id).
  const sb = createAdminClient();
  const { data: story } = await sb.from('calendar_entries').select('id').eq('id', n).eq('is_dated', false).maybeSingle();
  if (story) permanentRedirect(adminPostHref(n));
  const moved = await loadPostIdForOldArticle(n);
  if (moved) permanentRedirect(adminPostHref(moved));
  const { data: any } = await sb.from('calendar_entries').select('id').eq('id', n).maybeSingle();
  if (any) permanentRedirect(adminPostHref(n));
  notFound();
}
