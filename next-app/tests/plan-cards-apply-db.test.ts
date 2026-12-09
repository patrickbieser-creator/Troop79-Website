import { describe, it, expect, afterEach } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { TEST_PREFIX } from './helpers/signup-fixtures';

/**
 * plan_cards_apply (20270123100000): the Board's one write, an operation at a time, under the meeting's seed guard.
 * Test-owned people and a 2095 meeting; the meeting's delete cascades its topics, cards and card scouts.
 */
type Admin = ReturnType<typeof adminClient>;
const created = { people: [] as number[], entries: [] as number[] };

afterEach(async () => {
  const admin = adminClient();
  if (created.entries.length) {
    const { error } = await admin.from('calendar_entries').delete().in('id', created.entries);
    if (error) throw new Error(`fixture cleanup: meeting delete failed: ${error.message}`);
  }
  if (created.people.length) {
    await admin.from('audit_log').delete().in('actor_person_id', created.people);
    const { error } = await admin.from('people').delete().in('id', created.people);
    if (error) throw new Error(`fixture cleanup: people delete failed: ${error.message}`);
  }
  created.people = [];
  created.entries = [];
});

async function makePerson(admin: Admin, label: string): Promise<number> {
  const { data, error } = await admin.from('people').insert({ display_name: `${TEST_PREFIX} PlanApply ${label}` }).select('id').single();
  if (error || !data) throw new Error(`fixture: people insert failed: ${error?.message}`);
  created.people.push(data.id);
  return data.id as number;
}

async function meeting(admin: Admin, cards = true): Promise<number> {
  const { data, error } = await admin.from('calendar_entries').insert({ entry_date: '2095-06-05', category: 'Troop Meeting', title: `Troop Meeting ${TEST_PREFIX}` }).select('id').single();
  if (error || !data) throw new Error(`fixture: meeting insert failed: ${error?.message}`);
  created.entries.push(data.id);
  if (cards) await admin.from('meeting_plan_meta').insert({ calendar_entry_id: data.id, model: 'cards' });
  return data.id as number;
}

const apply = (admin: Admin, entry: number, op: Record<string, unknown>, actor: number | null = null) =>
  admin.rpc('plan_cards_apply', { p_entry: entry, p_actor: actor, p_op: op });

/** key → { cluster, scouts } for the meeting. */
async function plan(admin: Admin, entry: number) {
  const { data } = await admin
    .from('meeting_plan_cards')
    .select('cluster, meeting_topics(topic_key), meeting_plan_card_scouts(person_id)')
    .eq('calendar_entry_id', entry);
  const out: Record<string, { cluster: string | null; scouts: number[] }> = {};
  for (const r of (data ?? []) as unknown as { cluster: string | null; meeting_topics: { topic_key: string }; meeting_plan_card_scouts: { person_id: number }[] }[]) {
    out[r.meeting_topics.topic_key] = { cluster: r.cluster, scouts: r.meeting_plan_card_scouts.map((s) => s.person_id).sort((a, b) => a - b) };
  }
  return out;
}

