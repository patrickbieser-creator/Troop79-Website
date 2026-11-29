import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { TEST_PREFIX } from './helpers/signup-fixtures';

/**
 * Station catch-up rounds (Plans/Station-Catch-Up-Rounds.md): the planning team sets how many rounds a Stations night
 * runs (null = full); an editor puts a scout at a station for a round, or hands them back to balancing. A new primary
 * place clears catch-up moves. Real local database; the admin actor is mocked. Fixture meetings are dated 2096.
 */
const sb = adminClient();
const state = vi.hoisted(() => ({
  actor: null as null | { personId: number; subjectKind: 'adult' | 'scout'; capabilities: Set<string> }
}));
vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  return { createAdminClient: () => make() };
});
vi.mock('@/lib/admin-actor', () => ({ resolveAdminActor: async () => state.actor }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), updateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock('@/lib/dates', async (orig) => ({ ...(await orig<typeof import('../src/lib/dates')>()), centralToday: () => '2096-01-20' }));

const tw = () => import('../src/app/(public)/planner/this-week-actions');
const db = () => import('../src/lib/station-rotation-db');

const people: number[] = [];
const scoutIds: string[] = [];
const sets: number[] = [];
let meeting = 0;
let seeder = 0;
let young = 0;
let safety = 0;
let terms = 0;
let ropes = 0;

async function person(label: string): Promise<number> {
  const { data, error } = await sb.from('people').insert({ display_name: `${TEST_PREFIX} PCU ${label}`, first_name: `${TEST_PREFIX} PCU`, last_name: label }).select('id').single();
  if (error) throw new Error(error.message);
  people.push(data!.id);
  return data!.id as number;
}
async function makeSet(name: string, items: string[]): Promise<number> {
  const { data, error } = await sb.rpc('focus_set_save', { p_actor: seeder, p_set: null, p_name: `${TEST_PREFIX} ${name}`, p_labels: ['vitest'], p_items: items });
  if (error) throw new Error(error.message);
  sets.push(Number(data));
  return Number(data);
}

beforeAll(async () => {
  const { data, error } = await sb.from('calendar_entries').insert({ entry_date: '2096-02-05', category: 'Troop Meeting', title: `Troop Meeting ${TEST_PREFIX}` }).select('id').single();
  if (error) throw new Error(error.message);
  meeting = data!.id as number;
  seeder = await person('Seeder');
  young = await person('Young');
  const id = `vitest-pcu-${young}`;
  const { error: se } = await sb.from('scouts').insert({ id, first_name: `${TEST_PREFIX} PCU`, last_name: 'Young', display_name: `${TEST_PREFIX} PCU Young`, person_id: young, active: true, current_rank: null });
  if (se) throw new Error(se.message);
  scoutIds.push(id);
  safety = await makeSet('Catch-up Safety', ['climbing-1']);
  terms = await makeSet('Catch-up Terms', ['climbing-4']);
  ropes = await makeSet('Catch-up Ropes', ['climbing-7']);
});

const asPlanner = () => (state.actor = { personId: seeder, subjectKind: 'adult', capabilities: new Set(['meeting_planner.seed', 'meeting_planner.edit']) });
const asViewer = () => (state.actor = { personId: seeder, subjectKind: 'adult', capabilities: new Set(['meeting_planner.view']) });

/** The three sets on the night, Stations on. */
async function stationsOn() {
  asPlanner();
  for (const setId of [safety, terms, ropes]) {
    const res = await (await tw()).twAddFocusSetAction({ entryId: meeting, setId });
    if (!res.ok) throw new Error(res.error);
  }
  const on = await (await tw()).twSetStationsAction({ entryId: meeting, on: true });
  if (!on.ok) throw new Error(on.error);
}
const roundsNow = async () => (await (await db()).loadRotation(sb, meeting)).rounds ?? null;
const movesNow = async () => [...((await (await db()).loadCatchUpMoves(sb, meeting)).get(young) ?? new Map())];

afterEach(async () => {
  for (const t of ['meeting_catchup_moves', 'meeting_scout_roles', 'meeting_rotation_stations', 'meeting_rotations', 'meeting_topics']) await sb.from(t).delete().eq('calendar_entry_id', meeting);
  state.actor = null;
});

afterAll(async () => {
  if (sets.length) await sb.from('focus_sets').delete().in('id', sets);
  await sb.from('calendar_entries').delete().eq('id', meeting);
  await sb.from('scouts').delete().in('id', scoutIds);
  await sb.from('people').delete().in('id', people);
});

describe('rounds', () => {
  it('Planner_SetsOneRound_AndItIsReadBack', async () => {
    await stationsOn();
    await (await tw()).twSetRoundsAction({ entryId: meeting, rounds: 1 });
    expect(await roundsNow()).toBe(1);
  });

  it('Planner_ClearsRounds_BackToTheFullRotation', async () => {
    await stationsOn();
    await (await tw()).twSetRoundsAction({ entryId: meeting, rounds: 1 });
    await (await tw()).twSetRoundsAction({ entryId: meeting, rounds: null });
    expect(await roundsNow()).toBeNull();
  });

  it('Rounds_MoreThanTheStationCount_AreRefused', async () => {
    await stationsOn();
    const res = await (await tw()).twSetRoundsAction({ entryId: meeting, rounds: 4 });
    expect(res).toEqual({ ok: false, error: 'Rounds must be between 1 and the number of stations.' });
  });

  it('Viewer_CannotSetRounds', async () => {
    await stationsOn();
    asViewer();
    await (await tw()).twSetRoundsAction({ entryId: meeting, rounds: 1 });
    expect(await roundsNow()).toBeNull();
  });

  it('NoStationsYet_RoundsAreStoredWithoutTurningStationsOn', async () => {
    asPlanner();
    const res = await (await tw()).twSetRoundsAction({ entryId: meeting, rounds: 1 });
    expect([res.ok, (await (await db()).loadRotation(sb, meeting)).on]).toEqual([true, false]);
  });
});

describe('catch-up moves', () => {
  it('Editor_PutsAScoutAtAStationForRoundOne', async () => {
    await stationsOn();
    await (await tw()).twCatchUpMoveAction({ entryId: meeting, personId: young, round: 1, key: `fg:${terms}` });
    expect(await movesNow()).toEqual([[1, `fg:${terms}`]]);
  });

  it('SameStationInAnotherRound_MovesThere', async () => {
    await stationsOn();
    await (await tw()).twCatchUpMoveAction({ entryId: meeting, personId: young, round: 1, key: `fg:${terms}` });
    await (await tw()).twCatchUpMoveAction({ entryId: meeting, personId: young, round: 2, key: `fg:${terms}` });
    expect(await movesNow()).toEqual([[2, `fg:${terms}`]]);
  });

  it('RoundNull_HandsEveryRoundBackToBalancing', async () => {
    await stationsOn();
    await (await tw()).twCatchUpMoveAction({ entryId: meeting, personId: young, round: 1, key: `fg:${terms}` });
    await (await tw()).twCatchUpMoveAction({ entryId: meeting, personId: young, round: null, key: null });
    expect(await movesNow()).toEqual([]);
  });

  it('AFocusSetThatIsNotAStation_IsRefused', async () => {
    await stationsOn();
    const res = await (await tw()).twCatchUpMoveAction({ entryId: meeting, personId: young, round: 1, key: 'fg:999999999' });
    expect(res).toEqual({ ok: false, error: 'That isn’t a station on this meeting.' });
  });

  it('AMove_ClearsTheirHandRole', async () => {
    await stationsOn();
    await (await tw()).twSetRoleAction({ entryId: meeting, personId: young, role: 'teach' });
    await (await tw()).twCatchUpMoveAction({ entryId: meeting, personId: young, round: 1, key: `fg:${safety}` });
    expect((await sb.from('meeting_scout_roles').select('role').eq('calendar_entry_id', meeting).eq('person_id', young)).data).toEqual([]);
  });

  it('ANewPrimaryPlace_ClearsCatchUpMoves', async () => {
    await stationsOn();
    await (await tw()).twCatchUpMoveAction({ entryId: meeting, personId: young, round: 1, key: `fg:${ropes}` });
    await (await tw()).twSetRoleAction({ entryId: meeting, personId: young, role: 'teach' });
    expect(await movesNow()).toEqual([]);
  });

  it('Viewer_CannotMove', async () => {
    await stationsOn();
    asViewer();
    await (await tw()).twCatchUpMoveAction({ entryId: meeting, personId: young, round: 1, key: `fg:${terms}` });
    expect(await movesNow()).toEqual([]);
  });
});

describe('the board stamp', () => {
  it('ACatchUpMove_ChangesTheBoardStamp', async () => {
    await stationsOn();
    const before = (await sb.rpc('meeting_board_stamp', { p_entry: meeting })).data;
    await (await tw()).twCatchUpMoveAction({ entryId: meeting, personId: young, round: 1, key: `fg:${terms}` });
    expect((await sb.rpc('meeting_board_stamp', { p_entry: meeting })).data).not.toBe(before);
  });
});
