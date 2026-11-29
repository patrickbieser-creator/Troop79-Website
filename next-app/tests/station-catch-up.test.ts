import { describe, it, expect } from 'vitest';
import { buildCatchUpRound, type CatchUpInput } from '../src/lib/station-catch-up';
import { buildStationRotation } from '../src/lib/station-rotation';
import type { FocusProgress, FocusScout, ScoutRole } from '../src/lib/focus-plan';
import type { CatalogMeritBadgeRequirement } from '../src/lib/advancement-catalog';

/** Station catch-up rounds (Plans/Station-Catch-Up-Rounds.md): fewer rounds than stations, each scout placed one by one
 *  in only the stations they still need, one per round, headcounts balanced. Real Climbing codes, tiny catalog. */

const RANKS = [
  ['scout', 'Scout'],
  ['tenderfoot', 'Tenderfoot'],
  ['second-class', 'Second Class'],
  ['first-class', 'First Class'],
  ['star', 'Star']
].map(([id, display_name], sort_order) => ({ id, display_name, sort_order }));

let nextId = 1;
function mbReq(code: string, parent: CatalogMeritBadgeRequirement | null = null): CatalogMeritBadgeRequirement {
  return { id: nextId++, mb_id: 'climbing', parent_id: parent?.id ?? null, code, label: `climbing ${code}`, complete_rule: 'all', complete_n: null, sort_order: nextId, class_codes: [] };
}
const c1 = mbReq('1');
const c1a = mbReq('1a', c1);
const c1b = mbReq('1b', c1);
const c4 = mbReq('4');
const c4a = mbReq('4a', c4);
const c7 = mbReq('7');
const c7e = mbReq('7e', c7);
const MB_REQS = [c1, c1a, c1b, c4, c4a, c7, c7e];

const SAFETY = { topicKey: 'fg:27', name: 'Safety', goalMinutes: 20, itemKeys: ['climbing-1'] };
const TERMS = { topicKey: 'fg:28', name: 'Terms', goalMinutes: 20, itemKeys: ['climbing-4'] };
const ROPES = { topicKey: 'fg:29', name: 'Ropes', goalMinutes: 25, itemKeys: ['climbing-7'] };
const THREE = [SAFETY, TERMS, ROPES];
const ALL = ['climbing-1a', 'climbing-1b', 'climbing-4a', 'climbing-7e'];
/** Progress with every cell done except those named. */
const needs = (...open: string[]): FocusProgress => ({ rankCodes: new Set(), mbCodes: new Set(ALL.filter((c) => !open.includes(c))), awardedMbs: new Set() });
const S = 'climbing-1a';
const T = 'climbing-4a';
const R = 'climbing-7e';

let pid = 100;
function scout(currentRank: string | null = 'tenderfoot'): FocusScout {
  pid++;
  return { personId: pid, scoutId: `S${pid}`, name: `Scout ${pid}`, currentRank, intent: null };
}

type Extra = Partial<CatchUpInput> & { need?: Map<FocusScout, FocusProgress> };
function catchUp(scouts: FocusScout[], extra: Extra = {}) {
  const progress = new Map([...(extra.need ?? new Map())].map(([s, p]) => [s.scoutId, p] as const));
  return buildCatchUpRound({ ranks: RANKS, mbReqs: MB_REQS, badgeId: 'climbing', stations: THREE, scouts, progress, rounds: 1, ...extra });
}
/** The station keys a scout visits, round by round (null = free that round). */
const routeOf = (r: ReturnType<typeof catchUp>, s: FocusScout) => r.rows.find((x) => x.personId === s.personId)?.route ?? null;
/** Headcount per station in round `i` (0-based). */
const heads = (r: ReturnType<typeof catchUp>, i = 0) => THREE.map((st) => r.rows.filter((x) => x.route?.[i] === st.topicKey).length);

