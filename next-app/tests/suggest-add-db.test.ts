import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { TEST_PREFIX } from './helpers/signup-fixtures';
import { fetchAdvancementCatalog } from '../src/lib/advancement-catalog';
import { fetchPeopleLists } from '../src/lib/people-lists';
import { loadThisWeekData } from '../src/lib/this-week-db';
import { buildThisWeek } from '../src/lib/this-week';
import { addSuggested } from '../src/lib/meeting-focus-db';
import { placeSuggested } from '../src/lib/planner-suggest-place-db';
import { captureCriteria, insertSavedPlan, loadSavedPlan } from '../src/lib/saved-plans';
import { setStations } from '../src/lib/station-rotation-db';
import { loadPlanStates } from '../src/lib/planner-suggest-db';

/**
 * Suggestions' Add into the groups (Patrick, 2026-12-06): the requirements join the meeting's own "Suggestions" focus
 * (meeting_add_suggested, migration 20270119100000), so This week shows them as group columns, and the engine's scouts
 * are placed there as hand choices. Real local database; the engine's output is injected. Test-owned rows only: one
 * 2087 meeting (its topics and roles go with it). The scout is a real active one below First Class; nothing about them
 * is written outside this meeting.
 */
const sb = adminClient();
const state = vi.hoisted(() => ({ actor: null as null | { personId: number; subjectKind: 'adult'; capabilities: Set<string> }, today: '2087-04-20' }));
vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  return { createAdminClient: () => make() };
});
vi.mock('@/lib/admin-actor', () => ({ resolveAdminActor: async () => state.actor }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), updateTag: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));
vi.mock('@/lib/dates', async (orig) => ({ ...(await orig<typeof import('../src/lib/dates')>()), centralToday: () => state.today }));

const DATE = '2087-05-04';
let entry = 0;
let planner = 0;
let scout = { personId: 0, scoutId: '' };

async function deps() {
  const [catalog, lists] = await Promise.all([fetchAdvancementCatalog(sb as never), fetchPeopleLists(sb)]);
  return { catalog, lists };
}
async function view() {
  const { catalog, lists } = await deps();
  return buildThisWeek((await loadThisWeekData(sb, { entryId: entry, date: DATE }, lists, catalog)).input);
}
const meeting = () => ({ entryId: entry, date: DATE, title: `Troop Meeting ${TEST_PREFIX} SA` });
const members = async () => {
  const { data } = await sb.from('meeting_topics').select('seeded_at, meeting_topic_members(item_key)').eq('calendar_entry_id', entry).eq('topic_key', `fg:s${entry}`).maybeSingle();
  const row = data as { seeded_at: string | null; meeting_topic_members: { item_key: string }[] } | null;
  return row?.seeded_at ? row.meeting_topic_members.map((m) => m.item_key).sort() : [];
};
const role = async () => {
  const { data } = await sb.from('meeting_scout_roles').select('role, ref_key').eq('calendar_entry_id', entry).eq('person_id', scout.personId).maybeSingle();
  return data as { role: string; ref_key: string } | null;
};

beforeAll(async () => {
  await sb.from('calendar_entries').delete().like('title', `%${TEST_PREFIX} SA%`).gte('entry_date', '2087-01-01').lte('entry_date', '2087-12-31');
  const { data: e, error } = await sb.from('calendar_entries').insert({ entry_date: DATE, category: 'Troop Meeting', title: meeting().title }).select('id').single();
  if (error) throw new Error(error.message);
  entry = e!.id as number;
  const { data: leaders } = await sb.from('person_directory').select('person_id').eq('tab', 'leader').eq('in_picker', true).order('person_id').limit(1);
  planner = ((leaders ?? []) as { person_id: number }[])[0].person_id;
  // A new scout (no rank yet) with Scout 1a still open: placement puts them in the Scout group.
  const { data: s } = await sb.from('scouts').select('id, person_id').eq('active', true).is('current_rank', null).not('person_id', 'is', null).order('id');
  const { data: done } = await sb.from('ledger_active').select('scout_id').like('code', 'scout-1a%').limit(1000);
  const has1a = new Set(((done ?? []) as { scout_id: string }[]).map((r) => r.scout_id));
  const first = ((s ?? []) as { id: string; person_id: number }[]).find((x) => !has1a.has(x.id));
  if (!first) throw new Error('No active new scout with Scout 1a open; this test needs one.');
  scout = { personId: first.person_id, scoutId: first.id };
  state.actor = { personId: planner, subjectKind: 'adult', capabilities: new Set(['meeting_planner.seed', 'meeting_planner.edit']) };
});

