'use server';

import { revalidatePath } from 'next/cache';
import { requireCapability } from '@/lib/require-capability';
import { recordAudit } from '@/lib/audit';
import { createAdminClient } from '@/lib/supabase/server';
import { resolveArticleSlug, resolveByline } from '@/lib/article-slug';
import { publishedAtFromDate, resolveAuthorRole } from '@/lib/article-publish';
import { slugify } from '@/lib/slugify';
import { centralToday, instantToCentral } from '@/lib/dates';
import { newsCategory } from '@/lib/news-posts';
import { startNewMeetingsOnCards } from '@/lib/plan-iv-cards-db';
import { revalidatePostPages } from '@/lib/revalidate-posts';
import { parsePostForm, postFormProblems, slugFollowsTitle, storedPlacement } from '@/lib/post-form';
import type { ArticleStatus, AuthorRole } from '@/lib/supabase/types';

/*
 * The one post editor's writes (Plans/Completed/Posts-Admin-UX.md step 5, Posts Phase 4e). One save for every post, dated or
 * not, replacing the news editor's createArticle/updateArticle and the workbench's updateCalendarEntry. Adding or
 * removing the date is part of the same write, so the Phase 1 trigger and CHECK never see a half state, and the
 * story fields (slug, byline, published on, hero) behave the same whichever kind the post is.
 */

type SaveResult = { ok: boolean; error?: string; id?: number };

function revalidateEverywhere(id?: number): void {
  revalidatePath('/');
  revalidatePath('/posts');
  revalidatePath('/events');
  revalidatePath('/calendar.ics');
  revalidatePath('/admin/posts');
  revalidatePath('/admin/calendar');
  revalidatePath('/admin/news/articles');
  if (id) revalidatePath(`/admin/calendar/${id}`);
  // Every post page, so a slug change can't leave a stale copy serving under the old address.
  revalidatePostPages();
}

/** An undated post keeps its publish day in entry_date (Phase 1): the "when" the home page sorts by. */
function publishDay(publishedAt: string | null): string {
  return publishedAt ? instantToCentral(publishedAt).date : centralToday();
}

/** Free across every post, every old article slug and the words /posts/ reserves: the database's own rule
 *  (posts_slug_taken), so the editor and the insert trigger never disagree. */
async function uniqueSlug(sb: ReturnType<typeof createAdminClient>, wanted: string, excludeId: number | null): Promise<string> {
  const base = slugify(wanted) || 'post';
  let candidate = base;
  for (let n = 2; ; n += 1) {
    const { data, error } = await sb.rpc('posts_slug_taken', { p_slug: candidate, p_self: excludeId });
    if (error) throw new Error(`slug check: ${error.message}`);
    if (!data) return candidate;
    candidate = `${base}-${n}`;
  }
}

/** The database's refusals (calendar_entries_post_rules) already read plainly; one gets a next step. */
function plainError(message: string): string {
  if (/meeting category needs a date\.$/i.test(message)) return 'The meeting category needs a date. Change the category first.';
  // Two saves of the same title at once: the slug was free when checked and taken by the time it was written (QA N2).
  if (/calendar_entries_slug_key/.test(message)) return 'Another post took that web address a moment ago. Save again and this post gets the next free one.';
  return message;
}

