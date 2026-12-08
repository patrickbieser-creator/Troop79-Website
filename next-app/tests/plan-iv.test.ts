import { describe, it, expect } from 'vitest';
import {
  CLUSTER_LETTERS,
  isClusterLetter,
  scoutLoad,
  planWarnings,
  bookOrder,
  cardBands,
  prefillScouts,
  moveScout,
  addScout,
  type PlanCard,
  type CardRequirement
} from '@/lib/plan-iv';

/**
 * Meeting Plan IV (Plans/Meeting-Plan-IV.md), the pure rules: a plan is requirement cards; a scout can be on many;
 * a cluster letter (A–L) is a tag over cards. Assigned = on a clustered card. Minutes count assigned cards only.
 * Warnings never block.
 */
const REQS: CardRequirement[] = [
  { key: 'tenderfoot-3a', kind: 'rank', rankId: 'tenderfoot', code: '3a', minutes: 10 },
  { key: 'tenderfoot-4a', kind: 'rank', rankId: 'tenderfoot', code: '4a', minutes: 30 },
  { key: 'tenderfoot-10a', kind: 'rank', rankId: 'tenderfoot', code: '10a', minutes: 15 },
  { key: 'scout-1a', kind: 'rank', rankId: 'scout', code: '1a', minutes: 10 },
  { key: 'first-class-7a', kind: 'rank', rankId: 'first-class', code: '7a', minutes: 30 },
  { key: 'first-aid-1', kind: 'mb', mbId: 'first-aid', mbName: 'First Aid', code: '1', minutes: null },
  { key: 'camping-4', kind: 'mb', mbId: 'camping', mbName: 'Camping', code: '4', minutes: 20 }
];
const reqs = new Map(REQS.map((r) => [r.key, r]));
const card = (key: string, cluster: PlanCard['cluster'], scoutIds: number[]): PlanCard => ({ key, cluster, scoutIds });

describe('cluster letters', () => {
  it('Letters_AreAThroughL', () => {
    expect(CLUSTER_LETTERS.join('')).toBe('ABCDEFGHIJKL');
  });

  it('IsClusterLetter_RefusesM', () => {
    expect(['A', 'L', 'M', 'a', '', null].map(isClusterLetter)).toEqual([true, true, false, false, false, false]);
  });
});

describe('scoutLoad', () => {
  it('Minutes_CountOnlyClusteredCards', () => {
    const cards = [card('tenderfoot-3a', 'A', [1]), card('tenderfoot-4a', null, [1])];
    expect(scoutLoad(cards, reqs, 1, 60).min).toBe(10);
  });

  it('Counts_AssignedOfOnThePlan', () => {
    const cards = [card('tenderfoot-3a', 'A', [1]), card('tenderfoot-4a', null, [1]), card('scout-1a', 'B', [2])];
    const l = scoutLoad(cards, reqs, 1, 60);
    expect([l.nIn, l.n]).toEqual([1, 2]);
  });

  it('NoEstimate_OnAnAssignedCard_IsCountedAsUnknown', () => {
    const l = scoutLoad([card('first-aid-1', 'C', [1])], reqs, 1, 60);
    expect([l.min, l.unknown]).toEqual([0, 1]);
  });

  it('Over_WhenAssignedMinutesExceedTheEvening', () => {
    const cards = [card('tenderfoot-4a', 'A', [1]), card('first-class-7a', 'B', [1]), card('tenderfoot-3a', 'B', [1])];
    expect([scoutLoad(cards, reqs, 1, 60).over, scoutLoad(cards, reqs, 1, 70).over]).toEqual([true, false]);
  });
});

