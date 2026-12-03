import { describe, it, expect, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { getPublishedMeetingNav } from '../src/lib/meetings';

/**
 * Posts admin UX step 6 (decision 10): a Leadership / Planning post can have an agenda, but only troop meetings are
 * the Sunday sequence the public date strip and archive walk through. Test-owned rows only.
 */
const sb = adminClient();
const ids: number[] = [];

async function postWithAgenda(category: string): Promise<number> {
  const { data, error } = await sb
    .from('calendar_entries')
    .insert({ entry_date: '2091-03-04', is_dated: true, on_calendar: true, category, title: `ZZVITEST nav ${category}`, status: 'published', published_at: '2091-01-01T12:00:00Z' })
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  ids.push(data.id);
  const { error: mErr } = await sb.from('meetings').insert({ calendar_entry_id: data.id, title: 'ZZVITEST agenda', status: 'published' });
  if (mErr) throw new Error(mErr.message);
  return data.id as number;
}

afterAll(async () => {
  if (ids.length) await sb.from('calendar_entries').delete().in('id', ids);
});

describe('getPublishedMeetingNav', () => {
  it('ListsTroopMeetings_NotCommitteeAgendas', async () => {
    const troop = await postWithAgenda('Troop Meeting');
    const committee = await postWithAgenda('Leadership / Planning');
    const nav = (await getPublishedMeetingNav()).map((n) => n.entryId);
    expect([nav.includes(troop), nav.includes(committee)]).toEqual([true, false]);
  });
});
