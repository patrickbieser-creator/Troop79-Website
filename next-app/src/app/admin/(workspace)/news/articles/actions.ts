'use server';

import { revalidatePath } from 'next/cache';
import { requireCapability } from '@/lib/require-capability';
import { recordAudit } from '@/lib/audit';
import { createAdminClient } from '@/lib/supabase/server';
import { slugify } from '@/lib/slugify';
import type { Article } from '@/lib/supabase/types';
import { centralToday } from '@/lib/dates';
import { NEWS_POST_COLUMNS, articleFromPost, type NewsPostRow } from '@/lib/news-posts';
import { revalidatePostPages } from '@/lib/revalidate-posts';
import { suggestCloneTitle } from '@/lib/post-recap';

/*
 * Posts Phase 3 (Plans/Posts.md): a news story is an undated post. What is left here after the one post editor
 * (Phase 4e, posts/save-post.ts) took the saves: Clone a story, the list's home switch for a story, archive, and the
 * front page order. Every write is scoped to is_dated = false.
 */

function revalidateNews() {
  revalidatePath('/admin/news/articles');
  revalidatePath('/admin/posts');
  revalidatePath('/');
  revalidatePath('/posts');
  revalidatePath('/events');
  revalidatePostPages();
}

/** Free across every post, every old article slug and the words /posts/ reserves — the database's own rule
 *  (posts_slug_taken), so the editor and the insert trigger never disagree. */
async function uniqueSlug(supabase: ReturnType<typeof createAdminClient>, title: string, excludeId?: number) {
  const base = slugify(title) || 'story';
  let candidate = base;
  let n = 1;
  for (;;) {
    const { data, error } = await supabase.rpc('posts_slug_taken', { p_slug: candidate, p_self: excludeId ?? null });
    if (error) throw new Error(`slug check: ${error.message}`);
    if (!data) return candidate;
    n += 1;
    candidate = `${base}-${n}`;
  }
}

interface ActionResult {
  ok: boolean;
  error?: string;
  id?: number;
}

/**
 * Copies a post. Its title is the clone suggestion (next year when it has one, else "(copy)"; Posts decision 18).
 *
 * The Calendar's Clone is the primary way entries get created there, and News
 * had no equivalent — starting a similar post meant retyping it. Same idea,
 * smaller job: a post has one layer (its body) plus tags, and no dates hanging
 * off it to shift.
 *
 * What deliberately does NOT come across:
 *   * `status` — the copy is a DRAFT. Cloning a published post and having the
 *     copy go live under a near-identical title is the one genuinely bad
 *     outcome here.
 *   * `featured` / `featured_order` — homepage curation is a decision about one
 *     post, not a property to duplicate.
 *   * `published_at`, `archived_at`, `archived_by` — history belongs to the
 *     original.
 *   * `slug` — regenerated from the new title, and uniqueness-checked, because
 *     it is the public URL.
 *
 * Authorship goes to whoever made the copy, matching the Calendar's clone.
 */
export async function cloneArticle(id: number): Promise<ActionResult> {
  const session = await requireCapability('posts.write');
  const supabase = createAdminClient();

  const { data: source, error: fetchError } = await supabase
    .from('calendar_entries')
    .select(NEWS_POST_COLUMNS)
    .eq('id', id)
    .eq('is_dated', false)
    .maybeSingle();
  if (fetchError) return { ok: false, error: fetchError.message };
  if (!source) return { ok: false, error: 'That post no longer exists.' };

  const row = source as unknown as NewsPostRow;
  const src = articleFromPost(row);

  const title = suggestCloneTitle(src.title, { markCopy: true });
  const slug = await uniqueSlug(supabase, title);

  const { data: created, error } = await supabase
    .from('calendar_entries')
    .insert({
      slug,
      title,
      entry_date: centralToday(),
      is_dated: false,
      on_calendar: false,
      category: row.category,
      description: src.excerpt,
      details_md: src.body,
      hero_media_id: src.hero_media_id,
      show_hero: src.show_hero,
      auto_archive_at: src.auto_archive_at,
      status: 'draft',
      featured: false,
      author_name: session.label,
      author_role: 'leader'
    })
    .select('id')
    .single();
  if (error || !created) return { ok: false, error: error?.message ?? 'Copy failed.' };

  await recordAudit({
    area: 'news',
    action: 'clone',
    entityType: 'article',
    entityId: created.id,
    summary: `Cloned "${src.title}" as "${title}"`
  });
  revalidateNews();
  return { ok: true, id: created.id };
}

