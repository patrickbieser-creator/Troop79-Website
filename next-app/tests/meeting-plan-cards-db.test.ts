import { describe, it, expect, afterEach } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { TEST_PREFIX } from './helpers/signup-fixtures';

/**
 * Meeting Plan IV P0 schema (20270122100000_meeting_plan_cards): cards, the scouts on them, cluster labels, and the
 * per-meeting model switch. Every row is test-owned: own people, own meeting (2095); deleting the meeting cascades.
 * RLS / no-grants and the 1900 floors are covered by the catalog census tests (rls-every-table, date-floor-db).
 */
type Admin = ReturnType<typeof adminClient>;
/** Postgres error codes: a refusal must come from the constraint under test, not a broken fixture. */
const CHECK = '23514', UNIQUE = '23505', FK = '23503';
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
  const { data, error } = await admin.from('people').insert({ display_name: `${TEST_PREFIX} PlanCards ${label}` }).select('id').single();
  if (error || !data) throw new Error(`fixture: people insert failed: ${error?.message}`);
  created.people.push(data.id);
  return data.id as number;
}

/** A 2095 meeting with two rank-requirement topics. */
async function meeting(admin: Admin, day = '2095-04-03') {
  const { data, error } = await admin.from('calendar_entries').insert({ entry_date: day, category: 'Troop Meeting', title: `Troop Meeting ${TEST_PREFIX}` }).select('id').single();
  if (error || !data) throw new Error(`fixture: meeting insert failed: ${error?.message}`);
  created.entries.push(data.id);
  const { data: topics, error: te } = await admin
    .from('meeting_topics')
    .insert([
      { calendar_entry_id: data.id, topic_key: 'tenderfoot-1a', kind: 'rank_req', rank_id: 'tenderfoot', req_code: '1a' },
      { calendar_entry_id: data.id, topic_key: 'tenderfoot-1b', kind: 'rank_req', rank_id: 'tenderfoot', req_code: '1b' }
    ])
    .select('id')
    .order('id');
  if (te || !topics) throw new Error(`fixture: topics insert failed: ${te?.message}`);
  return { entry: data.id as number, a: topics[0].id as number, b: topics[1].id as number };
}

async function addCard(admin: Admin, entry: number, topic: number, cluster: string | null = null) {
  return admin.from('meeting_plan_cards').insert({ calendar_entry_id: entry, topic_id: topic, cluster }).select('id').single();
}
async function cardId(admin: Admin, entry: number, topic: number, cluster: string | null = null): Promise<number> {
  const { data, error } = await addCard(admin, entry, topic, cluster);
  if (error || !data) throw new Error(`fixture: card insert failed: ${error?.message}`);
  return data.id as number;
}
const putOn = (admin: Admin, entry: number, card: number, person: number, setBy: number | null = null) =>
  admin.from('meeting_plan_card_scouts').insert({ calendar_entry_id: entry, card_id: card, person_id: person, set_by_person_id: setBy });

describe('meeting_plan_cards', () => {
  it('ClusterL_IsAccepted', async () => {
    const admin = adminClient();
    const m = await meeting(admin);
    expect((await addCard(admin, m.entry, m.a, 'L')).error).toBeNull();
  });

  it('ClusterM_IsRefused', async () => {
    const admin = adminClient();
    const m = await meeting(admin);
    expect((await addCard(admin, m.entry, m.a, 'M')).error?.code).toBe(CHECK);
  });

  it('TheSameRequirementTwice_IsRefused', async () => {
    const admin = adminClient();
    const m = await meeting(admin);
    await cardId(admin, m.entry, m.a);
    expect((await addCard(admin, m.entry, m.a)).error?.code).toBe(UNIQUE);
  });

  it('ATopicFromAnotherMeeting_IsRefused', async () => {
    const admin = adminClient();
    const m = await meeting(admin);
    const other = await meeting(admin, '2095-04-10');
    expect((await addCard(admin, m.entry, other.a)).error?.code).toBe(FK);
  });
});

describe('meeting_plan_card_scouts', () => {
  it('AScout_CanBeOnTwoCards', async () => {
    const admin = adminClient();
    const scout = await makePerson(admin, 'Scout');
    const m = await meeting(admin);
    const c1 = await cardId(admin, m.entry, m.a);
    const c2 = await cardId(admin, m.entry, m.b);
    const results = [await putOn(admin, m.entry, c1, scout), await putOn(admin, m.entry, c2, scout)];
    expect(results.map((r) => r.error)).toEqual([null, null]);
  });

  it('TheSameScoutTwiceOnACard_IsRefused', async () => {
    const admin = adminClient();
    const scout = await makePerson(admin, 'Scout');
    const m = await meeting(admin);
    const c1 = await cardId(admin, m.entry, m.a);
    const first = await putOn(admin, m.entry, c1, scout);
    expect([first.error, (await putOn(admin, m.entry, c1, scout)).error?.code]).toEqual([null, UNIQUE]);
  });

  it('ACardFromAnotherMeeting_IsRefused', async () => {
    const admin = adminClient();
    const scout = await makePerson(admin, 'Scout');
    const m = await meeting(admin);
    const other = await meeting(admin, '2095-04-10');
    const c = await cardId(admin, other.entry, other.a);
    expect((await putOn(admin, m.entry, c, scout)).error?.code).toBe(FK);
  });

  it('RemovingACard_RemovesItsScouts', async () => {
    const admin = adminClient();
    const scout = await makePerson(admin, 'Scout');
    const m = await meeting(admin);
    const c1 = await cardId(admin, m.entry, m.a);
    await putOn(admin, m.entry, c1, scout);
    await admin.from('meeting_plan_cards').delete().eq('id', c1);
    const { count } = await admin.from('meeting_plan_card_scouts').select('*', { count: 'exact', head: true }).eq('card_id', c1);
    expect(count).toBe(0);
  });
});