const savedPlans: number[] = [];

afterEach(async () => {
  await sb.from('meeting_scout_roles').delete().eq('calendar_entry_id', entry);
  await sb.from('meeting_rotation_stations').delete().eq('calendar_entry_id', entry);
  await sb.from('meeting_rotations').delete().eq('calendar_entry_id', entry);
  await sb.from('meeting_topics').delete().eq('calendar_entry_id', entry);
  if (savedPlans.length) await sb.from('meeting_saved_plans').delete().in('id', savedPlans.splice(0));
});

afterAll(async () => {
  if (entry) await sb.from('calendar_entries').delete().eq('id', entry);
});

describe('meeting_add_suggested', () => {
  it('SuggestAdd_PutsTheRequirementsInTheMeetingsSuggestionsFocus', async () => {
    const res = await addSuggested(sb, entry, ['first-aid-2', 'tenderfoot-4a'], planner);
    expect([res.ok && res.added.sort(), await members()]).toEqual([['first-aid-2', 'tenderfoot-4a'], ['first-aid-2', 'tenderfoot-4a']]);
  });

  it('SuggestAdd_ShowsThemAsGroupColumnsOnThisWeek', async () => {
    await addSuggested(sb, entry, ['first-aid-2'], planner);
    expect((await view()).groups.map((g) => g.key)).toContain('fr:mb:first-aid');
  });

  it('SuggestAdd_SkipsAnInvalidKeyAndOneAlreadyAdded', async () => {
    await addSuggested(sb, entry, ['first-aid-2'], planner);
    const res = await addSuggested(sb, entry, ['first-aid-2', 'zz-not-a-req-9'], planner);
    expect([res.ok && res.added, await members()]).toEqual([[], ['first-aid-2']]);
  });

  it('SuggestAdd_TheFocusCanBeRemovedFromThisWeek', async () => {
    await addSuggested(sb, entry, ['first-aid-2'], planner);
    const { twRemoveFocusAction } = await import('../src/app/(public)/planner/this-week-actions');
    const res = await twRemoveFocusAction({ entryId: entry, key: `fg:s${entry}` });
    expect([res.ok, await members()]).toEqual([true, []]);
  });

  it('SuggestAdd_AfterRemovalStartsFresh', async () => {
    await addSuggested(sb, entry, ['first-aid-2'], planner);
    await sb.from('meeting_topics').update({ seeded_at: null }).eq('calendar_entry_id', entry).eq('topic_key', `fg:s${entry}`);
    await addSuggested(sb, entry, ['first-aid-3'], planner);
    expect(await members()).toEqual(['first-aid-3']);
  });
});

