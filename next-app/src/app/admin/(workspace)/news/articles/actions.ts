'use server';

import { revalidatePath } from 'next/cache';
import { requireCapability } from '@/lib/require-capability';
import { recordAudit } from '@/lib/audit';
import { createAdminClient } from '@/lib/supabase/server';
import { resolveArticleSlug, resolveByline } from '@/lib/article-slug';
import { slugify } from '@/lib/slugify';
import { publishedAtFromDate, resolveAuthorRole } from '@/lib/article-publish';
import type { Article, ArticleStatus, AuthorRole } from '@/lib/supabase/types';
import { centralToday, instantToCentral } from '@/lib/dates';
import { newsCategory, NEWS_POST_COLUMNS, articleFromPost, type NewsPostRow } from '@/lib/news-posts';
import { revalidatePostPages } from '@/lib/revalidate-posts';
import { suggestCloneTitle } from '@/lib/post-recap';

/*
 * Posts Phase 3 (Plans/Posts.md): a news story is an undated post. These actions keep the news editor's shape and
 * write calendar_entries; every write is scoped to is_dated = false, so this editor can never touch an event.
 * Body → details_md, excerpt → description, one category per post (decision 3).
 */

function revalidateNews() {
  revalidatePath('/admin/news/articles');
  revalidatePath('/admin/posts');
  revalidatePath('/');
  revalidatePath('/posts');
  revalidatePath('/events');
  revalidatePostPages();
}

/** An undated post keeps its publish day in entry_date (Phase 1): the "when" the home page sorts by. */
function entryDateFor(publishedAt: string | null): string {
  return publishedAt ? instantToCentral(publishedAt).date : centralToday();
}

interface ArticleFields {
  title: string;
  excerpt: string;
  /** Homepage curation — applied only when the session is a leader. */
  featured: boolean;
  body: string;
  heroMediaId: number | null;
  /** Show the hero on the article page; off keeps it for card/og only. */
  showHero: boolean;
  autoArchiveAt: string | null;
  /** Explicit URL slug; blank means "derive it" (lib/article-slug rules). */
  slug: string;
  /** Explicit byline; blank means "leave the existing author alone". */
  authorName: string;
  /** Category labels from the ONE taxonomy (calendar_categories). */
  categories: string[];
  /** "Published on" picker, 'YYYY-MM-DD'; blank means "leave it alone". */
  publishedOn: string;
  /** Byline role; '' means "keep the current one". */
  authorRole: string;
}