describe('planWarnings', () => {
  it('ARetake_IsWarned', () => {
    const w = planWarnings([card('tenderfoot-3a', null, [1, 2])], reqs, new Set(['2|tenderfoot-3a']), 60);
    expect(w).toEqual([{ kind: 'retake', scoutId: 2, key: 'tenderfoot-3a' }]);
  });

  it('AScoutOverTheEvening_IsWarnedOnce', () => {
    const cards = [card('tenderfoot-4a', 'A', [1]), card('first-class-7a', 'B', [1]), card('tenderfoot-3a', 'B', [1])];
    expect(planWarnings(cards, reqs, new Set(), 60)).toEqual([{ kind: 'over', scoutId: 1, min: 70 }]);
  });

  it('AnAssignedCardWithNoEstimate_IsWarned', () => {
    expect(planWarnings([card('first-aid-1', 'A', [])], reqs, new Set(), 60)).toEqual([{ kind: 'no-estimate', key: 'first-aid-1' }]);
  });

  it('AnUnclusteredCardWithNoEstimate_IsNotWarned', () => {
    expect(planWarnings([card('first-aid-1', null, [1])], reqs, new Set(), 60)).toEqual([]);
  });
});

describe('order', () => {
  const pile = [
    card('camping-4', null, []),
    card('first-class-7a', 'B', []),
    card('tenderfoot-10a', 'A', []),
    card('first-aid-1', 'A', []),
    card('tenderfoot-3a', null, []),
    card('scout-1a', 'B', [])
  ];

  it('BookOrder_RanksInRankOrder_NumbersNumerically_BadgesLastByName', () => {
    expect(bookOrder(pile, reqs).map((c) => c.key)).toEqual(['scout-1a', 'tenderfoot-3a', 'tenderfoot-10a', 'first-class-7a', 'camping-4', 'first-aid-1']);
  });

  it('BookBands_OnePerRank_ThenOneForAllBadges', () => {
    expect(cardBands(pile, reqs, 'book').map((b) => b.title)).toEqual(['Scout', 'Tenderfoot', 'First Class', 'Merit badges']);
  });

  it('ClusterBands_OnePerLetterInUse_ThenSuggestions', () => {
    expect(cardBands(pile, reqs, 'cluster').map((b) => [b.cluster, b.items.map((c) => c.key)])).toEqual([
      ['A', ['tenderfoot-10a', 'first-aid-1']],
      ['B', ['scout-1a', 'first-class-7a']],
      [null, ['tenderfoot-3a', 'camping-4']]
    ]);
  });
});

describe('prefillScouts', () => {
  const scouts = [
    { id: 1, workingOnRankId: 'tenderfoot' },
    { id: 2, workingOnRankId: 'tenderfoot' },
    { id: 3, workingOnRankId: 'second-class' },
    { id: 4, workingOnRankId: 'tenderfoot' }
  ];
  const needs = new Set(['1|tenderfoot-3a', '3|tenderfoot-3a', '4|tenderfoot-3a', '1|camping-4', '3|camping-4']);

  it('ARankRequirement_TakesScoutsWorkingThatRankWhoNeedIt', () => {
    expect(prefillScouts(reqs.get('tenderfoot-3a')!, scouts, needs, new Set())).toEqual([1, 4]);
  });

  it('AScoutWhoHoldsIt_IsLeftOff', () => {
    expect(prefillScouts(reqs.get('tenderfoot-3a')!, scouts, needs, new Set(['4|tenderfoot-3a']))).toEqual([1]);
  });

  it('AMeritBadgeRequirement_TakesEveryScoutWhoNeedsIt', () => {
    expect(prefillScouts(reqs.get('camping-4')!, scouts, needs, new Set())).toEqual([1, 3]);
  });
});

describe('moving scouts', () => {
  const cards = [card('tenderfoot-3a', 'A', [1, 2]), card('tenderfoot-4a', null, [3])];

  it('Move_TakesTheScoutOffOneCardAndOntoAnother', () => {
    expect(moveScout(cards, 1, 'tenderfoot-3a', 'tenderfoot-4a').map((c) => c.scoutIds)).toEqual([[2], [3, 1]]);
  });

  it('Add_KeepsTheScoutOnBothCards', () => {
    expect(addScout(cards, 1, 'tenderfoot-4a').map((c) => c.scoutIds)).toEqual([[1, 2], [3, 1]]);
  });

  it('Add_ToACardTheScoutIsAlreadyOn_ChangesNothing', () => {
    expect(addScout(cards, 1, 'tenderfoot-3a')).toEqual(cards);
  });

  it('Move_LeavesTheInputUntouched', () => {
    moveScout(cards, 1, 'tenderfoot-3a', 'tenderfoot-4a');
    expect(cards[0].scoutIds).toEqual([1, 2]);
  });
});
