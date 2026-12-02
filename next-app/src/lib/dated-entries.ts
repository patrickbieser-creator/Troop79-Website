import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Calendar entries that have a real date — the only ones a calendar surface may list (Plans/Posts.md, Phase 1).
 *
 * A post can exist before it has a date (a news story). It keeps its publish date in entry_date, so a date range
 * alone does NOT keep it out of "coming up", the month grid, a picker or the meeting board; only is_dated does.
 * Every read that LISTS entries starts here: chain filters and ordering after it as on a normal select. Reading one
 * known entry by id, and writes, still use .from('calendar_entries') directly — tests/dated-entries-census.test.ts
 * holds the list of files allowed to, each with its reason.
 */
export function datedEntries<Columns extends string>(
  sb: Pick<SupabaseClient, 'from'>,
  // Generic, not `string`: supabase-js types the rows from the literal column list.
  columns: Columns,
  options?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }
) {
  return sb.from('calendar_entries').select(columns, options).eq('is_dated', true);
}
