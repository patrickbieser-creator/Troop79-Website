import { describe, it, expect } from 'vitest';
import { rotationOf, type RotationIn } from '../src/lib/this-week-rotation';
import type { CatalogMeritBadgeRequirement } from '../src/lib/advancement-catalog';
import type { FocusProgress } from '../src/lib/focus-plan';

/** Station catch-up rounds on This week (Plans/Station-Catch-Up-Rounds.md): fewer rounds than stations runs the
 *  catch-up engine; a full count (or none) the full rotation; a scout needing no station goes back to placement. Pure. */

let nextId = 1;
function mbReq(code: string, parent: CatalogMeritBadgeRequirement | null = null): CatalogMeritBadgeRequirement {
  return { id: nextId++, mb_id: 'climbing', parent_id: parent?.id ?? null, code, label: `climbing ${code}`, complete_rule: 'all', complete_n: null, sort_order: nextId, class_codes: [] };
}
const c1 = mbReq('1');
const c4 = mbReq('4');
const c7 = mbReq('7');
const catalog = {
  ranks: ['scout', 'tenderfoot', 'second-class', 'first-class'].map((id, sort_order) => ({ id, display_name: id, sort_order })),
  meritBadges: [{ id: 'climbing', name: 'Climbing', eagle: false }],
  meritBadgeRequirements: [c1, c4, c7]
} as unknown as RotationIn['catalog'];
const focus = [
  { key: 'fg:1', title: 'Safety', members: ['climbing-1'] },
  { key: 'fg:2', title: 'Terms', members: ['climbing-4'] },
  { key: 'fg:3', title: 'Ropes', members: ['climbing-7'] }
];
const stations = focus.map((f) => ({ key: f.key, title: f.title, setId: null, goalMinutes: 20 }));
const scouts = [10, 20, 30].map((personId) => ({ personId, scoutId: `S${personId}`, name: `Scout ${personId}`, currentRank: 'scout', intent: null }));
const p = (...done: string[]): FocusProgress => ({ rankCodes: new Set(), mbCodes: new Set(done), awardedMbs: new Set() });
// 10 needs Terms only; 20 needs Ropes only; 30 needs nothing.
const progress = new Map([
  ['S10', p('climbing-1', 'climbing-7')],
  ['S20', p('climbing-1', 'climbing-4')],
  ['S30', p('climbing-1', 'climbing-4', 'climbing-7')]
]);
const run = (rounds: number | null) =>
  rotationOf({ catalog, rotation: { on: true, stations, rounds }, focus, scouts, progress, roles: new Map(), topicTeachers: [], teachers: [], nameOf: (n) => n, teacherNameOf: () => '' });

describe('rotationOf with rounds', () => {
  it('OneRound_IsACatchUpNight', () => {
    expect(run(1).view!.catchUp).toBe(true);
  });

  it('FullRounds_IsTheFullRotation', () => {
    expect(run(3).view!.catchUp).toBe(false);
  });

  it('NoRounds_IsTheFullRotation_WithEveryNonHolderRotating', () => {
    expect([...run(null).rotating].sort()).toEqual([10, 20, 30]);
  });

  it('OneRound_ScoutNeedingNothing_IsNotRotating', () => {
    expect([...run(1).rotating].sort()).toEqual([10, 20]);
  });

  it('OneRound_MembersCarryTheirRoute', () => {
    const members = run(1).view!.groups.flatMap((g) => g.members.map((m) => [m.personId, m.route]));
    expect(members).toEqual([
      [10, ['fg:2']],
      [20, ['fg:3']]
    ]);
  });

  it('OneRound_NeedsAreListedForMove', () => {
    expect(run(1).view!.catchUpNeeds).toEqual({ 10: ['fg:2'], 20: ['fg:3'], 30: [] });
  });
});
