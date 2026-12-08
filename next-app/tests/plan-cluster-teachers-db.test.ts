import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { TEST_PREFIX } from './helpers/signup-fixtures';

/**
 * Meeting Plan IV P2: a teacher per cluster. The cluster is a meeting_topics row 'cl:A' (kind plan_cluster) made on
 * first use, only on a meeting on the card plan; taking the last teacher off drops it. Real local database, mocked
 * actor, a 2098 meeting (today is mocked to 2098-01-20). The teacher is an active scout (a Junior Leader-kind teacher).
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
vi.mock('@/lib/dates', async (orig) => ({ ...(await orig<typeof import('../src/lib/dates')>()), centralToday: () => '2098-01-20' }));

const actions = () => import('../src/app/(public)/planner/plan-iv-actions');

const people: number[] = [];
const scoutIds: string[] = [];
let meeting = 0;
let planner = 0;
let teacher = 0;

async function person(label: string): Promise<number> {
  const { data, error } = await sb.from('people').insert({ display_name: `${TEST_PREFIX} PCT ${label}` }).select('id').single();
  if (error) throw new Error(error.message);
  people.push(data!.id);
  return data!.id as number;
}

beforeAll(async () => {
  const { data, error } = await sb.from('calendar_entries').insert({ entry_date: '2098-02-01', category: 'Troop Meeting', title: `Troop Meeting ${TEST_PREFIX}` }).select('id').single();
  if (error) throw new Error(error.message);
  meeting = data!.id as number;
  planner = await person('Planner');
  teacher = await person('Teacher');
  const id = `vitest-pct-${teacher}`;
  const { error: se } = await sb.from('scouts').insert({ id, first_name: TEST_PREFIX, last_name: 'Teacher', display_name: `${TEST_PREFIX} PCT Teacher`, person_id: teacher, active: true, current_rank: 'star' });
  if (se) throw new Error(se.message);
  scoutIds.push(id);
});

const as = (...rights: string[]) => (state.actor = { personId: planner, subjectKind: 'adult', capabilities: new Set(rights.map((r) => `meeting_planner.${r}`)) });
const onCards = async () => {
  as('seed', 'edit');
  await (await actions()).planOpAction({ entryId: meeting, op: { op: 'set_model', model: 'cards' } });
};
const set = async (letter: string, on: boolean) => (await actions()).planClusterTeacherAction({ entryId: meeting, letter, personId: teacher, on });
const clusterTopics = async () => ((await sb.from('meeting_topics').select('topic_key').eq('calendar_entry_id', meeting).eq('kind', 'plan_cluster')).data ?? []).map((r) => r.topic_key as string);

afterEach(async () => {
  await sb.from('meeting_topic_teachers').delete().eq('calendar_entry_id', meeting);
  await sb.from('meeting_plan_cards').delete().eq('calendar_entry_id', meeting);
  await sb.from('meeting_topics').delete().eq('calendar_entry_id', meeting);
  await sb.from('meeting_plan_meta').delete().eq('calendar_entry_id', meeting);
  state.actor = null;
});

afterAll(async () => {
  await sb.from('calendar_entries').delete().eq('id', meeting);
  await sb.from('scouts').delete().in('id', scoutIds);
  await sb.from('people').delete().in('id', people);
});

describe('planClusterTeacherAction', () => {
  it('AnEditor_PutsATeacherOnClusterA', async () => {
    await onCards();
    as('edit');
    const res = await set('A', true);
    expect([res.ok, await clusterTopics()]).toEqual([true, ['cl:A']]);
  });

  it('TakingTheLastTeacherOff_DropsTheClusterTopic', async () => {
    await onCards();
    as('edit');
    await set('B', true);
    await set('B', false);
    expect(await clusterTopics()).toEqual([]);
  });

  it('AGroupPlanMeeting_HasNoClusters', async () => {
    as('edit');
    const res = await set('A', true);
    expect([res.ok, await clusterTopics()]).toEqual([false, []]);
  });

  it('AViewer_CannotSetATeacher', async () => {
    await onCards();
    as('view');
    const res = await set('A', true);
    expect([res.ok, await clusterTopics()]).toEqual([false, []]);
  });

  it('LetterM_IsMalformed', async () => {
    as('edit');
    expect((await set('M', true)).ok).toBe(false);
  });

  it('AClusterTopicRow_MustBeShapedLikeOne', async () => {
    const { error } = await sb.from('meeting_topics').insert({ calendar_entry_id: meeting, topic_key: 'cl:Z', kind: 'plan_cluster' });
    expect(error?.code).toBe('23514');
  });
});
