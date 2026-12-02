import 'server-only';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * Slug ↔ id for a post (Plans/Posts.md, Phase 2). Neither filters on status: the post page applies its own published
 * rule (a draft 404s there), and an old /events/<id> link should land on the same answer the post page gives.
 */
export async function loadPostIdBySlug(slug: string): Promise<number | null> {
  const { data, error } = await createAdminClient().from('calendar_entries').select('id').eq('slug', slug).maybeSingle();
  if (error) throw new Error(`post lookup by slug: ${error.message}`);
  return (data?.id as number | undefined) ?? null;
}

export async function loadPostSlug(id: number): Promise<string | null> {
  const { data, error } = await createAdminClient().from('calendar_entries').select('slug').eq('id', id).maybeSingle();
  if (error) throw new Error(`post lookup by id: ${error.message}`);
  return (data?.slug as string | undefined) ?? null;
}

/** Slugs for several posts at once (links on lists that only carry ids). Missing ids are simply absent. */
export async function loadPostSlugs(ids: readonly number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!ids.length) return out;
  const { data, error } = await createAdminClient().from('calendar_entries').select('id, slug').in('id', [...new Set(ids)]);
  if (error) throw new Error(`post slugs: ${error.message}`);
  for (const r of (data ?? []) as { id: number; slug: string }[]) out.set(r.id, r.slug);
  return out;
}

/** A post by slug, with whether it has a date: the post page renders a dated post as an event and an undated one as a
 *  story (Phase 3). Any status — each template applies its own visibility rule. */
export async function loadPostBySlug(
  slug: string
): Promise<{ id: number; isDated: boolean; recapOf: number | null; archived: boolean } | null> {
  const { data, error } = await createAdminClient()
    .from('calendar_entries')
    .select('id, is_dated, recap_of, archived_at')
    .eq('slug', slug)
    .maybeSingle();
  if (error) throw new Error(`post lookup by slug: ${error.message}`);
  return data
    ? {
        id: data.id as number,
        isDated: data.is_dated as boolean,
        recapOf: (data.recap_of as number | null) ?? null,
        archived: data.archived_at != null
      }
    : null;
}

/** Where an old /news/<slug> address goes: the post it became (post_redirects, permanent), or a post that now holds
 *  that slug. Null when neither exists. */
export async function loadNewsRedirect(oldSlug: string): Promise<string | null> {
  const sb = createAdminClient();
  const { data, error } = await sb.from('post_redirects').select('calendar_entries(slug)').eq('old_slug', oldSlug).maybeSingle();
  if (error) throw new Error(`news redirect: ${error.message}`);
  const mapped = (data as { calendar_entries: { slug: string } | null } | null)?.calendar_entries?.slug;
  if (mapped) return mapped;
  return (await loadPostIdBySlug(oldSlug)) ? oldSlug : null;
}

/** The post an old /admin/news/articles/<article id> address now edits (post_redirects). */
export async function loadPostIdForOldArticle(articleId: number): Promise<number | null> {
  const { data, error } = await createAdminClient().from('post_redirects').select('calendar_entry_id').eq('old_article_id', articleId).maybeSingle();
  if (error) throw new Error(`old article lookup: ${error.message}`);
  return (data?.calendar_entry_id as number | undefined) ?? null;
}
