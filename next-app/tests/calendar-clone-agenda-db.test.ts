import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/require-capability', () => ({
  requireCapability: async () => ({ personId: null, label: 'ZZVitest' })
}));
vi.mock('@/lib/audit', () => ({ recordAudit: vi.fn() }));
vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  return { createAdminClient: () => make() };
});

import { cloneCalendarEntry, importCalendarEntries } from '../src/app/admin/(workspace)/calendar/actions';

/**
 * Clone carries the agenda layer (2026-12-01 bug). The agenda insert still sent
 * `meetings.meeting_date`, which migration 20260830220000 dropped. So every
 * clone of an entry with an agenda reported "these did not come across: agenda"
 * and left the copy without one. Test-owned fixtures only (ZZVITEST prefix).
 */

const admin = adminClient();
const FIXTURE = `ZZVITEST CloneAgenda ${process.pid}`;
const entryIds: number[] = [];

let sourceId = 0;

beforeAll(async () => {
  await admin.from('calendar_categories').insert({
    label: FIXTURE,
    color: '#556677',
    sort_order: 9993,
    template: 'meeting'
  });
  const { data: entry, error: eErr } = await admin
    .from('calendar_entries')
    .insert({ entry_date: '2027-10-03', category: FIXTURE, title: `${FIXTURE} source` })
    .select('id')
    .single();
  if (eErr || !entry) throw new Error(eErr?.message);
  sourceId = entry.id as number;
  entryIds.push(sourceId);

  const { data: meeting, error: mErr } = await admin
    .from('meetings')
    .insert({ calendar_entry_id: sourceId, status: 'published', uniform: 'Class A' })
    .select('id')
    .single();
  if (mErr || !meeting) throw new Error(mErr?.message);
  const { error: sErr } = await admin.from('meeting_sessions').insert({
    meeting_id: meeting.id,
    section: 'agenda',
    sort_order: 1,
    title: `${FIXTURE} knots`,
    leader_name: 'Someone Specific'
  });
  if (sErr) throw new Error(sErr.message);
});

afterAll(async () => {
  // Deleting the entries cascades their agendas and sessions.
  await admin.from('calendar_entries').delete().in('id', entryIds);
  await admin.from('calendar_categories').delete().eq('label', FIXTURE);
});

describe('cloneCalendarEntry', () => {
  it('Leader_CanCloneAnEntry_AndItsAgendaComesAcrossAsADraftWithPeopleCleared', async () => {
    const fd = new FormData();
    fd.set('source_id', String(sourceId));
    fd.set('entry_date', '2027-10-10');
    const res = await cloneCalendarEntry(fd);
    if (res.id) entryIds.push(res.id);

    const { data: copy } = await admin
      .from('meetings')
      .select('status, uniform, meeting_sessions(title, leader_name)')
      .eq('calendar_entry_id', res.id ?? -1)
      .maybeSingle();

    expect({ error: res.error, copy }).toEqual({
      error: undefined,
      copy: {
        status: 'draft',
        uniform: 'Class A',
        meeting_sessions: [{ title: `${FIXTURE} knots`, leader_name: null }]
      }
    });
  });

  // Posts Phase 1: a clone is a new post. It gets its own web address and is never born archived.
  it('Leader_CloneGetsItsOwnSlug_AndIsNotArchived', async () => {
    await admin.from('calendar_entries').update({ archived_at: '2027-11-01T12:00:00Z', archived_by: 'ZZVitest' }).eq('id', sourceId);
    const fd = new FormData();
    fd.set('source_id', String(sourceId));
    fd.set('entry_date', '2027-10-17');
    const res = await cloneCalendarEntry(fd);
    if (res.id) entryIds.push(res.id);

    const { data } = await admin.from('calendar_entries').select('id, slug, archived_at').in('id', [sourceId, res.id ?? -1]);
    const src = data?.find((r) => r.id === sourceId);
    const copy = data?.find((r) => r.id === res.id);
    expect({ error: res.error, ownSlug: !!copy && copy.slug !== src?.slug, archived: copy?.archived_at ?? null }).toEqual({
      error: undefined,
      ownSlug: true,
      archived: null
    });
  });
});

// Meeting Plan IV's cutover: a troop meeting made by Duplicate is a new meeting, so it starts on the card plan.
describe('cloning a troop meeting', () => {
  it('TheCopy_StartsOnTheCardPlan', async () => {
    const { data: src } = await admin.from('calendar_entries').insert({ entry_date: '2027-10-03', category: 'Troop Meeting', title: `${FIXTURE} meeting` }).select('id').single();
    entryIds.push(src!.id as number);
    const fd = new FormData();
    fd.set('source_id', String(src!.id));
    fd.set('entry_date', '2027-10-24');
    const res = await cloneCalendarEntry(fd);
    if (res.id) entryIds.push(res.id);
    const { data } = await admin.from('meeting_plan_meta').select('model').eq('calendar_entry_id', res.id ?? -1).maybeSingle();
    expect(data?.model).toBe('cards');
  });
});

describe('importing troop meetings', () => {
  it('AnImportedMeeting_StartsOnTheCardPlan_ACampoutGetsNoModel', async () => {
    const row = (category: string, title: string) => ({ entry_date: '2027-10-31', end_date: null, start_time: null, end_time: null, category, title, description: null, location: null });
    const res = await importCalendarEntries([row('Troop Meeting', `${FIXTURE} imported meeting`), row('Campout / Overnight', `${FIXTURE} imported campout`)], []);
    const { data: made } = await admin.from('calendar_entries').select('id, category').like('title', `${FIXTURE} imported %`);
    for (const m of made ?? []) entryIds.push(m.id as number);
    const { data: meta } = await admin.from('meeting_plan_meta').select('calendar_entry_id, model').in('calendar_entry_id', (made ?? []).map((m) => m.id));
    const byCat = Object.fromEntries((made ?? []).map((m) => [m.category, meta?.find((x) => x.calendar_entry_id === m.id)?.model ?? null]));
    expect([res.ok, byCat]).toEqual([true, { 'Troop Meeting': 'cards', 'Campout / Overnight': null }]);
  });
});