describe('meeting_plan_clusters and meeting_plan_meta', () => {
  it('AClusterLabel_LongerThan24_IsRefused', async () => {
    const admin = adminClient();
    const m = await meeting(admin);
    const { error } = await admin.from('meeting_plan_clusters').insert({ calendar_entry_id: m.entry, letter: 'A', label: 'x'.repeat(25) });
    expect(error?.code).toBe(CHECK);
  });

  it('AnUnknownModel_IsRefused', async () => {
    const admin = adminClient();
    const m = await meeting(admin);
    const { error } = await admin.from('meeting_plan_meta').insert({ calendar_entry_id: m.entry, model: 'grid' });
    expect(error?.code).toBe(CHECK);
  });
});

describe('meeting_board_stamp', () => {
  it('PuttingAScoutOnACard_ChangesTheStamp', async () => {
    const admin = adminClient();
    const scout = await makePerson(admin, 'Scout');
    const m = await meeting(admin);
    const c1 = await cardId(admin, m.entry, m.a);
    const before = (await admin.rpc('meeting_board_stamp', { p_entry: m.entry })).data;
    await putOn(admin, m.entry, c1, scout);
    const after = (await admin.rpc('meeting_board_stamp', { p_entry: m.entry })).data;
    expect(after).not.toBe(before);
  });

  it('RetaggingACard_ChangesTheStamp', async () => {
    const admin = adminClient();
    const m = await meeting(admin);
    const c1 = await cardId(admin, m.entry, m.a, 'A');
    const before = (await admin.rpc('meeting_board_stamp', { p_entry: m.entry })).data;
    await admin.from('meeting_plan_cards').update({ cluster: 'B' }).eq('id', c1);
    const after = (await admin.rpc('meeting_board_stamp', { p_entry: m.entry })).data;
    expect(after).not.toBe(before);
  });
});

describe('merge_people and plan cards', () => {
  const merge = (admin: Admin, survivor: number, loser: number) => admin.rpc('merge_people', { p_survivor: survivor, p_loser: loser, p_decided_by: 'test:merge-plan-cards' });
  const cardsOf = async (admin: Admin, person: number, entry: number) =>
    ((await admin.from('meeting_plan_card_scouts').select('card_id').eq('calendar_entry_id', entry).eq('person_id', person).order('card_id')).data ?? []).map((r) => r.card_id);

  it('TheLosersCards_BecomeTheSurvivors_ACardBothHadKeepsOneRow', async () => {
    const admin = adminClient();
    const survivor = await makePerson(admin, 'Survivor');
    const loser = await makePerson(admin, 'Loser');
    const m = await meeting(admin);
    const c1 = await cardId(admin, m.entry, m.a);
    const c2 = await cardId(admin, m.entry, m.b);
    await putOn(admin, m.entry, c1, survivor);
    await putOn(admin, m.entry, c1, loser);
    await putOn(admin, m.entry, c2, loser);
    const { error } = await merge(admin, survivor, loser);
    expect([error, await cardsOf(admin, survivor, m.entry), await cardsOf(admin, loser, m.entry)]).toEqual([null, [c1, c2], []]);
  });

  it('SetByAndAddedBy_TheLoser_BecomeTheSurvivor', async () => {
    const admin = adminClient();
    const survivor = await makePerson(admin, 'Survivor');
    const loser = await makePerson(admin, 'Loser');
    const scout = await makePerson(admin, 'Scout');
    const m = await meeting(admin);
    const { data: c } = await admin.from('meeting_plan_cards').insert({ calendar_entry_id: m.entry, topic_id: m.a, added_by_person_id: loser }).select('id').single();
    await putOn(admin, m.entry, c!.id, scout, loser);
    await admin.from('meeting_plan_clusters').insert({ calendar_entry_id: m.entry, letter: 'A', label: 'Knots', updated_by_person_id: loser });
    await admin.from('meeting_plan_meta').insert({ calendar_entry_id: m.entry, model: 'cards', set_by_person_id: loser });
    await merge(admin, survivor, loser);
    const ids = [
      (await admin.from('meeting_plan_cards').select('added_by_person_id').eq('id', c!.id).single()).data!.added_by_person_id,
      (await admin.from('meeting_plan_card_scouts').select('set_by_person_id').eq('card_id', c!.id).single()).data!.set_by_person_id,
      (await admin.from('meeting_plan_clusters').select('updated_by_person_id').eq('calendar_entry_id', m.entry).single()).data!.updated_by_person_id,
      (await admin.from('meeting_plan_meta').select('set_by_person_id').eq('calendar_entry_id', m.entry).single()).data!.set_by_person_id
    ];
    expect(ids).toEqual([survivor, survivor, survivor, survivor]);
  });
});