/** Create (id null) or update a post from the editor's form. New posts start as drafts. */
export async function savePost(id: number | null, fd: FormData): Promise<SaveResult> {
  const session = await requireCapability('posts.write');
  const f = parsePostForm(fd);
  const problems = postFormProblems(f);
  if (problems.length) return { ok: false, error: `Can’t save yet: ${problems[0].message}.` };
  const sb = createAdminClient();
  const category = f.category || newsCategory([]);
  // home_placement is the home page's record (step 7).
  const homePlacement = storedPlacement(f.home, f.isDated);

  if (id == null) {
    const publishedAt = publishedAtFromDate(f.publishedOn, null);
    const { data, error } = await sb
      .from('calendar_entries')
      .insert({
        slug: await uniqueSlug(sb, f.slug || f.title, null),
        title: f.title,
        category,
        description: f.summary || null,
        details_md: f.body,
        hero_media_id: f.heroMediaId,
        show_hero: f.showHero,
        status: 'draft',
        author_name: resolveByline(f.authorName, session.label),
        author_role: resolveAuthorRole(f.authorRole, 'leader'),
        published_at: publishedAt,
        auto_archive_at: f.autoArchiveAt,
        is_dated: f.isDated,
        entry_date: f.isDated ? f.entryDate : publishDay(publishedAt),
        end_date: f.endDate,
        start_time: f.startTime,
        end_time: f.endTime,
        day_note: f.dayNote,
        location: f.location,
        on_calendar: f.onCalendar,
        home_placement: homePlacement,
        promo_start: f.promoStart,
        promo_end: f.promoEnd
      })
      .select('id')
      .single();
    if (error || !data) return { ok: false, error: plainError(error?.message ?? 'Could not create the post.') };
    // Meeting Plan IV: a new troop meeting starts on the card plan.
    await startNewMeetingsOnCards(sb, [data.id]);
    await recordAudit({ area: 'calendar', action: 'create', entityType: 'calendar_entry', entityId: data.id, summary: `Created draft "${f.title}"` });
    revalidateEverywhere(data.id);
    return { ok: true, id: data.id };
  }

  const { data: existing, error: readError } = await sb
    .from('calendar_entries')
    .select('slug, title, status, published_at, is_dated, author_name, author_role')
    .eq('id', id)
    .maybeSingle();
  if (readError) return { ok: false, error: readError.message };
  if (!existing) return { ok: false, error: 'That post no longer exists.' };
  const cur = existing as { slug: string; title: string; status: ArticleStatus; published_at: string | null; is_dated: boolean; author_name: string; author_role: AuthorRole };
  // A proposal is a story until a leader publishes it (decision 4).
  if (f.isDated && !cur.is_dated && cur.status === 'pending')
    return { ok: false, error: 'Approve the proposal first: a proposal is a story until a leader publishes it.' };

  // The web address is fixed once the post has ever been published (the database refuses a change then).
  const slug = cur.published_at
    ? cur.slug
    : await (async () => {
        // The form leaves the slug blank when unchanged. A draft whose stored slug was typed by hand (or set by an
        // import or the meeting rule) keeps it; only a slug that came from the title follows a new title (QA).
        const manual = f.slug || (slugFollowsTitle(cur.slug, cur.title) ? '' : cur.slug);
        const wanted = resolveArticleSlug({ title: f.title, manualSlug: manual, currentSlug: cur.slug, status: cur.status });
        return wanted === cur.slug ? cur.slug : uniqueSlug(sb, wanted, id);
      })();
  const publishedAt = publishedAtFromDate(f.publishedOn, cur.published_at) ?? cur.published_at;

  const { error } = await sb
    .from('calendar_entries')
    .update({
      slug,
      title: f.title,
      category,
      description: f.summary || null,
      details_md: f.body,
      hero_media_id: f.heroMediaId,
      show_hero: f.showHero,
      // Blank keeps the current byline and role: never anonymous.
      author_name: resolveByline(f.authorName, cur.author_name),
      author_role: resolveAuthorRole(f.authorRole, cur.author_role),
      published_at: publishedAt,
      auto_archive_at: f.autoArchiveAt,
      is_dated: f.isDated,
      entry_date: f.isDated ? f.entryDate : publishDay(publishedAt),
      end_date: f.endDate,
      start_time: f.startTime,
      end_time: f.endTime,
      day_note: f.dayNote,
      location: f.location,
      on_calendar: f.onCalendar,
      // A story has no money bucket; removing the date lets go of it, as Remove the date always did.
      ...(f.isDated ? {} : { bucket_id: null }),
      home_placement: homePlacement,
      // Show from / until are kept as typed, never silently cleared (parity inventory).
      promo_start: f.promoStart,
      promo_end: f.promoEnd,
      updated_at: new Date().toISOString()
    })
    .eq('id', id);
  if (error) return { ok: false, error: plainError(error.message) };

  const dateChange = f.isDated === cur.is_dated ? '' : f.isDated ? ` and added a date (${f.entryDate})` : ' and removed the date';
  await recordAudit({ area: 'calendar', action: 'update', entityType: 'calendar_entry', entityId: id, summary: `Updated "${f.title}"${dateChange}` });
  revalidateEverywhere(id);
  return { ok: true, id };
}

/** Publish a draft, or approve a proposal. The first publish stamps now(); a backdated date is kept. */
export async function publishPost(id: number): Promise<SaveResult> {
  await requireCapability('posts.write');
  const sb = createAdminClient();
  const { data: post } = await sb.from('calendar_entries').select('title, is_dated, status, published_at').eq('id', id).maybeSingle();
  if (!post) return { ok: false, error: 'That post no longer exists.' };
  const publishedAt = (post.published_at as string | null) ?? new Date().toISOString();
  const { error } = await sb
    .from('calendar_entries')
    .update({ status: 'published', published_at: publishedAt, ...(post.is_dated ? {} : { entry_date: publishDay(publishedAt) }) })
    .eq('id', id);
  if (error) return { ok: false, error: plainError(error.message) };
  const verb = post.status === 'pending' ? 'Approved and published' : 'Published';
  await recordAudit({ area: 'calendar', action: 'publish', entityType: 'calendar_entry', entityId: id, summary: `${verb} "${post.title}"` });
  revalidateEverywhere(id);
  return { ok: true, id };
}

/** Back to a draft: hidden from the site, the feed and its signup page. Its publish date is kept. */
export async function unpublishPost(id: number): Promise<SaveResult> {
  await requireCapability('posts.write');
  const sb = createAdminClient();
  const { data, error } = await sb.from('calendar_entries').update({ status: 'draft' }).eq('id', id).eq('status', 'published').select('title');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'Only a published post can go back to a draft.' };
  await recordAudit({ area: 'calendar', action: 'update', entityType: 'calendar_entry', entityId: id, summary: `Unpublished "${(data[0] as { title: string }).title}"` });
  revalidateEverywhere(id);
  return { ok: true, id };
}