describe('plan_cards_apply', () => {
  it('SetModel_PutsTheMeetingOnTheCardPlan', async () => {
    const admin = adminClient();
    const entry = await meeting(admin, false);
    await apply(admin, entry, { op: 'set_model', model: 'cards' });
    const { data } = await admin.from('meeting_plan_meta').select('model').eq('calendar_entry_id', entry).single();
    expect(data?.model).toBe('cards');
  });

  it('ACardOp_OnAGroupsMeeting_IsRefused', async () => {
    const admin = adminClient();
    const entry = await meeting(admin, false);
    const { error } = await apply(admin, entry, { op: 'add_card', key: 'tenderfoot-1a', scouts: [] });
    expect(error?.message).toMatch(/card plan/);
  });

  it('AddCard_PutsTheRequirementOnWithItsScouts', async () => {
    const admin = adminClient();
    const [a, b] = [await makePerson(admin, 'A'), await makePerson(admin, 'B')];
    const entry = await meeting(admin);
    await apply(admin, entry, { op: 'add_card', key: 'tenderfoot-1a', scouts: [a, b], cluster: 'C' });
    expect(await plan(admin, entry)).toEqual({ 'tenderfoot-1a': { cluster: 'C', scouts: [a, b] } });
  });

  it('AddCard_ATopLevelMeritBadgeRequirement_IsAccepted', async () => {
    const admin = adminClient();
    const entry = await meeting(admin);
    const { data: mb } = await admin.from('merit_badge_requirements').select('mb_id, code').is('parent_id', null).limit(1).single();
    const { error } = await apply(admin, entry, { op: 'add_card', key: `${mb!.mb_id}-${mb!.code}`, scouts: [] });
    expect(error).toBeNull();
  });

  it('AddCard_AFocusGroupKey_IsRefused', async () => {
    const admin = adminClient();
    const entry = await meeting(admin);
    const { error } = await apply(admin, entry, { op: 'add_card', key: 'fr:tenderfoot', scouts: [] });
    expect(error?.message).toMatch(/requirement the plan can hold/);
  });

  it('MoveScout_TakesThemOffOneCardAndOntoTheOther', async () => {
    const admin = adminClient();
    const a = await makePerson(admin, 'A');
    const entry = await meeting(admin);
    await apply(admin, entry, { op: 'add_card', key: 'tenderfoot-1a', scouts: [a] });
    await apply(admin, entry, { op: 'add_card', key: 'tenderfoot-1b', scouts: [] });
    await apply(admin, entry, { op: 'move_scout', person: a, from: 'tenderfoot-1a', to: 'tenderfoot-1b' });
    const p = await plan(admin, entry);
    expect([p['tenderfoot-1a'].scouts, p['tenderfoot-1b'].scouts]).toEqual([[], [a]]);
  });

  it('AddScout_KeepsThemOnBothCards', async () => {
    const admin = adminClient();
    const a = await makePerson(admin, 'A');
    const entry = await meeting(admin);
    await apply(admin, entry, { op: 'add_card', key: 'tenderfoot-1a', scouts: [a] });
    await apply(admin, entry, { op: 'add_card', key: 'tenderfoot-1b', scouts: [] });
    await apply(admin, entry, { op: 'add_scout', person: a, key: 'tenderfoot-1b' });
    const p = await plan(admin, entry);
    expect([p['tenderfoot-1a'].scouts, p['tenderfoot-1b'].scouts]).toEqual([[a], [a]]);
  });

  it('RemoveScout_TakesThemOffThatCardOnly', async () => {
    const admin = adminClient();
    const a = await makePerson(admin, 'A');
    const entry = await meeting(admin);
    await apply(admin, entry, { op: 'add_card', key: 'tenderfoot-1a', scouts: [a] });
    await apply(admin, entry, { op: 'add_card', key: 'tenderfoot-1b', scouts: [a] });
    await apply(admin, entry, { op: 'remove_scout', person: a, key: 'tenderfoot-1a' });
    const p = await plan(admin, entry);
    expect([p['tenderfoot-1a'].scouts, p['tenderfoot-1b'].scouts]).toEqual([[], [a]]);
  });

  it('SetCluster_TagsSeveralCardsAndClears', async () => {
    const admin = adminClient();
    const entry = await meeting(admin);
    await apply(admin, entry, { op: 'add_card', key: 'tenderfoot-1a', scouts: [] });
    await apply(admin, entry, { op: 'add_card', key: 'tenderfoot-1b', scouts: [] });
    await apply(admin, entry, { op: 'set_cluster', keys: ['tenderfoot-1a', 'tenderfoot-1b'], cluster: 'B' });
    await apply(admin, entry, { op: 'set_cluster', keys: ['tenderfoot-1b'], cluster: null });
    const p = await plan(admin, entry);
    expect([p['tenderfoot-1a'].cluster, p['tenderfoot-1b'].cluster]).toEqual(['B', null]);
  });

  it('SetCluster_M_IsRefused', async () => {
    const admin = adminClient();
    const entry = await meeting(admin);
    const { error } = await apply(admin, entry, { op: 'set_cluster', keys: [], cluster: 'M' });
    expect(error?.message).toMatch(/A to L/);
  });

  it('RemoveCard_TakesItAndItsScoutsOff', async () => {
    const admin = adminClient();
    const a = await makePerson(admin, 'A');
    const entry = await meeting(admin);
    await apply(admin, entry, { op: 'add_card', key: 'tenderfoot-1a', scouts: [a] });
    await apply(admin, entry, { op: 'remove_card', key: 'tenderfoot-1a' });
    expect(await plan(admin, entry)).toEqual({});
  });

  it('RemoveCard_TakesTheTopicItMadeToo', async () => {
    const admin = adminClient();
    const entry = await meeting(admin);
    await apply(admin, entry, { op: 'add_card', key: 'tenderfoot-1a', scouts: [] });
    await apply(admin, entry, { op: 'remove_card', key: 'tenderfoot-1a' });
    const { count } = await admin.from('meeting_topics').select('*', { count: 'exact', head: true }).eq('calendar_entry_id', entry);
    expect(count).toBe(0);
  });

  it('RemoveCard_KeepsATopicPlannerIIISeeded', async () => {
    const admin = adminClient();
    const entry = await meeting(admin);
    await admin.from('meeting_topics').insert({ calendar_entry_id: entry, topic_key: 'tenderfoot-1a', kind: 'rank_req', rank_id: 'tenderfoot', req_code: '1a', seeded_at: new Date().toISOString() });
    await apply(admin, entry, { op: 'add_card', key: 'tenderfoot-1a', scouts: [] });
    await apply(admin, entry, { op: 'remove_card', key: 'tenderfoot-1a' });
    const { count } = await admin.from('meeting_topics').select('*', { count: 'exact', head: true }).eq('calendar_entry_id', entry);
    expect(count).toBe(1);
  });

  it('Label_SetsAndClears', async () => {
    const admin = adminClient();
    const entry = await meeting(admin);
    await apply(admin, entry, { op: 'label', letter: 'A', label: '  Knots  ' });
    const set = (await admin.from('meeting_plan_clusters').select('label').eq('calendar_entry_id', entry)).data;
    await apply(admin, entry, { op: 'label', letter: 'A', label: '' });
    const cleared = (await admin.from('meeting_plan_clusters').select('label').eq('calendar_entry_id', entry)).data;
    expect([set, cleared]).toEqual([[{ label: 'Knots' }], []]);
  });

  it('APastMeeting_IsRefused', async () => {
    const admin = adminClient();
    const { data } = await admin.from('calendar_entries').insert({ entry_date: '2001-06-03', category: 'Troop Meeting', title: `Troop Meeting ${TEST_PREFIX}` }).select('id').single();
    created.entries.push(data!.id);
    const { error } = await apply(admin, data!.id, { op: 'set_model', model: 'cards' });
    expect(error?.message).toMatch(/passed/);
  });

  it('PlannerIII_DeletingATopicACardHolds_IsRefused', async () => {
    const admin = adminClient();
    const entry = await meeting(admin);
    await apply(admin, entry, { op: 'add_card', key: 'tenderfoot-1a', scouts: [] });
    const { error } = await admin.from('meeting_topics').delete().eq('calendar_entry_id', entry).eq('topic_key', 'tenderfoot-1a');
    expect(error?.code).toBe('23503');
  });
});

