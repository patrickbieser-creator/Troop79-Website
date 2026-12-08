/**
 * Meeting Plan IV, P2: a teacher per cluster (Plans/Meeting-Plan-IV.md; Patrick, Dec 8: "Teachers: cluster only").
 * A cluster's teachers are meeting_topic_teachers rows on the topic 'cl:A'…'cl:L', so their answers
 * (meeting_teacher_answers.group_key) and asks (meeting_emails about.group) use the same key, and their state is
 * lib/plan-states' teacherState with the cluster as the card: a yes holds while the cluster teaches the same
 * requirements; recluster a requirement in or out and it reads "changed". Pure; client-safe.
 */
import { teacherState, type PlanState, type TeacherAnswer, type TeacherSnap } from '@/lib/plan-states';
import { CLUSTER_LETTERS, isClusterLetter, type ClusterLetter, type PlanCard } from '@/lib/plan-iv';

export const clusterKey = (letter: ClusterLetter) => `cl:${letter}`;
export function clusterOfKey(key: string): ClusterLetter | null {
  const l = key.startsWith('cl:') ? key.slice(3) : '';
  return isClusterLetter(l) ? l : null;
}

export interface ClusterTeacherPerson {
  personId: number;
  name: string;
  kind: 'adult' | 'junior';
}

export interface ClusterTeachersData {
  /** Everyone who may teach, by name. */
  pool: ClusterTeacherPerson[];
  /** Who is on which cluster, since when (the slot row's created_at). */
  slots: { letter: ClusterLetter; personId: number; since: string }[];
  /** Their answers on cluster keys. */
  answers: { letter: ClusterLetter; personId: number; answer: TeacherAnswer }[];
  /** Sent teacher emails about a cluster. */
  asks: { letter: ClusterLetter; personId: number; at: string }[];
  /** Adults who said they can't make the meeting at all. */
  away: number[];
}

export const emptyClusterTeachers = (): ClusterTeachersData => ({ pool: [], slots: [], answers: [], asks: [], away: [] });

/** What a teacher says yes to: the cluster and the requirements in it now. */
export function clusterSnap(letter: ClusterLetter, cards: readonly PlanCard[], labels: Partial<Record<ClusterLetter, string>>): TeacherSnap {
  return {
    group: clusterKey(letter),
    itemKeys: [...new Set(cards.filter((c) => c.cluster === letter).map((c) => c.key))].sort(),
    title: labels[letter] || `Cluster ${letter}`
  };
}

export interface ClusterTeacher {
  personId: number;
  name: string;
  state: PlanState;
}

const newest = <T extends { at: string }>(xs: readonly T[]): string | null => xs.reduce<string | null>((m, x) => (!m || Date.parse(x.at) > Date.parse(m) ? x.at : m), null);

/** A cluster's teachers with their state, in the order they were put on. */
export function clusterTeachers(
  d: ClusterTeachersData,
  letter: ClusterLetter,
  cards: readonly PlanCard[],
  labels: Partial<Record<ClusterLetter, string>>
): ClusterTeacher[] {
  const now = clusterSnap(letter, cards, labels);
  const nameOf = new Map(d.pool.map((p) => [p.personId, p.name]));
  const away = new Set(d.away);
  return d.slots
    .filter((s) => s.letter === letter)
    .sort((a, b) => Date.parse(a.since) - Date.parse(b.since))
    .map((s) => ({
      personId: s.personId,
      name: nameOf.get(s.personId) ?? 'Someone',
      state: teacherState({
        onCard: true,
        hiddenByIntent: away.has(s.personId),
        answer: d.answers.find((a) => a.letter === letter && a.personId === s.personId)?.answer ?? null,
        askedAt: newest(d.asks.filter((a) => a.letter === letter && a.personId === s.personId)),
        slotSince: s.since,
        now
      })
    }));
}

/** Clusters that have cards or a teacher, in letter order. */
export function clustersInUse(d: ClusterTeachersData, cards: readonly PlanCard[]): ClusterLetter[] {
  return CLUSTER_LETTERS.filter((l) => cards.some((c) => c.cluster === l) || d.slots.some((s) => s.letter === l));
}

export const STATE_WORDS: Record<PlanState, string> = {
  planned: 'planned',
  asked: 'asked',
  confirmed: 'confirmed',
  changed: 'changed since their yes',
  said_no: 'said no',
  hidden: 'can’t come'
};
