import { describe, it, expect, beforeAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { fetchAdvancementCatalog, type AdvancementCatalog } from '../src/lib/advancement-catalog';
import { cardPlanScout } from '../src/lib/family-week';
import { planSentOf, scoutBlock } from '../src/lib/meeting-email-build';
import type { ThisWeek, TwGroup, TwTeacher } from '../src/lib/this-week';

/**
 * Meeting Plan IV (Patrick, Dec 8): what a family sees on a meeting on the card plan. The scout's plan is the cards
 * they are on; a teacher is named only once confirmed; picks are retired. The catalog comes from the local mirror.
 */
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
let catalog: AdvancementCatalog;
beforeAll(async () => {
  catalog = await fetchAdvancementCatalog(sb as never);
});

const plan = {
  cards: [
    { key: 'tenderfoot-4b', cluster: 'A' as const, scoutIds: [7] },
    { key: 'scout-5', cluster: null, scoutIds: [7, 8] },
    { key: 'tenderfoot-4d', cluster: 'B' as const, scoutIds: [8] }
  ],
  labels: {}
};
const teacher = (state: TwTeacher['state'], formal: string): TwTeacher => ({ personId: 1, name: formal, kind: 'adult', intent: null, note: null, formal, state });
const groups = (a: TwTeacher['state']) => ({ groups: [{ key: 'cl:A', teachers: [teacher(a, 'Mrs. Vest')] }, { key: 'cl:B', teachers: [teacher('confirmed', 'Mr. Pinix')] }] as unknown as TwGroup[] }) as Pick<ThisWeek, 'groups'>;
const lily = { personId: 7, name: 'Lily Porter', currentRank: 'scout' };
const ranks = () => new Map(catalog.ranks.map((r) => [r.id, r.display_name]));
const of = (g = groups('planned'), off = new Set<string>(), who: { personId: number; name: string; currentRank: string | null } = lily, intent: 'coming' | null = 'coming') => cardPlanScout(g, plan, who, intent, off, ranks(), catalog);

describe('cardPlanScout', () => {
  it('ThePlan_IsTheCardsTheyAreOn', () => {
    expect(of().items.map((i) => i.key)).toEqual(['tenderfoot-4b', 'scout-5']);
  });

  it('APlannedTeacher_IsNotNamed', () => {
    expect(of().group?.teachers).toEqual([]);
  });

  it('AConfirmedTeacher_IsNamed', () => {
    expect(of(groups('confirmed')).group?.teachers).toEqual(['Mrs. Vest']);
  });

  it('PicksAreRetired_NothingToSuggestOrRequest', () => {
    const s = of();
    expect([s.suggestions, s.requestable, s.also]).toEqual([[], [], []]);
  });

  it('AFamilysUntick_IsOffAndTheirAnswerIsAChange', () => {
    const s = of(groups('planned'), new Set(['scout-5']));
    expect([s.items.find((i) => i.key === 'scout-5')?.on, s.choice]).toEqual([false, 'change']);
  });

  it('AScoutOnNoCard_IsDone', () => {
    expect(of(groups('planned'), new Set(), { personId: 99, name: 'Ben Bieser', currentRank: null }).kind).toBe('done');
  });
});

describe('the plan email on the card plan', () => {
  it('ListsEachRequirement', () => {
    const block = scoutBlock(planSentOf({ scouts: [of(groups('confirmed'))] })['7']);
    expect(block.split('\n').filter((l) => l.startsWith('- ')).length).toBe(2);
  });

  it('AScoutOnNoCard_IsNotToldTheyFinishedEverything', () => {
    const block = scoutBlock(planSentOf({ scouts: [of(groups('planned'), new Set(), { personId: 99, name: 'Ben Bieser', currentRank: null })] })['99']);
    expect(block).toBe('**Ben**: nothing on the plan yet. A leader will find something for Sunday.');
  });
});

// QA (2026-12-08): no teacher's name reaches the family until they've said yes: asked and changed included.
describe('an unconfirmed cluster teacher stays private', () => {
  it.each(['asked', 'changed'] as const)('A%sTeacher_IsNotNamed', (state) => {
    expect(of(groups(state)).group?.teachers).toEqual([]);
  });

  it('TheFamilyPayload_NeverCarriesTheirName', () => {
    expect(JSON.stringify([of(groups('asked')), of(groups('changed'))])).not.toContain('Vest');
  });
});
