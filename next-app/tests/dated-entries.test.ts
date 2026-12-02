import { describe, it, expect } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { datedEntries } from '../src/lib/dated-entries';

/**
 * Posts Phase 1: every read that LISTS calendar entries (a calendar, a picker, "upcoming", "past", a count) goes
 * through datedEntries(), which keeps a dateless post (a news story) out. An undated post keeps its publish date in
 * entry_date, so a date range alone does NOT keep it out — only is_dated does.
 */
function fakeClient() {
  const calls: unknown[][] = [];
  const builder = {
    select: (...a: unknown[]) => (calls.push(['select', ...a]), builder),
    eq: (...a: unknown[]) => (calls.push(['eq', ...a]), builder)
  };
  const sb = { from: (t: string) => (calls.push(['from', t]), builder) } as unknown as SupabaseClient;
  return { sb, calls };
}

describe('datedEntries', () => {
  it('Reads_CalendarEntries_WithTheColumnsAsked_OnlyDatedOnes', () => {
    const { sb, calls } = fakeClient();
    datedEntries(sb, 'id, title');
    expect(calls).toEqual([['from', 'calendar_entries'], ['select', 'id, title', undefined], ['eq', 'is_dated', true]]);
  });

  it('PassesCountOptions_ThroughToSelect', () => {
    const { sb, calls } = fakeClient();
    datedEntries(sb, 'category', { count: 'exact', head: true });
    expect(calls[1]).toEqual(['select', 'category', { count: 'exact', head: true }]);
  });
});
