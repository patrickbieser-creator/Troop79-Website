'use server';

import { requireCapability } from '@/lib/require-capability';
import { createAdminClient } from '@/lib/supabase/server';
import { datedEntries } from '@/lib/dated-entries';
import { revalidatePath } from 'next/cache';
import { recordAudit } from '@/lib/audit';
import { centralToday } from '@/lib/dates';
import { revalidatePostPages } from '@/lib/revalidate-posts';
import type { MergeTarget } from '../calendar/entry-list-actions';
import { recapRefusal, recapTitle } from '@/lib/post-recap';

/** How far either side of the entry the Merge picker looks: duplicates sit near each other in time. */
const MERGE_WINDOW_DAYS = 400;

function shift(isoDay: string, days: number): string {
  const d = new Date(`${isoDay}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * The Merge picker's choices for one dated post (Posts Phase 4a, "light target query"): the Posts list is paged, so
 * it can't offer only the rows on screen the way the old Calendar list did. Dated posts only — merge moves
 * attendance, credit, signup and agenda, which a story never has — within a year or so of the entry's own date.
 * The merge itself is the existing mergeCalendarEntries.
 */
export async function loadMergeTargets(
  id: number,
  entryDate: string
): Promise<{ ok: boolean; error?: string; targets?: MergeTarget[] }> {
  await requireCapability('posts.write');
  if (!Number.isInteger(id) || id <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) {
    return { ok: false, error: 'Missing entry.' };
  }
  const { data, error } = await datedEntries(createAdminClient(), 'id, title, entry_date')
    .neq('id', id)
    .gte('entry_date', shift(entryDate, -MERGE_WINDOW_DAYS))
    .lte('entry_date', shift(entryDate, MERGE_WINDOW_DAYS))
    .order('entry_date', { ascending: false })
    .limit(500);
  if (error) return { ok: false, error: error.message };
  return { ok: true, targets: (data ?? []) as unknown as MergeTarget[] };
}

// Add a date / Remove the date moved into the one post editor's save (posts/save-post.ts, Phase 4e).

function revalidatePostEverywhere(): void {
  revalidatePath('/admin/posts');
  revalidatePath('/admin/calendar');
  revalidatePath('/admin/news/articles');
  revalidatePath('/');
  revalidatePath('/posts');
  revalidatePath('/events');
  revalidatePath('/calendar.ics');
  revalidatePostPages();
}

// ── Archive, designed delete, recap (Posts 4c) ───────────────────────────────────────────────────────────────────────

type Result = { ok: boolean; error?: string; id?: number };

/** Archive (any post): hidden from the lists and the home page; its page, signups, money and attendance stay. */
export async function archivePost(id: number): Promise<Result> {
  const session = await requireCapability('posts.write');
  return setPostArchived(id, session.label);
}

export async function unarchivePost(id: number): Promise<Result> {
  await requireCapability('posts.write');
  return setPostArchived(id, null);
}

async function setPostArchived(id: number, by: string | null): Promise<Result> {
  const sb = createAdminClient();
  const { data, error } = await sb
    .from('calendar_entries')
    .update(by ? { archived_at: new Date().toISOString(), archived_by: by } : { archived_at: null, archived_by: null })
    .eq('id', id)
    .select('id');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: 'That post no longer exists.' };
  await recordAudit({
    area: 'calendar',
    action: by ? 'archive' : 'unarchive',
    entityType: 'calendar_entry',
    entityId: id,
    summary: `${by ? 'Archived' : 'Unarchived'} post #${id}`
  });
  revalidatePostEverywhere();
  return { ok: true };
}

/**
 * The designed delete (Plans/Completed/Posts.md acceptance: "Edit and delete are designed"). Leader-only (posts.write), on the
 * server. A post that is part of the record (posts_history: sign-ups, attendance, ledger credit, card payments, money,
 * reimbursements) is never deleted, only archived, so ledger and payment history still read. Otherwise the first call
 * (confirm=false) returns the consequence for the confirm dialog to name, and the second deletes.
 */
