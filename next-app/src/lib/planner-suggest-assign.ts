/**
 * Suggestions' Add places the engine's scouts (Patrick, 2026-12-06: "make those assignments right away", while keeping
 * the ability to change them). The added requirements are columns of their groups by now (the meeting's "Suggestions"
 * focus); this decides, for each scout the engine suggested them for, which group to put them in:
 *
 *   - the group holding the most of that scout's added requirements (a requirement counts for a group when it is one
 *     of its columns or one of a column's sub-requirements);
 *   - a tie goes to the earlier group in the plan's order, which is rank groups in rank order, then badge groups;
 *   - a scout with a choice of their own (a planner's hand move, a family's pick, a help-teach answer) is left alone;
 *   - a hand choice is written only where placement would put them somewhere else, so the plan keeps as little stored
 *     state as it can (`already` lists the ones placement put there itself). The Tonight drawer moves or unassigns
 *     them like any other hand choice.
 *
 * Pure: no I/O.
 */
import type { FocusPlan } from '@/lib/focus-plan';

export function assignSuggested({
  plan,
  suggested,
  keep
}: {
  plan: Pick<FocusPlan, 'groups' | 'rows'>;
  /** The added requirement keys the engine suggested for each scout, by personId. */
  suggested: ReadonlyMap<number, readonly string[]>;
  /** personIds whose own choice stands. */
  keep: ReadonlySet<number>;
}): { moves: Map<number, string>; already: number[] } {
  const groupOf = new Map<string, number[]>(); // requirement key -> indexes of the groups that hold it
  plan.groups.forEach((g, i) => {
    for (const c of g.columns) {
      for (const k of [c.key, ...c.subs.map((x) => x.key)]) groupOf.set(k, [...(groupOf.get(k) ?? []), i]);
    }
  });
  const rowBy = new Map(plan.rows.map((r) => [r.personId, r]));
  const out = new Map<number, string>();
  const already: number[] = [];
  for (const [personId, keys] of suggested) {
    const r = rowBy.get(personId);
    if (!r || keep.has(personId)) continue;
    const score = new Map<number, number>();
    for (const k of new Set(keys)) for (const i of groupOf.get(k) ?? []) score.set(i, (score.get(i) ?? 0) + 1);
    if (!score.size) continue;
    const best = [...score].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
    const key = plan.groups[best].key;
    if (r.groupKey !== key) out.set(personId, key);
    else already.push(personId);
  }
  return { moves: out, already };
}
