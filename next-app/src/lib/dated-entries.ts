import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Calendar entries that have a real date — the only ones a calendar surface may list (Plans/Completed/Posts.md, Phase 1).
 *
 * A post can exist before it has a date (a news story). It keeps its publish date in entry_date, so a date range
 * alone does NOT keep it out of "coming up", the month grid, a picker or the meeting board; only is_dated does.
 * Every read that LISTS entries starts here: chain filters and ordering after it as on a normal select. Reading one
 * known entry by id, and writes, still use .from('calendar_entries') directly — tests/dated-entries-census.test.ts
 * holds the list of files allowed to, each with its reason.
 */
export function datedEntries(
  sb: Pick<SupabaseClient, 'from'>,
  columns: string,
  options?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }
) {
  // Typed as select('*'): the client is untyped, so rows come back loosely typed and each caller casts them, as it did
  // before this helper existed. NOT a generic over the column string — that made supabase-js's column parser run
  // through every call site and tsc ran out of memory (found 2026-12-01).
  return sb.from('calendar_entries').select(columns as '*', options).eq('is_dated', true);
}
