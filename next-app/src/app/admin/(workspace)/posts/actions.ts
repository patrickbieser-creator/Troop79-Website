'use server';

import { requireCapability } from '@/lib/require-capability';
import { createAdminClient } from '@/lib/supabase/server';
import { datedEntries } from '@/lib/dated-entries';
import { revalidatePath } from 'next/cache';
import { recordAudit } from '@/lib/audit';
import { centralToday, instantToCentral } from '@/lib/dates';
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

// ── Add a date / Remove the date (Posts Phase 4b) ────────────────────────────────────────────────────────────────────

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^\d{2}:\d{2}(:\d{2})?$/;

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

/**
 * A story takes a date and becomes a dated post (decision 6: "once a date is added, the post can start taking on the
 * other layers"). The story itself — title, write-up, hero, byline, category — is untouched; the post keeps its slug,
 * so its address doesn't change. A proposal is approved first (decision 4). Only a calendar writer adds a date.
 */
export async function addPostDate(
  id: number,
  input: { date: string; endDate?: string; startTime?: string; endTime?: string; onCalendar: boolean }
): Promise<{ ok: boolean; error?: string }> {
  await requireCapability('posts.write');
  const date = (input.date ?? '').trim();
  const endDate = (input.endDate ?? '').trim() || null;
  const startTime = (input.startTime ?? '').trim() || null;
  const endTime = (input.endTime ?? '').trim() || null;
  if (!ISO_DAY.test(date)) return { ok: false, error: 'Pick the date.' };
  if (endDate && (!ISO_DAY.test(endDate) || endDate < date)) return { ok: false, error: 'The last day is before the first day.' };
  if ((startTime && !HHMM.test(startTime)) || (endTime && !HHMM.test(endTime))) return { ok: false, error: 'A time looks wrong.' };

  const sb = createAdminClient();
  const { data: post, error: readError } = await sb.from('calendar_entries').select('status, is_dated').eq('id', id).maybeSingle();
  if (readError) return { ok: false, error: readError.message };
  if (!post) return { ok: false, error: 'That post no longer exists.' };
  if (post.is_dated) return { ok: false, error: 'This post already has a date.' };
  if (post.status === 'pending') return { ok: false, error: 'Approve the proposal first: a proposal is a story until a leader publishes it.' };

  const { error } = await sb
    .from('calendar_entries')
    .update({ is_dated: true, entry_date: date, end_date: endDate, start_time: startTime, end_time: endTime, on_calendar: input.onCalendar })
    .eq('id', id)
    .eq('is_dated', false);
  if (error) return { ok: false, error: error.message };
  await recordAudit({ area: 'calendar', action: 'update', entityType: 'calendar_entry', entityId: id, summary: `Added a date (${date}) to post #${id}` });
  revalidatePostEverywhere();
  return { ok: true };
}

/**
 * A dated post goes back to being a story: off the calendar, no times, its publish day back in entry_date (an undated
 * post keeps its publish date there, Phase 1). Allowed only while nothing hangs off the date — the database refuses
 * otherwise (calendar_entries_post_rules) and this passes its reason on, in plain words.
 */
export async function removePostDate(id: number): Promise<{ ok: boolean; error?: string }> {
  await requireCapability('posts.write');
  const sb = createAdminClient();
  const { data: post, error: readError } = await sb.from('calendar_entries').select('is_dated, published_at').eq('id', id).maybeSingle();
  if (readError) return { ok: false, error: readError.message };
  if (!post) return { ok: false, error: 'That post no longer exists.' };
  if (!post.is_dated) return { ok: false, error: 'This post has no date to remove.' };

  const publishDay = post.published_at ? instantToCentral(post.published_at as string).date : centralToday();
  const { error } = await sb
    .from('calendar_entries')
    .update({ is_dated: false, entry_date: publishDay, end_date: null, start_time: null, end_time: null, on_calendar: false, bucket_id: null })
    .eq('id', id)
    .eq('is_dated', true);
  if (error) {
    if (/meeting category needs a date/i.test(error.message)) return { ok: false, error: 'The meeting category needs a date. Change the category first.' };
    return { ok: false, error: error.message };
  }
  await recordAudit({ area: 'calendar', action: 'update', entityType: 'calendar_entry', entityId: id, summary: `Removed the date from post #${id}` });
  revalidatePostEverywhere();
  return { ok: true };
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
  const { error } = await sb
    .from('calendar_entries')
    .update(by ? { archived_at: new Date().toISOString(), archived_by: by } : { archived_at: null, archived_by: null })
    .eq('id', id);
  if (error) return { ok: false, error: error.message };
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
 * The designed delete (Plans/Posts.md acceptance: "Edit and delete are designed"). Leader-only (posts.write), on the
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

  let recapId: number | undefined;
  if (mode === 'copy') {
    const { data: created, error } = await sb
      .from('calendar_entries')
      .insert({
        title: recapTitle(post.title),
        is_dated: false,
        on_calendar: false,
        entry_date: centralToday(),
        status: 'draft',
        category: post.category,
        description: post.description,
        details_md: post.details_md,
        hero_media_id: post.hero_media_id,
        show_hero: post.show_hero ?? true,
        author_name: session.label,
        author_role: 'leader',
        recap_of: id
      })
      .select('id')
      .single();
    if (error || !created) return { ok: false, error: error?.message ?? 'Could not start the recap.' };
    recapId = created.id as number;
  }
  const archived = await setPostArchived(id, session.label);
  if (!archived.ok) return archived;
  await recordAudit({
    area: 'calendar',
    action: 'update',
    entityType: 'calendar_entry',
    entityId: id,
    summary: recapId ? `Archived "${post.title}" and started its recap (post #${recapId})` : `Archived "${post.title}" (no recap)`
  });
  return { ok: true, id: recapId };
}