export async function deletePost(
  id: number,
  confirm = false
): Promise<Result & { needsConfirm?: boolean; consequence?: string; archiveInstead?: boolean }> {
  await requireCapability('posts.write');
  const sb = createAdminClient();
  const { data: post, error: readError } = await sb.from('calendar_entries').select('id, title, slug').eq('id', id).maybeSingle();
  if (readError) return { ok: false, error: readError.message };
  if (!post) return { ok: false, error: 'That post no longer exists.' };

  const { data: history, error: historyError } = await sb.rpc('posts_history', { p_entry: id });
  if (historyError) return { ok: false, error: historyError.message };
  if (history) {
    return { ok: false, archiveInstead: true, error: `It has ${history as string}: archive it instead, so that history still reads.` };
  }

  if (!confirm) {
    const { data: structure } = await sb.rpc('posts_dependents', { p_entry: id });
    const withIt = structure ? ` Its ${String(structure).replace(/\ba |\ban /g, '')} go with it.` : '';
    return {
      ok: false,
      needsConfirm: true,
      consequence: `Deletes “${post.title as string}” and its page /posts/${post.slug as string}.${withIt} This can’t be undone.`
    };
  }

  const { error } = await sb.from('calendar_entries').delete().eq('id', id);
  if (error) return { ok: false, error: error.message };
  await recordAudit({ area: 'calendar', action: 'delete', entityType: 'calendar_entry', entityId: id, summary: `Deleted post "${post.title as string}"` });
  revalidatePostEverywhere();
  return { ok: true };
}

/**
 * "Write the recap…" (decision 8). Mode `copy` (recommended): archive this promo and start a recap from a copy, a new
 * undated draft with the story, hero and category, linked back by recap_of. Mode `archive`: archive only. The original
 * keeps its date, signups, money, attendance and URL either way. Nothing happens without this call.
 */
export async function writeRecap(id: number, mode: 'copy' | 'archive'): Promise<Result> {
  const session = await requireCapability('posts.write');
  const sb = createAdminClient();
  const { data, error: readError } = await sb
    .from('calendar_entries')
    .select('id, title, is_dated, entry_date, end_date, archived_at, category, description, details_md, hero_media_id, show_hero')
    .eq('id', id)
    .maybeSingle();
  if (readError) return { ok: false, error: readError.message };
  if (!data) return { ok: false, error: 'That post no longer exists.' };
  const post = data as {
    id: number;
    title: string;
    is_dated: boolean;
    entry_date: string;
    end_date: string | null;
    archived_at: string | null;
    category: string;
    description: string | null;
    details_md: string | null;
    hero_media_id: number | null;
    show_hero: boolean | null;
  };
  const [{ data: cat }, { data: existing }] = await Promise.all([
    sb.from('calendar_categories').select('behavior').eq('label', post.category).maybeSingle(),
    sb.from('calendar_entries').select('id').eq('recap_of', id).maybeSingle()
  ]);
  const refusal = recapRefusal(
    {
      isDated: post.is_dated,
      lastDay: post.end_date ?? post.entry_date,
      today: centralToday(),
      isMeeting: (cat as { behavior: string } | null)?.behavior === 'meeting',
      hasRecap: existing != null,
      archived: post.archived_at != null
    },
    mode
  );
  if (refusal) return { ok: false, error: refusal };

  if (mode === 'archive') {
    const archived = await setPostArchived(id, session.label);
    if (!archived.ok) return archived;
    await recordAudit({ area: 'calendar', action: 'update', entityType: 'calendar_entry', entityId: id, summary: `Archived "${post.title}" (no recap)` });
    return { ok: true, id: undefined };
  }
  // (a) in one transaction: the recap draft and the archive land together or not at all.
  const { data: recapId, error: recapError } = await sb.rpc('posts_start_recap', {
    p_entry: id,
    p_title: recapTitle(post.title),
    p_actor: session.label,
    p_today: centralToday()
  });
  if (recapError) return { ok: false, error: recapError.message };
  await recordAudit({
    area: 'calendar',
    action: 'update',
    entityType: 'calendar_entry',
    entityId: id,
    summary: `Archived "${post.title}" and started its recap (post #${recapId as number})`
  });
  revalidatePostEverywhere();
  return { ok: true, id: recapId as number };
}

