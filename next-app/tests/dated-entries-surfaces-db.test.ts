import { describe, it, expect, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { loadThisWeek } from '../src/app/admin/(workspace)/_home/home-data';

/**
 * Posts Phase 1: a dateless post (a news story) never reaches a calendar surface. Its entry_date holds its publish
 * date, so "from today on" alone would let it in; only the is_dated filter keeps it out. The admin home's "Coming up"
 * is the proof here (an upcoming list ordered by date); the census test (dated-entries-census) covers every other list.
 * Test-owned rows only, far in the future so no real entry is in the window.
 */
const sb = adminClient();
const TODAY = '2090-01-01';
const ids: number[] = [];

async function entry(row: Record<string, unknown>): Promise<number> {
  const { data, error } = await sb.from('calendar_entries').insert(row).select('id').single();
  if (error) throw new Error(`fixture: ${error.message}`);
  ids.push(data.id);
  return data.id;
}

afterAll(async () => {
  if (ids.length) await sb.from('calendar_entries').delete().in('id', ids);
});

describe('calendar surfaces leave dateless posts out', () => {
  it('AdminHomeComingUp_ShowsTheDatedEntry_NotTheDatelessPost', async () => {
    const dated = await entry({ entry_date: '2090-01-02', category: 'Day Activity / Outing', title: 'ZZVITEST dated' });
    const story = await entry({
      entry_date: TODAY,
      category: 'Scout News',
      title: 'ZZVITEST dateless story',
      is_dated: false,
      on_calendar: false
    });
    const shown = (await loadThisWeek(sb, TODAY)).comingUp.map((c) => c.id);
    expect([shown.includes(dated), shown.includes(story)]).toEqual([true, false]);
  });
});