function parseFields(formData: FormData): ArticleFields {
  const heroMediaIdRaw = formData.get('heroMediaId');
  let categories: string[] = [];
  try {
    const parsed = JSON.parse(String(formData.get('categories') ?? '[]'));
    if (Array.isArray(parsed)) categories = parsed.map((c) => String(c).trim()).filter(Boolean);
  } catch {
    categories = [];
  }
  return {
    title: String(formData.get('title') ?? '').trim(),
    excerpt: String(formData.get('excerpt') ?? '').trim(),
    body: String(formData.get('body') ?? ''),
    heroMediaId: heroMediaIdRaw ? Number(heroMediaIdRaw) : null,
    // Sent as '1'/'' like `featured`; absent (an older form) means shown.
    showHero: formData.has('showHero') ? String(formData.get('showHero')) === '1' : true,
    autoArchiveAt: String(formData.get('autoArchiveAt') ?? '').trim() || null,
    featured: String(formData.get('featured') ?? '') === '1',
    slug: String(formData.get('slug') ?? '').trim(),
    authorName: String(formData.get('authorName') ?? '').trim(),
    categories,
    publishedOn: String(formData.get('publishedOn') ?? '').trim(),
    authorRole: String(formData.get('authorRole') ?? '').trim()
  };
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

/** Creates a draft. Any logged-in session (scout or leader) may author one. */
export async function createArticle(formData: FormData): Promise<ActionResult> {
  const session = await requireCapability('posts.write');
  const fields = parseFields(formData);
  if (!fields.title) return { ok: false, error: 'Title is required.' };

  const supabase = createAdminClient();
  const slug = await uniqueSlug(supabase, fields.title);

  const publishedAt = publishedAtFromDate(fields.publishedOn, null);
  const { data, error } = await supabase
    .from('calendar_entries')
    .insert({
      slug,
      title: fields.title,
      entry_date: entryDateFor(publishedAt),
      is_dated: false,
      on_calendar: false,
      category: newsCategory(fields.categories),
      description: fields.excerpt || null,
      details_md: fields.body,
      hero_media_id: fields.heroMediaId,
      show_hero: fields.showHero,
      featured: fields.featured,
      status: 'draft',
      author_name: resolveByline(fields.authorName, session.label),
      author_role: resolveAuthorRole(fields.authorRole, 'leader'),
      // A backdated draft keeps its date through Publish (publishArticle only
      // stamps now() when nothing is set).
      published_at: publishedAt,
      auto_archive_at: fields.autoArchiveAt
    })
    .select('id')
    .single();
  if (error || !data) return { ok: false, error: error?.message ?? 'Insert failed.' };

  await recordAudit({
    area: 'news',
    action: 'create',
    entityType: 'article',
    entityId: data.id,
    summary: `Created draft "${fields.title}"`
  });
  revalidateNews();
  return { ok: true, id: data.id };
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

/**
 * Updates an article's content. Scouts may only update their OWN articles,
 * and this action never touches `status` — publishing is a separate,
 * leader-only action (see publishArticle).
 */
export async function updateArticle(id: number, formData: FormData): Promise<ActionResult> {
  await requireCapability('posts.write');
  const supabase = createAdminClient();

  const { data: existing, error: fetchError } = await supabase
    .from('calendar_entries')
    .select('author_name, author_role, slug, status, published_at')
    .eq('id', id)
    .eq('is_dated', false)
    .single();
  if (fetchError || !existing) return { ok: false, error: 'Article not found.' };
  const current = existing as {
    author_name: string;
    author_role: AuthorRole;
    slug: string;
    status: ArticleStatus;
    published_at: string | null;
  };
  const fields = parseFields(formData);
  if (!fields.title) return { ok: false, error: 'Title is required.' };

  /*
   * The slug no longer follows the title once a post is live (2026-08-22).
   * It used to, on every save — so fixing a headline typo silently moved the
   * public URL and 404'd every link already shared. Rules in lib/article-slug.
   */
  const desiredSlug = resolveArticleSlug({
    title: fields.title,
    manualSlug: fields.slug,
    currentSlug: current.slug,
    status: current.status
  });
  const slug =
    desiredSlug === current.slug ? current.slug : await uniqueSlug(supabase, desiredSlug, id);

  const publishedAt = publishedAtFromDate(fields.publishedOn, current.published_at) ?? current.published_at;
  const { error } = await supabase
    .from('calendar_entries')
    .update({
      slug,
      title: fields.title,
      category: newsCategory(fields.categories),
      description: fields.excerpt || null,
      details_md: fields.body,
      hero_media_id: fields.heroMediaId,
      show_hero: fields.showHero,
      auto_archive_at: fields.autoArchiveAt,
      featured: fields.featured,
      // Editable byline: a post written by a scout or another leader gets
      // credited to them. Blank means "leave it alone", never anonymous.
      author_name: resolveByline(fields.authorName, current.author_name),
      author_role: resolveAuthorRole(fields.authorRole, current.author_role),
      // Backdating (2026-08-24): the picker can move a post's date; blank or
      // the same day leaves the stored instant exactly as it was.
      published_at: publishedAt,
      entry_date: entryDateFor(publishedAt),
      updated_at: new Date().toISOString()
    })
    .eq('id', id)
    .eq('is_dated', false);
  if (error) return { ok: false, error: error.message };

  await recordAudit({
    area: 'news',
    action: 'update',
    entityType: 'article',
    entityId: id,
    summary: `Updated article "${fields.title}"`
  });
  // Flushes every post page, so a deliberate slug change can't leave a stale copy serving under the old address.
  revalidateNews();
  return { ok: true, id };
}

/** Leader-only: publishes a draft. Sets published_at on first publish. */
export async function publishArticle(id: number): Promise<ActionResult> {
  await requireCapability('posts.write');
  const supabase = createAdminClient();

  const { data: existing } = await supabase.from('calendar_entries').select('published_at').eq('id', id).eq('is_dated', false).single();
  const publishedAt = (existing?.published_at as string | null | undefined) ?? new Date().toISOString();
  const { error } = await supabase
    .from('calendar_entries')
    .update({ status: 'published', published_at: publishedAt, entry_date: entryDateFor(publishedAt) })
    .eq('id', id)
    .eq('is_dated', false);
  if (error) return { ok: false, error: error.message };
  await recordAudit({
    area: 'news',
    action: 'publish',
    entityType: 'article',
    entityId: id,
    summary: `Published article #${id}`
  });
  revalidateNews();
  return { ok: true };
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

export async function deleteArticle(id: number): Promise<ActionResult> {
  await requireCapability('posts.write');
  const supabase = createAdminClient();
  const { error } = await supabase.from('calendar_entries').delete().eq('id', id).eq('is_dated', false);
  if (error) return { ok: false, error: error.message };
  await recordAudit({
    area: 'news',
    action: 'delete',
    entityType: 'article',
    entityId: id,
    summary: `Deleted article #${id}`
  });
  revalidateNews();
  return { ok: true };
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
