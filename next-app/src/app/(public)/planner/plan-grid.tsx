'use client';

/**
 * Meeting Plan IV's Grid (prototypes/meeting-plan-IV/grid.html): every scout against every requirement on the plan,
 * in book order. A cell is the thing you press: on the plan → off, off → on (with the retake mark when they already
 * have it). A column's head opens that card's cluster menu. Same plan, same saves, same Undo as the Board.
 *
 * Cells: a solid square in the cluster's colour = assigned; a hatched square = on the plan, no cluster yet (a
 * suggestion); a dot = needs it; ✓ = has it. The right column is the scout's assigned minutes.
 */
import type { ClusterLetter, PlanCard, ScoutLoad } from '@/lib/plan-iv';
import type { BoardRequirement, BoardScout } from '@/lib/plan-iv-board';
import styles from './plan-grid.module.css';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
const CL: Record<ClusterLetter, string> = { A: 'cA', B: 'cB', C: 'cC', D: 'cD', E: 'cE', F: 'cF', G: 'cG', H: 'cH', I: 'cI', J: 'cJ', K: 'cK', L: 'cL' };

export function PlanGrid(p: {
  cards: PlanCard[];
  reqBy: Map<string, BoardRequirement>;
  scouts: BoardScout[];
  needs: Set<string>;
  holds: Set<string>;
  loads: Map<number, ScoutLoad>;
  evening: number;
  canEdit: boolean;
  canSeed: boolean;
  onToggle: (personId: number, key: string, on: boolean) => void;
  onMenu: (key: string) => void;
}) {
  const { cards, reqBy } = p;
  if (!cards.length) return null;
  return (
    <>
      <div className={styles.wrap}>
        <table className={styles.grid}>
          <caption className={styles.sr}>Scouts against the requirements on the plan</caption>
          <thead>
            <tr>
              <th scope="col" className={styles.corner}>
                Scout
              </th>
              {cards.map((c) => {
                const r = reqBy.get(c.key);
                const head = (
                  <>
                    <span className={cx(styles.tag, c.cluster && styles[CL[c.cluster]], !c.cluster && styles.tagNone)} aria-hidden="true">
                      {c.cluster ?? ''}
                    </span>
                    <span className={styles.cd}>{r?.display ?? c.key}</span>
                    <span className={styles.mn}>{r?.minutes ?? '?'}</span>
                  </>
                );
                return (
                  <th key={c.key} scope="col" title={`${r?.display ?? c.key} ${r?.label ?? ''} · ${r?.minutes ?? '?'} min${c.cluster ? ` · cluster ${c.cluster}` : ''}`}>
                    {p.canSeed ? (
                      <button type="button" className={styles.colBtn} onClick={() => p.onMenu(c.key)} aria-label={`${r?.display ?? c.key}: cluster and more`}>
                        {head}
                      </button>
                    ) : (
                      <span className={styles.colBtn}>{head}</span>
                    )}
                  </th>
                );
              })}
              <th scope="col" className={styles.numH} title="Minutes in clusters. What is only on the plan does not count.">
                min
              </th>
            </tr>
          </thead>
          <tbody>
            {p.scouts.map((s) => {
              const l = p.loads.get(s.personId);
              return (
                <tr key={s.personId}>
                  <th scope="row" className={styles.nm}>
                    {s.name}
                  </th>
                  {cards.map((c) => {
                    const on = c.scoutIds.includes(s.personId);
                    const has = p.holds.has(`${s.personId}|${c.key}`);
                    const needs = p.needs.has(`${s.personId}|${c.key}`);
                    const what = on ? (c.cluster ? `assigned, cluster ${c.cluster}` : 'on the plan, no cluster') : needs ? 'needs it' : has ? 'has it' : 'not on it';
                    const label = `${s.name}, ${reqBy.get(c.key)?.display ?? c.key}: ${what}${on && has ? ', a retake' : ''}`;
                    const mark = on ? (
                      <span className={cx(styles.on, has && styles.re, !has && c.cluster && styles.solid, !has && c.cluster && styles[CL[c.cluster]])}>{has ? '↻' : ''}</span>
                    ) : needs ? (
                      <span className={styles.need} />
                    ) : has ? (
                      <span className={styles.has}>✓</span>
                    ) : null;
                    return (
                      <td key={c.key}>
                        {p.canEdit ? (
                          <button type="button" className={styles.cell} aria-label={label} aria-pressed={on} onClick={() => p.onToggle(s.personId, c.key, !on)}>
                            {mark}
                          </button>
                        ) : (
                          <span className={styles.cell} aria-label={label} role="img">
                            {mark}
                          </span>
                        )}
                      </td>
                    );
                  })}
                  <td className={styles.num}>{l?.n ? l.over ? <span className={styles.over}>{l.min}</span> : `${l.min}${l.unknown ? '+' : ''}` : '–'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className={styles.legend} aria-hidden="true">
        <span>
          <span className={styles.cell}>
            <span className={styles.on} />
          </span>
          on the plan, no cluster yet
        </span>
        <span>
          <span className={styles.cell}>
            <span className={cx(styles.on, styles.solid, styles.cA)} />
          </span>
          in a cluster
        </span>
        <span>
          <span className={styles.cell}>
            <span className={styles.need} />
          </span>
          needs it
        </span>
        <span>
          <span className={styles.cell}>
            <span className={styles.has}>✓</span>
          </span>
          has it
        </span>
        <span>
          <span className={styles.cell}>
            <span className={cx(styles.on, styles.re)}>↻</span>
          </span>
          a retake
        </span>
        <span>The right column counts {p.evening} minutes&rsquo; worth of clustered requirements.</span>
      </p>
    </>
  );
}
