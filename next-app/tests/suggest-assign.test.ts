import { describe, it, expect } from 'vitest';
import { assignSuggested } from '@/lib/planner-suggest-assign';
import { addedFlash } from '@/lib/planner-suggest';
import type { FocusGroup, FocusPlan, FocusRow } from '@/lib/focus-plan';

/**
 * Suggestions' Add places the engine's scouts (Patrick, 2026-12-06): each scout goes to the group that holds the most
 * of their added requirements (ties: the earlier group, so rank before badge, lower rank first); scouts with a choice
 * of their own (hand move, family pick, help-teach) are left alone; a hand choice is written only where placement would
 * put them somewhere else. Pure: a FocusPlan in, the moves out.
 */

const group = (key: string, cols: string[], kind: 'rank' | 'badge' = 'rank'): FocusGroup => ({
  key,
  kind,
  refId: key.slice(3),
  name: key,
  label: key,
  base: key,
  section: 1,
  sections: 1,
  fromDone: 0,
  columns: cols.map((c) => ({ key: c, code: c, label: c, subs: c === 'tenderfoot-4a' ? [{ key: 'tenderfoot-4a.1', code: '4a.1', label: '' }] : [] })),
  members: []
});
const row = (personId: number, groupKey: string | null): FocusRow =>
  ({ personId, scoutId: `s${personId}`, name: `S${personId}`, currentRank: null, intent: null, counted: true, groupKey, open: [], status: 'rank-work', allDone: false, homeKey: null, homeOpen: [], marks: {}, homeMarks: {}, suggested: [] }) as FocusRow;

const plan = (rows: FocusRow[]): FocusPlan => ({
  groups: [group('fr:tenderfoot', ['tenderfoot-4a', 'tenderfoot-5b']), group('fr:second-class', ['second-class-2a']), group('fr:mb:first-aid', ['first-aid-2', 'first-aid-3'], 'badge')],
  rows,
  coverage: { counted: 0, rankWork: 0, nothing: 0 },
  unplaced: []
});
const run = (rows: FocusRow[], suggested: Record<number, string[]>, keep: number[] = []) =>
  Object.fromEntries(assignSuggested({ plan: plan(rows), suggested: new Map(Object.entries(suggested).map(([k, v]) => [Number(k), v])), keep: new Set(keep) }).moves);

describe('Suggestions Add — placing the engine’s scouts', () => {
  it('SuggestAssign_MovesAScout_IntoTheGroupOfTheirAddedRequirement', () => {
    expect(run([row(1, 'fr:second-class')], { 1: ['tenderfoot-4a'] })).toEqual({ 1: 'fr:tenderfoot' });
  });

  it('SuggestAssign_PicksTheGroupWithTheMostOfTheirAddedRequirements', () => {
    expect(run([row(1, null)], { 1: ['second-class-2a', 'first-aid-2', 'first-aid-3'] })).toEqual({ 1: 'fr:mb:first-aid' });
  });

  it('SuggestAssign_BreaksATie_RankBeforeBadge', () => {
    expect(run([row(1, null)], { 1: ['first-aid-2', 'second-class-2a'] })).toEqual({ 1: 'fr:second-class' });
  });

  it('SuggestAssign_WritesNothing_WhenPlacementAlreadyPutThemThere', () => {
    expect(run([row(1, 'fr:tenderfoot')], { 1: ['tenderfoot-5b'] })).toEqual({});
  });

  it('SuggestAssign_ReportsAScoutPlacementAlreadyPutThere', () => {
    const res = assignSuggested({ plan: plan([row(1, 'fr:tenderfoot')]), suggested: new Map([[1, ['tenderfoot-5b']]]), keep: new Set() });
    expect(res.already).toEqual([1]);
  });

  it('SuggestAssign_DoesNotReportAKeptScoutAsAlreadyThere', () => {
    const res = assignSuggested({ plan: plan([row(1, 'fr:tenderfoot')]), suggested: new Map([[1, ['tenderfoot-5b']]]), keep: new Set([1]) });
    expect(res.already).toEqual([]);
  });

  it('SuggestAssign_LeavesAScoutWithTheirOwnChoiceAlone', () => {
    expect(run([row(1, 'fr:second-class')], { 1: ['tenderfoot-4a'] }, [1])).toEqual({});
  });

  it('SuggestAssign_MatchesARequirementThroughItsSubColumn', () => {
    expect(run([row(1, null)], { 1: ['tenderfoot-4a.1'] })).toEqual({ 1: 'fr:tenderfoot' });
  });

  it('SuggestAssign_SkipsAScoutWhoseRequirementsAreInNoGroup', () => {
    expect(run([row(1, null)], { 1: ['star-3'] })).toEqual({});
  });

  it('SuggestAssign_SkipsAScoutNotOnThePlan', () => {
    expect(run([], { 9: ['tenderfoot-4a'] })).toEqual({});
  });
});

describe('Suggestions Add — the confirmation', () => {
  const p = (placed: string[][], already = 0, kept: string[] = []) => ({
    placed: placed.map(([name, group]) => ({ name, group })),
    already: Array.from({ length: already }, (_, i) => ({ name: `A${i}`, group: 'Tenderfoot' })),
    kept: kept.map((name) => ({ name, group: 'Tenderfoot' }))
  });

  it('AddedFlash_NamesWhoWasPlacedWhere', () => {
    expect(addedFlash(2, 'Sun, Dec 13', ['Tenderfoot'], p([['Dan K', 'Tenderfoot']], 3))).toBe(
      '✓ Added 2 requirements to the Sun, Dec 13 plan: Tenderfoot group. Placed Dan K in Tenderfoot (3 more already there). Change anyone on This week.'
    );
  });

  it('AddedFlash_NamesWhoKeptTheirOwnChoice', () => {
    expect(addedFlash(1, 'Sun, Dec 13', ['Tenderfoot'], p([], 0, ['Ava R']))).toContain('Left where they chose: Ava R.');
  });
});
