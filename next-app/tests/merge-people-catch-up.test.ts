import { describe, it, expect, afterEach } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { TEST_PREFIX } from './helpers/signup-fixtures';

/**
 * merge_people carries station catch-up moves (20270109100000): the loser's moves become the survivor's, a round both
 * had keeps the survivor's, and the survivor becomes whoever set them. Every row is test-owned: own people, own
 * meeting (2095), own topics; the meeting's delete cascades the moves.
 */
type Admin = ReturnType<typeof adminClient>;
const created = { people: [] as number[], entries: [] as number[] };

afterEach(async () => {
  const admin = adminClient();
  if (created.entries.length) await admin.from('calendar_entries').delete().in('id', created.entries);
  if (created.people.length) {
    await admin.from('audit_log').delete().in('actor_person_id', created.people);
    const { error } = await admin.from('people').delete().in('id', created.people);
    if (error) throw new Error(`fixture cleanup: people delete failed: ${error.message}`);
  }
  created.people = [];
  created.entries = [];
});

async function makePerson(admin: Admin, label: string): Promise<number> {
  const { data, error } = await admin.from('people').insert({ display_name: `${TEST_PREFIX} MergeCatchUp ${label}` }).select('id').single();
  if (error || !data) throw new Error(`fixture: people insert failed: ${error?.message}`);
  created.people.push(data.id);
  return data.id as number;
}

/** A 2095 meeting with two focus-group topics; returns the meeting and topic ids. */
async function meeting(admin: Admin) {
  const { data, error } = await admin.from('calendar_entries').insert({ entry_date: '2095-03-06', category: 'Troop Meeting', title: `Troop Meeting ${TEST_PREFIX}` }).select('id').single();
  if (error || !data) throw new Error(`fixture: meeting insert failed: ${error?.message}`);
  created.entries.push(data.id);
  const { data: topics, error: te } = await admin
    .from('meeting_topics')
    .insert([
      { calendar_entry_id: data.id, topic_key: 'fg:990001', kind: 'focus_group', title: 'A' },
      { calendar_entry_id: data.id, topic_key: 'fg:990002', kind: 'focus_group', title: 'B' }
    ])
    .select('id')
    .order('id');
  if (te || !topics) throw new Error(`fixture: topics insert failed: ${te?.message}`);
  return { entry: data.id as number, a: topics[0].id as number, b: topics[1].id as number };
}

async function move(admin: Admin, entry: number, person: number, round: number, topic: number, setBy: number | null = null) {
  const { error } = await admin.from('meeting_catchup_moves').insert({ calendar_entry_id: entry, person_id: person, round_number: round, topic_id: topic, set_by_person_id: setBy });
  if (error) throw new Error(`fixture: move insert failed: ${error.message}`);
}
const movesOf = async (admin: Admin, entry: number, person: number) =>
  ((await admin.from('meeting_catchup_moves').select('round_number, topic_id').eq('calendar_entry_id', entry).eq('person_id', person).order('round_number')).data ?? []).map((r) => [r.round_number, r.topic_id]);
const merge = (admin: Admin, survivor: number, loser: number) => admin.rpc('merge_people', { p_survivor: survivor, p_loser: loser, p_decided_by: 'test:merge-catch-up' });

describe('merge_people and catch-up moves', () => {
  it('LosersMove_BecomesTheSurvivors', async () => {
    const admin = adminClient();
    const survivor = await makePerson(admin, 'Survivor');
    const loser = await makePerson(admin, 'Loser');
    const m = await meeting(admin);
    await move(admin, m.entry, loser, 1, m.a);
    await merge(admin, survivor, loser);
    expect(await movesOf(admin, m.entry, survivor)).toEqual([[1, m.a]]);
  });

  it('ARoundBothHad_KeepsTheSurvivors', async () => {
    const admin = adminClient();
    const survivor = await makePerson(admin, 'Survivor');
    const loser = await makePerson(admin, 'Loser');
    const m = await meeting(admin);
    await move(admin, m.entry, survivor, 1, m.a);
    await move(admin, m.entry, loser, 1, m.b);
    await merge(admin, survivor, loser);
    expect([await movesOf(admin, m.entry, survivor), await movesOf(admin, m.entry, loser)]).toEqual([[[1, m.a]], []]);
  });

  it('SetBy_TheLoser_BecomesTheSurvivor', async () => {
    const admin = adminClient();
    const survivor = await makePerson(admin, 'Survivor');
    const loser = await makePerson(admin, 'Loser');
    const scout = await makePerson(admin, 'Scout');
    const m = await meeting(admin);
    await move(admin, m.entry, scout, 1, m.a, loser);
    await merge(admin, survivor, loser);
    const { data } = await admin.from('meeting_catchup_moves').select('set_by_person_id').eq('calendar_entry_id', m.entry).eq('person_id', scout).single();
    expect(data!.set_by_person_id).toBe(survivor);
  });
});