describe('one round', () => {
  it('CatchUp_OneRound_PlacesEachScoutAtOneNeededStation', () => {
    const a = scout();
    const r = catchUp([a], { need: new Map([[a, needs(T)]]) });
    expect(routeOf(r, a)).toEqual(['fg:28']);
  });

  it('CatchUp_OneRound_NeverPlacesAScoutAtAStationTheyFinished', () => {
    const scouts = Array.from({ length: 6 }, () => scout());
    const need = new Map(scouts.map((s) => [s, needs(S, R)] as const));
    const r = catchUp(scouts, { need });
    expect(scouts.every((s) => routeOf(r, s)![0] !== 'fg:28')).toBe(true);
  });

  it('CatchUp_OneRound_ScoutNeedingOneStation_AlwaysGetsIt', () => {
    const many = Array.from({ length: 5 }, () => scout());
    const only = scout();
    const need = new Map([...many.map((s) => [s, needs(R)] as const), [only, needs(R)] as const]);
    expect(routeOf(catchUp([...many, only], { need }), only)).toEqual(['fg:29']);
  });

  it('CatchUp_OneRound_BalancesHeadcounts_WhenScoutsNeedSeveral', () => {
    const scouts = Array.from({ length: 9 }, () => scout());
    const need = new Map(scouts.map((s) => [s, needs(S, T, R)] as const));
    expect(heads(catchUp(scouts, { need }))).toEqual([3, 3, 3]);
  });

  it('CatchUp_OneRound_BalancesAroundScoutsWithOneChoice', () => {
    // Four must go to Safety; four flexible scouts (Safety or Terms) go to Terms, which levels both at 4.
    const fixed = Array.from({ length: 4 }, () => scout());
    const flex = Array.from({ length: 4 }, () => scout());
    const need = new Map([...fixed.map((s) => [s, needs(S)] as const), ...flex.map((s) => [s, needs(S, T)] as const)]);
    expect(heads(catchUp([...fixed, ...flex], { need }))).toEqual([4, 4, 0]);
  });

  it('CatchUp_OneRound_MixedNeeds_StayWithinOne', () => {
    const a = scout(); // needs Safety or Terms
    const b = scout(); // needs Terms or Ropes
    const c = scout(); // needs Safety only
    const d = scout(); // needs Safety only
    const need = new Map([
      [a, needs(S, T)],
      [b, needs(T, R)],
      [c, needs(S)],
      [d, needs(S)]
    ]);
    const h = heads(catchUp([a, b, c, d], { need }));
    expect(Math.max(...h) - Math.min(...h)).toBeLessThanOrEqual(1);
  });

  it('CatchUp_OneRound_GroupsFollowStationOrder', () => {
    const a = scout();
    const b = scout();
    const r = catchUp([a, b], { need: new Map([[a, needs(R)], [b, needs(S)]]) });
    expect(r.groups.map((g) => g.members)).toEqual([[b.personId], [a.personId]]);
  });

  it('CatchUp_OneRound_RoundsPointEachGroupAtItsStation', () => {
    const a = scout();
    const b = scout();
    const r = catchUp([a, b], { need: new Map([[a, needs(R)], [b, needs(S)]]) });
    expect(r.rounds.map((x) => x.stationOf)).toEqual([[0, 2]]);
  });

  it('CatchUp_OneRound_TotalMinutes_IsOneRound', () => {
    const a = scout();
    expect(catchUp([a], { need: new Map([[a, needs(S)]]) }).totalMinutes).toBe(25);
  });
});

describe('two rounds', () => {
  it('CatchUp_TwoRounds_NoRepeatStation_AndOnlyNeededOnes', () => {
    const scouts = Array.from({ length: 6 }, () => scout());
    const need = new Map(scouts.map((s) => [s, needs(S, T, R)] as const));
    const r = catchUp(scouts, { need, rounds: 2 });
    expect(scouts.every((s) => new Set(routeOf(r, s)).size === 2 && routeOf(r, s)!.every((k) => k !== null))).toBe(true);
  });

  it('CatchUp_TwoRounds_BalancedEachRound', () => {
    const scouts = Array.from({ length: 6 }, () => scout());
    const need = new Map(scouts.map((s) => [s, needs(S, T, R)] as const));
    const r = catchUp(scouts, { need, rounds: 2 });
    expect([heads(r, 0), heads(r, 1)]).toEqual([
      [2, 2, 2],
      [2, 2, 2]
    ]);
  });

  it('CatchUp_TwoRounds_ScoutNeedingOne_IsFreeTheOtherRound', () => {
    const a = scout();
    const r = catchUp([a], { need: new Map([[a, needs(T)]]), rounds: 2 });
    expect(routeOf(r, a)!.filter((k) => k === null)).toHaveLength(1);
  });

  it('CatchUp_TwoRounds_FreeRoundShowsAsNoStation', () => {
    const a = scout();
    const r = catchUp([a], { need: new Map([[a, needs(T)]]), rounds: 2 });
    expect(r.rounds.map((x) => x.stationOf[0]).sort()).toEqual([-1, 1]);
  });
});