// The plan of record: "Station rotations untouched: a Stations meeting keeps the III screen."
describe('plan_cards_apply and Stations', () => {
  it('AMeetingRunningStations_CannotMoveToTheCardPlan', async () => {
    const admin = adminClient();
    const entry = await meeting(admin, false);
    await admin.from('meeting_rotations').insert({ calendar_entry_id: entry, stations_on: true });
    const { error } = await apply(admin, entry, { op: 'set_model', model: 'cards' });
    const { count } = await admin.from('meeting_plan_meta').select('*', { count: 'exact', head: true }).eq('calendar_entry_id', entry);
    expect([error?.message, count]).toEqual(['This meeting runs Stations, so it stays on the group plan.', 0]);
  });

  it('AMeetingWithStationsOff_CanMove', async () => {
    const admin = adminClient();
    const entry = await meeting(admin, false);
    await admin.from('meeting_rotations').insert({ calendar_entry_id: entry, stations_on: false });
    const { error } = await apply(admin, entry, { op: 'set_model', model: 'cards' });
    expect(error).toBeNull();
  });
});

// QA (2026-12-08): the reverse order. A card-plan meeting can't turn Stations on (the rotation RPC itself is untouched).
describe('Stations on a card-plan meeting', () => {
  it('TurningStationsOn_IsRefused', async () => {
    const { setStations } = await import('../src/lib/station-rotation-db');
    const admin = adminClient();
    const entry = await meeting(admin, true);
    const res = await setStations(admin, entry, true);
    const { count } = await admin.from('meeting_rotations').select('*', { count: 'exact', head: true }).eq('calendar_entry_id', entry).eq('stations_on', true);
    expect([res, count]).toEqual([{ ok: false, error: 'This meeting is on the card plan, so it can’t run Stations.' }, 0]);
  });
});

// Plan of record (cutover): cards start at the first meeting created after launch; no backfill. The app's create
// paths (new post, calendar import, duplicate) call startNewMeetingsOnCards; a raw insert (fixtures, old rows) stays groups.
describe('startNewMeetingsOnCards', () => {
  const modelOf = async (admin: Admin, entry: number) =>
    ((await admin.from('meeting_plan_meta').select('model').eq('calendar_entry_id', entry).maybeSingle()).data as { model: string } | null)?.model ?? null;

  it('ANewTroopMeeting_StartsOnTheCardPlan', async () => {
    const { startNewMeetingsOnCards } = await import('../src/lib/plan-iv-cards-db');
    const admin = adminClient();
    const entry = await meeting(admin, false);
    await startNewMeetingsOnCards(admin, [entry]);
    expect(await modelOf(admin, entry)).toBe('cards');
  });

  it('ANewPostThatIsNotAMeeting_GetsNoPlanModel', async () => {
    const { startNewMeetingsOnCards } = await import('../src/lib/plan-iv-cards-db');
    const admin = adminClient();
    const { data } = await admin.from('calendar_entries').insert({ entry_date: '2095-06-05', category: 'Campout / Overnight', title: `Campout ${TEST_PREFIX}` }).select('id').single();
    created.entries.push(data!.id);
    await startNewMeetingsOnCards(admin, [data!.id]);
    expect(await modelOf(admin, data!.id)).toBeNull();
  });

  it('AMeetingAlreadyOnGroups_IsLeftAlone', async () => {
    const { startNewMeetingsOnCards } = await import('../src/lib/plan-iv-cards-db');
    const admin = adminClient();
    const entry = await meeting(admin, false);
    await admin.from('meeting_plan_meta').insert({ calendar_entry_id: entry, model: 'groups' });
    await startNewMeetingsOnCards(admin, [entry]);
    expect(await modelOf(admin, entry)).toBe('groups');
  });
});
