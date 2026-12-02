'use server';

import { requireCapability } from '@/lib/require-capability';
import { createAdminClient } from '@/lib/supabase/server';
import { datedEntries } from '@/lib/dated-entries';
import type { MergeTarget } from '../calendar/entry-list-actions';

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
  await requireCapability('calendar.write');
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