describe('who takes part', () => {
  it('CatchUp_ScoutNeedingNothing_IsLeftForNormalPlacement', () => {
    const a = scout();
    const r = catchUp([a], { need: new Map([[a, needs()]]) });
    expect([r.nothingNeeded, r.groups.flatMap((g) => g.members)]).toEqual([[a.personId], []]);
  });

  it('CatchUp_BadgeHolder_StaysAHolder', () => {
    const a = scout('star');
    const r = catchUp([a], { need: new Map([[a, { ...needs(S), awardedMbs: new Set(['climbing']) }]]) });
    expect(r.holders).toEqual([a.personId]);
  });

  it('CatchUp_ScoutWithNoProgress_NeedsEveryStation', () => {
    const a = scout(null);
    const r = catchUp([a], { rounds: 2 });
    expect(routeOf(r, a)!.every((k) => k !== null)).toBe(true);
  });

  it('CatchUp_TeachAndNoneRoles_LeaveTheRotation', () => {
    const a = scout();
    const b = scout();
    const roles = new Map<number, ScoutRole>([
      [a.personId, { role: 'teach' }],
      [b.personId, { role: 'none' }]
    ]);
    const r = catchUp([a, b], { roles });
    expect([r.teaching, r.unassigned]).toEqual([[a.personId], [b.personId]]);
  });

  it('CatchUp_GroupRole_IsElsewhere', () => {
    const a = scout();
    const roles = new Map<number, ScoutRole>([[a.personId, { role: 'group', key: 'fr:tenderfoot' }]]);
    expect(catchUp([a], { roles }).elsewhere).toEqual([a.personId]);
  });
});

describe('hand moves', () => {
  it('CatchUp_HandMove_ToNeededStation_OutranksBalancing', () => {
    const scouts = Array.from({ length: 4 }, () => scout());
    const need = new Map(scouts.map((s) => [s, needs(S, T)] as const));
    const catchUpMoves = new Map(scouts.map((s) => [s.personId, new Map([[1, 'fg:27']])] as const));
    expect(heads(catchUp(scouts, { need, catchUpMoves }))).toEqual([4, 0, 0]);
  });

  it('CatchUp_HandMove_IsMarkedHand', () => {
    const a = scout();
    const catchUpMoves = new Map([[a.personId, new Map([[1, 'fg:28']])]]);
    expect(catchUp([a], { need: new Map([[a, needs(S, T)]]), catchUpMoves }).rows[0].hand).toBe(true);
  });

  it('CatchUp_HandMove_ToStationNoLongerNeeded_FallsBack', () => {
    const a = scout();
    const catchUpMoves = new Map([[a.personId, new Map([[1, 'fg:28']])]]);
    const r = catchUp([a], { need: new Map([[a, needs(R)]]), catchUpMoves });
    expect([routeOf(r, a), r.rows[0].hand]).toEqual([['fg:29'], false]);
  });

  it('CatchUp_HandMove_ToARoundThatIsGone_FallsBack', () => {
    const a = scout();
    const catchUpMoves = new Map([[a.personId, new Map([[2, 'fg:28']])]]);
    expect(routeOf(catchUp([a], { need: new Map([[a, needs(S)]]), catchUpMoves }), a)).toEqual(['fg:27']);
  });

  it('CatchUp_HandMove_OutranksARole', () => {
    const a = scout();
    const roles = new Map<number, ScoutRole>([[a.personId, { role: 'teach' }]]);
    const catchUpMoves = new Map([[a.personId, new Map([[1, 'fg:28']])]]);
    expect(routeOf(catchUp([a], { need: new Map([[a, needs(T)]]), roles, catchUpMoves }), a)).toEqual(['fg:28']);
  });

  it('CatchUp_TwoRounds_HandMoveInRoundTwo_KeepsTheOtherRoundBalanced', () => {
    const a = scout();
    const catchUpMoves = new Map([[a.personId, new Map([[2, 'fg:27']])]]);
    const r = catchUp([a], { need: new Map([[a, needs(S, T)]]), rounds: 2, catchUpMoves });
    expect(routeOf(r, a)).toEqual(['fg:28', 'fg:27']);
  });
});

describe('the full rotation is untouched', () => {
  it('CatchUp_StationCells_MatchTheFullRotation', () => {
    const a = scout();
    const full = buildStationRotation({ ranks: RANKS, mbReqs: MB_REQS, badgeId: 'climbing', stations: THREE, scouts: [a], progress: new Map() });
    expect(catchUp([a]).stations).toEqual(full.stations);
  });
});
