import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { TEST_PREFIX } from './helpers/signup-fixtures';
import { parsePlanOp, planOpRight } from '../src/lib/plan-iv-db';

/**
 * Meeting Plan IV P1: the Board's server actions (planner/plan-iv-actions). Moving scouts needs Edit; cards, clusters
 * and the switch need Seed (the planning team); a viewer changes nothing. Real local database, mocked actor, a 2098
 * meeting the planner offers (today is mocked to 2098-01-20).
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
let meeting = 0;
let planner = 0;
let scout = 0;

async function person(label: string): Promise<number> {
  const { data, error } = await sb.from('people').insert({ display_name: `${TEST_PREFIX} PIV ${label}` }).select('id').single();
  if (error) throw new Error(error.message);
  people.push(data!.id);
  return data!.id as number;
}

beforeAll(async () => {
  const { data, error } = await sb.from('calendar_entries').insert({ entry_date: '2098-02-01', category: 'Troop Meeting', title: `Troop Meeting ${TEST_PREFIX}` }).select('id').single();
  if (error) throw new Error(error.message);
  meeting = data!.id as number;
  planner = await person('Planner');
  scout = await person('Scout');
});

const as = (...rights: string[]) => (state.actor = { personId: planner, subjectKind: 'adult', capabilities: new Set(rights.map((r) => `meeting_planner.${r}`)) });
const keysOn = async () =>
  ((await sb.from('meeting_plan_cards').select('meeting_topics(topic_key)').eq('calendar_entry_id', meeting)).data ?? []).map((r) => (r as unknown as { meeting_topics: { topic_key: string } }).meeting_topics.topic_key).sort();
const op = async (o: Record<string, unknown>) => (await actions()).planOpAction({ entryId: meeting, op: o });

afterEach(async () => {
  await sb.from('meeting_plan_cards').delete().eq('calendar_entry_id', meeting);
  await sb.from('meeting_plan_meta').delete().eq('calendar_entry_id', meeting);
  state.actor = null;
});

afterAll(async () => {
  await sb.from('meeting_topics').delete().eq('calendar_entry_id', meeting);
  await sb.from('calendar_entries').delete().eq('id', meeting);
  await sb.from('people').delete().in('id', people);
});

describe('planOpAction', () => {
  it('ThePlanningTeam_SwitchesAMeetingToCardsAndAddsACard', async () => {
    as('seed');
    await op({ op: 'set_model', model: 'cards' });
    const res = await op({ op: 'add_card', key: 'tenderfoot-1a', scouts: [scout] });
    expect([res.ok, await keysOn()]).toEqual([true, ['tenderfoot-1a']]);
  });

  it('AnEditor_MovesAScout', async () => {
    as('seed', 'edit');
    await op({ op: 'set_model', model: 'cards' });
    await op({ op: 'add_card', key: 'tenderfoot-1a', scouts: [scout] });
    await op({ op: 'add_card', key: 'tenderfoot-1b', scouts: [] });
    as('edit');
    const res = await op({ op: 'move_scout', person: scout, from: 'tenderfoot-1a', to: 'tenderfoot-1b' });
    const { data } = await sb.from('meeting_plan_card_scouts').select('meeting_plan_cards(meeting_topics(topic_key))').eq('calendar_entry_id', meeting).eq('person_id', scout);
    expect([res.ok, (data ?? []).length]).toEqual([true, 1]);
  });

  it('AnEditorWithoutSeed_CannotAddACard', async () => {
    as('seed');
    await op({ op: 'set_model', model: 'cards' });
    as('edit');
    const res = await op({ op: 'add_card', key: 'tenderfoot-1a', scouts: [] });
    expect([res.ok, await keysOn()]).toEqual([false, []]);
  });

  it('AViewer_ChangesNothing', async () => {
    as('view');
    const res = await op({ op: 'set_model', model: 'cards' });
    const { count } = await sb.from('meeting_plan_meta').select('*', { count: 'exact', head: true }).eq('calendar_entry_id', meeting);
    expect([res.ok, count]).toEqual([false, 0]);
  });

  it('AMalformedOp_IsRefused', async () => {
    as('seed', 'edit');
    expect((await op({ op: 'add_card', key: 'fr:tenderfoot', scouts: [] })).ok).toBe(false);
  });

  it('ACardOp_BeforeTheSwitch_SaysSo', async () => {
    as('seed');
    const res = await op({ op: 'add_card', key: 'tenderfoot-1a', scouts: [] });
    expect(res.ok ? '' : res.error).toMatch(/card plan/);
  });
});

describe('planStartFromSuggestionsAction', () => {
  it('APlanWithCards_IsNotStartedAgain', async () => {
    as('seed');
    await op({ op: 'set_model', model: 'cards' });
    await op({ op: 'add_card', key: 'tenderfoot-1a', scouts: [] });
    const res = await (await actions()).planStartFromSuggestionsAction({ entryId: meeting });
    expect(res.ok ? '' : res.error).toMatch(/already has requirements/);
  });
});

describe('parsePlanOp', () => {
  it('AClusterLetterM_IsMalformed', () => {
    expect(parsePlanOp({ op: 'set_cluster', keys: ['tenderfoot-1a'], cluster: 'M' })).toBeNull();
  });

  it('AFractionalPersonId_IsMalformed', () => {
    expect(parsePlanOp({ op: 'add_scout', key: 'tenderfoot-1a', person: 1.5 })).toBeNull();
  });

  it('AnUnknownOp_IsMalformed', () => {
    expect(parsePlanOp({ op: 'drop_table' })).toBeNull();
  });

  it('MovingScouts_NeedsEdit_EverythingElseSeed', () => {
    const ops = [{ op: 'move_scout', person: 1, from: 'a-1', to: 'a-2' }, { op: 'add_card', key: 'a-1', scouts: [] }, { op: 'set_model', model: 'cards' }].map((o) => planOpRight(parsePlanOp(o)!));
    expect(ops).toEqual(['edit', 'seed', 'seed']);
  });
});
