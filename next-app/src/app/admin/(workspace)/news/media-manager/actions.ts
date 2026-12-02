'use server';

import { revalidatePath } from 'next/cache';
import { requireCapability } from '@/lib/require-capability';
import { recordAudit } from '@/lib/audit';
import { createAdminClient } from '@/lib/supabase/server';
import type { Media } from '@/lib/supabase/types';
import { newsPosts, RECOGNITION_CATEGORY } from '@/lib/news-posts';
import { revalidatePostPages } from '@/lib/revalidate-posts';

function revalidateNews() {
  revalidatePath('/admin/news/articles');
  revalidatePath('/admin/posts');
  revalidatePath('/');
  revalidatePath('/events');
}

interface ListResult {
  ok: boolean;
  error?: string;
  media: Media[];
  total: number;
}

/** Paginated browse/list of the whole media library (unlike the picker's fixed 60-row `listMedia`). */
export async function listMediaManager(search: string, offset: number, limit: number): Promise<ListResult> {
  await requireCapability('posts.write');

  const supabase = createAdminClient();
  let query = supabase
    .from('media')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);
  const term = search.trim();
  if (term) {
    query = query.or(`alt_text.ilike.%${term}%,caption.ilike.%${term}%,bunny_path.ilike.%${term}%`);
  }
  const { data, error, count } = await query;
  if (error) return { ok: false, error: error.message, media: [], total: 0 };
  return { ok: true, media: (data ?? []) as Media[], total: count ?? 0 };
}

export interface MediaUsage {
  id: number;
  slug: string;
  title: string;
  type: string;
  status: string;
  roles: ('hero' | 'body')[];
}

/** Where a media item is referenced: as an article's hero image, or embedded in a body (single image or {{gallery}} token — both store the raw cdn_url). */
async function findMediaUsage(
  supabase: ReturnType<typeof createAdminClient>,
  media: Pick<Media, 'id' | 'cdn_url'>
): Promise<MediaUsage[]> {
  const [heroRes, bodyRes] = await Promise.all([
    // Stories are undated posts (Posts, Phase 3); the usage list keeps its article-shaped rows.
    newsPosts(supabase, 'id, slug, title, category, status').eq('hero_media_id', media.id),
    newsPosts(supabase, 'id, slug, title, category, status').ilike('details_md', `%${media.cdn_url}%`)
  ]);
  type UseRow = { id: number; slug: string; title: string; category: string; status: MediaUsage['status'] };
  const asUsage = (r: UseRow) => ({ id: r.id, slug: r.slug, title: r.title, status: r.status, type: (r.category === RECOGNITION_CATEGORY ? 'recognition' : 'news') as MediaUsage['type'] });

  const byId = new Map<number, MediaUsage>();
  for (const row of (heroRes.data ?? []) as unknown as UseRow[]) {
    byId.set(row.id, { ...asUsage(row), roles: ['hero'] });
  }
  for (const row of (bodyRes.data ?? []) as unknown as UseRow[]) {
    const existing = byId.get(row.id);
    if (existing) existing.roles.push('body');
    else byId.set(row.id, { ...asUsage(row), roles: ['body'] });
  }
  return Array.from(byId.values());
}

export async function getMediaUsage(id: number): Promise<{ ok: boolean; error?: string; articles: MediaUsage[] }> {
  await requireCapability('posts.write');
  const supabase = createAdminClient();
  const { data: media, error } = await supabase.from('media').select('id, cdn_url').eq('id', id).single();
  if (error || !media) return { ok: false, error: error?.message ?? 'Photo not found.', articles: [] };
  return { ok: true, articles: await findMediaUsage(supabase, media) };
}

interface UpdateResult {
  ok: boolean;
  error?: string;
  media?: Media;
}

export async function updateMediaMetadata(
  id: number,
  altText: string,
  caption: string
): Promise<UpdateResult> {
  await requireCapability('posts.write');
  const trimmedAlt = altText.trim();
  if (!trimmedAlt) return { ok: false, error: 'Alt text is required for accessibility.' };

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from('media')
    .update({ alt_text: trimmedAlt, caption: caption.trim() || null })
    .eq('id', id)
    .select('*')
    .single();
  if (error) return { ok: false, error: error.message };

  const usage = await findMediaUsage(supabase, data as Media);
  if (usage.length > 0) {
    revalidateNews();
    // Every post page (Posts, Phase 3): the stories using this photo live at /posts/<slug>.
    revalidatePostPages();
  }
  await recordAudit({
    area: 'news',
    action: 'update',
    entityType: 'media',
    entityId: id,
    summary: `Updated metadata on media #${id}`
  });
  return { ok: true, media: data as Media };
}

interface DeleteResult {
  ok: boolean;
  error?: string;
  blockedBy?: MediaUsage[];
}

/**
 * Leader-only, matching every other destructive News & Events action
 * (deleteArticle, archiveArticle, etc.). Untracks the row only — the file
 * stays in Bunny storage; a Bunny Library Sync will re-index it if needed.
 */
export async function deleteMedia(id: number): Promise<DeleteResult> {
  await requireCapability('posts.write');
  const supabase = createAdminClient();

  const { data: media, error: fetchError } = await supabase
    .from('media')
    .select('id, cdn_url')
    .eq('id', id)
    .single();
  if (fetchError || !media) return { ok: false, error: fetchError?.message ?? 'Photo not found.' };

  const usage = await findMediaUsage(supabase, media);
  if (usage.length > 0) return { ok: false, blockedBy: usage };

  const { error } = await supabase.from('media').delete().eq('id', id);
  if (error) return { ok: false, error: error.message };
  await recordAudit({
    area: 'news',
    action: 'delete',
    entityType: 'media',
    entityId: id,
    summary: `Deleted media #${id}`
  });
  return { ok: true };
}
