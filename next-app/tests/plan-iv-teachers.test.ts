import { describe, it, expect } from 'vitest';
import { clusterOfKey, clusterSnap, clusterTeachers, clustersInUse, emptyClusterTeachers, type ClusterTeachersData } from '../src/lib/plan-iv-teachers';
import type { PlanCard } from '../src/lib/plan-iv';

/** Meeting Plan IV P2: a cluster's teachers and their state (lib/plan-iv-teachers). Pure. */
const cards: PlanCard[] = [
  { key: 'tenderfoot-1a', cluster: 'A', scoutIds: [1] },
  { key: 'tenderfoot-1b', cluster: 'A', scoutIds: [2] },
  { key: 'scout-2', cluster: null, scoutIds: [] }
];
const base = (over: Partial<ClusterTeachersData> = {}): ClusterTeachersData => ({
  ...emptyClusterTeachers(),
  pool: [{ personId: 9, name: 'Mr. Vest', kind: 'adult' }],
  slots: [{ letter: 'A', personId: 9, since: '2098-01-10T00:00:00Z' }],
  ...over
});
const stateOf = (d: ClusterTeachersData, c: PlanCard[] = cards) => clusterTeachers(d, 'A', c, {})[0]?.state;

describe('clusterTeachers', () => {
  it('ATeacherNotYetEmailed_IsPlanned', () => {
    expect(stateOf(base())).toBe('planned');
  });

  it('ATeacherEmailedAfterBeingPut_IsAsked', () => {
    expect(stateOf(base({ asks: [{ letter: 'A', personId: 9, at: '2098-01-11T00:00:00Z' }] }))).toBe('asked');
  });

  it('AYesToTheClusterAsItStands_IsConfirmed', () => {
    const plan = clusterSnap('A', cards, {});
    expect(stateOf(base({ answers: [{ letter: 'A', personId: 9, answer: { answer: 'yes', answeredAt: '2098-01-12T00:00:00Z', plan, note: null } }] }))).toBe('confirmed');
  });

  it('AYes_ThenARequirementJoinsTheCluster_IsChanged', () => {
    const plan = clusterSnap('A', cards, {});
    const later = cards.map((c) => (c.key === 'scout-2' ? { ...c, cluster: 'A' as const } : c));
    expect(stateOf(base({ answers: [{ letter: 'A', personId: 9, answer: { answer: 'yes', answeredAt: '2098-01-12T00:00:00Z', plan, note: null } }] }), later)).toBe('changed');
  });

  it('RenamingTheCluster_KeepsAYes', () => {
    const plan = clusterSnap('A', cards, {});
    const d = base({ answers: [{ letter: 'A', personId: 9, answer: { answer: 'yes', answeredAt: '2098-01-12T00:00:00Z', plan, note: null } }] });
    expect(clusterTeachers(d, 'A', cards, { A: 'Knots' })[0].state).toBe('confirmed');
  });

  it('AnAdultWhoCantCome_IsHidden', () => {
    expect(stateOf(base({ away: [9] }))).toBe('hidden');
  });
});

describe('clusterSnap', () => {
  it('HoldsTheClustersRequirementsSorted', () => {
    expect(clusterSnap('A', cards, {})).toEqual({ group: 'cl:A', itemKeys: ['tenderfoot-1a', 'tenderfoot-1b'], title: 'Cluster A' });
  });
});

describe('clustersInUse', () => {
  it('AClusterWithOnlyATeacher_IsListed', () => {
    expect(clustersInUse(base({ slots: [{ letter: 'C', personId: 9, since: '2098-01-10T00:00:00Z' }] }), cards)).toEqual(['A', 'C']);
  });
});

describe('clusterOfKey', () => {
  it('ReadsALetterKey_AndRefusesOthers', () => {
    expect([clusterOfKey('cl:B'), clusterOfKey('cl:M'), clusterOfKey('fr:scout')]).toEqual(['B', null, null]);
  });
});