async function setArchived(id: number, archivedBy: string | null): Promise<ActionResult> {
  const supabase = createAdminClient();
  const { error } = await supabase
    .from('calendar_entries')
    .update({ archived_at: archivedBy ? new Date().toISOString() : null, archived_by: archivedBy })
    .eq('id', id)
    .eq('is_dated', false);
  if (error) return { ok: false, error: error.message };
  revalidateNews();
  return { ok: true };
}

export async function archiveArticle(id: number): Promise<ActionResult> {
  const session = await requireCapability('posts.write');
  const result = await setArchived(id, session.label);
  if (result.ok) {
    await recordAudit({
      area: 'news',
      action: 'archive',
      entityType: 'article',
      entityId: id,
      summary: `Archived article #${id}`
    });
  }
  return result;
}

export async function unarchiveArticle(id: number): Promise<ActionResult> {
  await requireCapability('posts.write');
  const result = await setArchived(id, null);
  if (result.ok) {
    await recordAudit({
      area: 'news',
      action: 'unarchive',
      entityType: 'article',
      entityId: id,
      summary: `Unarchived article #${id}`
    });
  }
  return result;
}

/** Leader-only: pin/unpin an article and set its manual order among pinned articles. */
export async function setFeatured(id: number, featured: boolean, order: number | null): Promise<ActionResult> {
  await requireCapability('posts.write');
  const supabase = createAdminClient();
  const { error } = await supabase
    .from('calendar_entries')
    .update({ featured, featured_order: featured ? order : null })
    .eq('id', id)
    .eq('is_dated', false);
  if (error) return { ok: false, error: error.message };
  await recordAudit({
    area: 'news',
    action: 'feature',
    entityType: 'article',
    entityId: id,
    summary: featured ? `Featured article #${id}` : `Unfeatured article #${id}`
  });
  revalidateNews();
  return { ok: true };
}

export interface ArticleWithTags extends Article {
  /** Category labels (ONE taxonomy) — kept under the old name so the list
   *  page's types don't churn. */
  tags: { id: number; name: string }[];
}

/**
 * FRONT-PAGE ORDER (Patrick, 2026-08-21: "We clearly need a way to change the
 * display order of news on the home page… drag and drop… ideal"). The list is
 * the featured set — articles AND promoted calendar entries — in display
 * order. Everything listed becomes featured with featured_order = position;
 * anything previously featured but not listed is un-featured. The home page
 * reads this through feed-logic orderFrontPage.
 */
export async function saveFrontPageOrder(
  items: { kind: 'article' | 'event'; id: number }[]
): Promise<ActionResult> {
  await requireCapability('posts.write');
  const supabase = createAdminClient();
  // Stories and promoted events are all posts now (Phase 3): one table, ids unique across both kinds.
  const ids = items.map((i) => i.id);

  // Un-feature what dropped out of the list.
  const clear = supabase.from('calendar_entries').update({ featured: false, featured_order: null }).eq('featured', true);
  const { error: clearError } = await (ids.length ? clear.not('id', 'in', `(${ids.join(',')})`) : clear);
  if (clearError) return { ok: false, error: clearError.message };

  // Write positions (1-based, across both kinds).
  for (let i = 0; i < items.length; i++) {
    const { error } = await supabase.from('calendar_entries').update({ featured: true, featured_order: i + 1 }).eq('id', items[i].id);
    if (error) return { ok: false, error: error.message };
  }
  await recordAudit({
    area: 'news',
    action: 'reorder',
    entityType: 'article',
    entityId: null,
    summary: `Reordered front page (${items.length} item${items.length === 1 ? '' : 's'})`
  });
  revalidateNews();
  revalidatePath('/');
  return { ok: true };
}
