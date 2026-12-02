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