describe('the Suggestions focus elsewhere in the planner', () => {
  it('SuggestAdd_SkipsARequirementAlreadySeededAsAClass', async () => {
    await sb.rpc('meeting_seed_many', { p_entry: entry, p_keys: ['first-aid-2'], p_actor: planner });
    const res = await addSuggested(sb, entry, ['first-aid-2'], planner);
    expect([res.ok && res.added, await members()]).toEqual([[], []]);
  });

  it('SuggestionsScreen_CountsTheAddedRequirementsAsOnThePlan', async () => {
    await addSuggested(sb, entry, ['first-aid-2'], planner);
    const states = await loadPlanStates(sb, [entry]);
    expect(states[entry].focus).toContain('first-aid-2');
  });

  it('Stations_TurningThemOnLeavesTheSuggestionsFocusOut', async () => {
    await addSuggested(sb, entry, ['first-aid-2'], planner);
    await setStations(sb, entry, true);
    const { data } = await sb.from('meeting_rotation_stations').select('topic_id').eq('calendar_entry_id', entry);
    expect(data ?? []).toEqual([]);
  });

  it('SavedPlan_RoundTripsTheSuggestionsFocus_WithoutMakingAFocusSet', async () => {
    await addSuggested(sb, entry, ['first-aid-2', 'scout-1a'], planner);
    expect((await captureCriteria(sb, entry)).suggested?.sort()).toEqual(['first-aid-2', 'scout-1a']);
    const saved = await insertSavedPlan(sb, { entryId: entry, name: `${TEST_PREFIX} SA plan`, planDate: DATE, actorPersonId: planner });
    if (!saved.ok) throw new Error(saved.error);
    savedPlans.push(saved.id);
    await sb.from('meeting_topics').delete().eq('calendar_entry_id', entry);
    const { count: before } = await sb.from('focus_sets').select('id', { count: 'exact', head: true });
    const loaded = await loadSavedPlan(sb, entry, saved.id, planner);
    const { count: after } = await sb.from('focus_sets').select('id', { count: 'exact', head: true });
    expect([loaded.ok, await members(), after === before]).toEqual([true, ['first-aid-2', 'scout-1a'], true]);
  });
});

describe('placing the engine’s scouts', () => {
  it('SuggestPlace_WritesAHandChoice_IntoTheirSuggestedGroup', async () => {
    await addSuggested(sb, entry, ['scout-1a', 'first-aid-2'], planner);
    const { catalog, lists } = await deps();
    await placeSuggested(sb, meeting(), ['first-aid-2'], planner, { lists, catalog, suggestedFor: new Map([[scout.scoutId, ['first-aid-2']]]) });
    expect(await role()).toEqual({ role: 'group', ref_key: 'fr:mb:first-aid' });
  });

  it('SuggestPlace_LeavesAScoutWithAHandChoiceAlone', async () => {
    await addSuggested(sb, entry, ['first-aid-2'], planner);
    await sb.from('meeting_scout_roles').insert({ calendar_entry_id: entry, person_id: scout.personId, role: 'none', set_by_person_id: planner, set_at: new Date().toISOString() });
    const { catalog, lists } = await deps();
    const res = await placeSuggested(sb, meeting(), ['first-aid-2'], planner, { lists, catalog, suggestedFor: new Map([[scout.scoutId, ['first-aid-2']]]) });
    expect([res.ok && res.placement.kept.length, (await role())?.role]).toEqual([1, 'none']);
  });
});

describe('the Add action', () => {
  it('SuggestAddAction_AnEarlierChunkPlacesNobody', async () => {
    const { suggestAddAction } = await import('../src/app/(public)/planner/suggestions/actions');
    const res = await suggestAddAction({ entryId: entry, keys: ['first-aid-2'], placeKeys: [] });
    expect([res.ok, res.ok && res.placement.placed.length, await role()]).toEqual([true, 0, null]);
  });

  it('SuggestAddAction_KeepsAStarRequirementAsAClassOfItsOwn', async () => {
    const { suggestAddAction } = await import('../src/app/(public)/planner/suggestions/actions');
    const res = await suggestAddAction({ entryId: entry, keys: ['star-6'] });
    const { data } = await sb.from('meeting_topics').select('kind').eq('calendar_entry_id', entry).eq('topic_key', 'star-6').maybeSingle();
    expect([res.ok, (data as { kind: string } | null)?.kind, await members()]).toEqual([true, 'rank_req', []]);
  });
});