// ── Front page order (Posts Phase 5, step 7) ─────────────────────────────────────────────────────────────────────────

/**
 * The Posts list's one-click home switch (row menu): a dated post goes on the home page (In Other News) or off it; a
 * story, always in the feed, becomes a headline (at the end of the queue) or goes back to the feed. Writes
 * home_placement, the home page's only record since the legacy flags were dropped.
 */
export async function setPostHome(id: number, placement: 'none' | 'headline' | 'other_news'): Promise<Result> {
  await requireCapability('posts.write');
  if (!Number.isInteger(id) || id <= 0 || !['none', 'headline', 'other_news'].includes(placement)) {
    return { ok: false, error: 'That change didn’t come through. Reload and try again.' };
  }
  const sb = createAdminClient();
  const { data: post, error: readError } = await sb.from('calendar_entries').select('is_dated, home_placement').eq('id', id).maybeSingle();
  if (readError) return { ok: false, error: readError.message };
  if (!post) return { ok: false, error: 'That post no longer exists.' };
  // A story is never off the home page: taking it off a list puts it back in the feed.
  const to = placement === 'none' && !post.is_dated ? 'other_news' : placement;
  if (to === post.home_placement) return { ok: true };
  let order: number | null = null;
  if (to === 'headline') {
    const { data: last, error } = await sb
      .from('calendar_entries')
      .select('featured_order')
      .eq('home_placement', 'headline')
      .not('featured_order', 'is', null)
      .order('featured_order', { ascending: false })
      .limit(1);
    if (error) return { ok: false, error: error.message };
    order = ((last?.[0]?.featured_order as number | undefined) ?? 0) + 1;
  }
  const { error } = await sb
    .from('calendar_entries')
    .update({ home_placement: to, ...(to === 'headline' ? { featured_order: order } : {}) })
    .eq('id', id);
  if (error) return { ok: false, error: error.message };
  const words = { none: 'Took post #%s off the home page', headline: 'Made post #%s a headline', other_news: 'Put post #%s in Other News' };
  await recordAudit({ area: 'news', action: 'update', entityType: 'calendar_entry', entityId: id, summary: words[to].replace('%s', String(id)) });
  revalidatePostEverywhere();
  return { ok: true };
}

/**
 * The Front page order panel's Save: the Headline queue, In Other News (its first `arrangedCount` rows arranged by
 * hand, the rest in date order) and the posts taken off, in one transaction (save_front_page).
 */
export async function saveFrontPage(input: { headline: number[]; otherNews: number[]; removed: number[]; arrangedCount: number }): Promise<Result> {
  await requireCapability('posts.write');
  // The panel lists a few dozen posts at most; anything longer isn't from it.
  const ok = (xs: unknown) => Array.isArray(xs) && xs.length <= 200 && xs.every((x) => Number.isInteger(x) && (x as number) > 0);
  if (!ok(input.headline) || !ok(input.otherNews) || !ok(input.removed) || !Number.isInteger(input.arrangedCount) || input.arrangedCount < 0) {
    return { ok: false, error: 'That order didn’t come through. Reload and try again.' };
  }
  const { error } = await createAdminClient().rpc('save_front_page', {
    p_headline: input.headline,
    p_other_news: input.otherNews,
    p_removed: input.removed,
    p_arranged_count: Math.min(input.arrangedCount, input.otherNews.length)
  });
  // Only save_front_page's own messages ("Post 12 no longer exists.") are written for a leader; anything else is a
  // database error, said plainly.
  if (error) return { ok: false, error: error.code === 'P0001' ? error.message : 'The order didn’t save. Reload and try again.' };
  await recordAudit({
    area: 'news',
    action: 'reorder',
    entityType: 'calendar_entry',
    entityId: null,
    summary: `Front page order: ${input.headline.length} headline${input.headline.length === 1 ? '' : 's'}, ${input.arrangedCount} arranged in Other News${input.removed.length ? `, ${input.removed.length} taken off` : ''}`
  });
  revalidatePostEverywhere();
  return { ok: true };
}
