'use client';

/**
 * Meeting Plan IV's Board (Plans/Meeting-Plan-IV.md; the prototype in prototypes/meeting-plan-IV/board.html is the
 * design reference). One requirement at a time: the plan is a pile of requirement cards, a scout can be on any number
 * of them, and a cluster letter (A–L) tagged on cards says who is "assigned"; an unclustered card is a suggestion.
 * Minutes count assigned cards only and are a quiet number, never a block. Retakes are allowed and marked.
 *
 * Rearranging: drag a scout chip to another card to move them (Ctrl or Alt + drag, or "Also add", keeps them on
 * both); drag a chip onto the scout list to take them off. Without a mouse: press a chip (or a scout in the list) to
 * pick them up, then "Move here" / "Add here" on a card. Every change saves at once and Undo walks it back.
 *
 * Rights: Edit moves scouts; Seed (the planning team) adds and removes cards, tags clusters, names them, and switches
 * the meeting between this and the group plan. A viewer sees the plan with no controls.
 */
import { useCallback, useMemo, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/app/_components/button';
import { Drawer } from '@/app/_components/drawer';
import {
  CLUSTER_LETTERS,
  addScout,
  bookOrder,
  cardBands,
  moveScout,
  prefillScouts,
  scoutLoad,
  type ClusterLetter,
  type PlanCard
} from '@/lib/plan-iv';
import type { BoardData, BoardRequirement, BoardScout } from '@/lib/plan-iv-board';
import type { PlanOp } from '@/lib/plan-iv-db';
import { planClusterTeacherAction, planOpAction, planStartFromSuggestionsAction } from './plan-iv-actions';
import { PlanGrid } from './plan-grid';
import { clusterTeachers, clustersInUse, STATE_WORDS, type ClusterTeachersData } from '@/lib/plan-iv-teachers';
import styles from './plan-board.module.css';

type Labels = Partial<Record<ClusterLetter, string>>;
type Snapshot = { cards: PlanCard[]; labels: Labels };
type Held = { personId: number; from: string | null };

// The planner's own display choices (card order, Board or Grid), remembered in this browser.
const prefListeners = new Set<() => void>();
function subscribePrefs(fn: () => void) {
  prefListeners.add(fn);
  window.addEventListener('storage', fn);
  return () => {
    prefListeners.delete(fn);
    window.removeEventListener('storage', fn);
  };
}
function readPref<T extends string>(key: string, alt: T, fallback: T): T {
  try {
    return localStorage.getItem(key) === alt ? alt : fallback;
  } catch {
    return fallback;
  }
}
function writePref(key: string, v: string) {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* private mode: this page only */
  }
  prefListeners.forEach((fn) => fn());
}
const ORDER_KEY = 't79-plan-iv-order';
const VIEW_KEY = 't79-plan-iv-view';
const readOrder = () => readPref<'book' | 'cluster'>(ORDER_KEY, 'cluster', 'book');
const readView = () => readPref<'board' | 'grid'>(VIEW_KEY, 'grid', 'board');
const writeOrder = (v: 'book' | 'cluster') => writePref(ORDER_KEY, v);

const RANK_CLASS: Record<string, string> = {
  scout: 'rkScout',
  tenderfoot: 'rkTenderfoot',
  'second-class': 'rkSecond',
  'first-class': 'rkFirst',
  star: 'rkStar',
  life: 'rkLife',
  eagle: 'rkEagle'
};
/** "Finn Albrecht" → "Finn A." */
function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
}
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export interface PlanBoardProps {
  entryId: number;
  dayLabel: string;
  title: string;
  weeks: { entryId: number; dayLabel: string; current: boolean }[];
  data: BoardData;
  cards: PlanCard[];
  labels: Labels;
  canEdit: boolean;
  canSeed: boolean;
  evening: number;
  teachers: ClusterTeachersData;
  /** "pid|key": what a family took off their scout's plan. */
  offs: string[];
}

export function PlanBoard(props: PlanBoardProps) {
  const { entryId, data, canEdit, canSeed, evening } = props;
  const router = useRouter();
  const [plan, setPlan] = useState<Snapshot>({ cards: props.cards, labels: props.labels });
  const [undo, setUndo] = useState<{ label: string; before: Snapshot; inverse: PlanOp[] }[]>([]);
  // A refresh (Start from Suggestions, a failed save) brings the saved plan: it replaces ours, and Undo starts over.
  const [served, setServed] = useState(props.cards);
  if (served !== props.cards) {
    setServed(props.cards);
    setPlan({ cards: props.cards, labels: props.labels });
    setUndo([]);
  }
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [held, setHeld] = useState<Held | null>(null);
  const [holdMode, setHoldMode] = useState<'move' | 'add'>('move');
  const [spot, setSpot] = useState<ClusterLetter | null>(null);
  const [dialog, setDialog] = useState<{ kind: 'card' | 'scout'; key: string } | { kind: 'req' } | { kind: 'teacher'; letter: ClusterLetter } | null>(null);
  const [tslots, setTslots] = useState(props.teachers.slots);
  const [servedT, setServedT] = useState(props.teachers);
  if (servedT !== props.teachers) {
    setServedT(props.teachers);
    setTslots(props.teachers.slots);
  }
  const tdata: ClusterTeachersData = { ...props.teachers, slots: tslots };
  const [starting, setStarting] = useState(false);
  const order = useSyncExternalStore(subscribePrefs, readOrder, () => 'book' as const);
  const view = useSyncExternalStore(subscribePrefs, readView, () => 'board' as const);
  const drag = useRef<Held | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const reqBy = useMemo(() => new Map(data.requirements.map((r) => [r.key, r])), [data.requirements]);
  const scoutBy = useMemo(() => new Map(data.scouts.map((s) => [s.personId, s])), [data.scouts]);
  const needs = useMemo(() => new Set(data.needs), [data.needs]);
  const holds = useMemo(() => new Set(data.has), [data.has]);
  const offs = useMemo(() => new Set(props.offs), [props.offs]);
  const cards = plan.cards;
  const cardOf = (key: string) => cards.find((c) => c.key === key) ?? null;
  const code = (key: string) => reqBy.get(key)?.display ?? key;
  const nameOf = (pid: number) => scoutBy.get(pid)?.name ?? 'That scout';

  /** One change: shown at once, saved in order, walked back with a message if the save is refused. */
  const commit = useCallback(
    (label: string, op: PlanOp, next: Snapshot, inverse: PlanOp[], before: Snapshot) => {
      setProblem(null);
      setPlan(next);
      setUndo((u) => [...u.slice(-49), { label, before, inverse }]);
      setNotice(label);
      queue.current = queue.current.then(async () => {
        const res = await planOpAction({ entryId, op }).catch(() => ({ ok: false as const, error: 'That didn’t save. Check your connection and try again.' }));
        if (!res.ok) {
          setPlan(before);
          setUndo((u) => u.filter((x) => x.before !== before));
          setNotice(null);
          setProblem(res.error);
        }
      });
    },
    [entryId]
  );

  const undoLast = () => {
    const last = undo[undo.length - 1];
    if (!last) return;
    setUndo((u) => u.slice(0, -1));
    setPlan(last.before);
    setProblem(null);
    setNotice(`Undone: ${last.label}`);
    queue.current = queue.current.then(async () => {
      for (const op of last.inverse) {
        const res = await planOpAction({ entryId, op }).catch(() => ({ ok: false as const, error: 'That didn’t undo. Refresh the page.' }));
        if (!res.ok) {
          setProblem(res.error);
          router.refresh();
          return;
        }
      }
    });
  };

  // ── the changes ──
  const retakeNote = (pid: number, key: string) => (holds.has(`${pid}|${key}`) ? ` (already signed off: a retake)` : '');
  const move = (pid: number, from: string, to: string) => {
    if (from === to) return;
    if (cardOf(to)?.scoutIds.includes(pid)) return setProblem(`${nameOf(pid)} is already on ${code(to)}.`);
    const before = plan;
    commit(`${nameOf(pid)} moved to ${code(to)}${retakeNote(pid, to)}`, { op: 'move_scout', person: pid, from, to }, { ...plan, cards: moveScout(cards, pid, from, to) }, [{ op: 'move_scout', person: pid, from: to, to: from }], before);
  };
  const add = (pid: number, to: string) => {
    if (cardOf(to)?.scoutIds.includes(pid)) return setProblem(`${nameOf(pid)} is already on ${code(to)}.`);
    const before = plan;
    commit(`${nameOf(pid)} added to ${code(to)}${retakeNote(pid, to)}`, { op: 'add_scout', person: pid, key: to }, { ...plan, cards: addScout(cards, pid, to) }, [{ op: 'remove_scout', person: pid, key: to }], before);
  };
  const takeOff = (pid: number, key: string) => {
    const before = plan;
    const next = cards.map((c) => (c.key === key ? { ...c, scoutIds: c.scoutIds.filter((id) => id !== pid) } : c));
    commit(`${nameOf(pid)} taken off ${code(key)}`, { op: 'remove_scout', person: pid, key }, { ...plan, cards: next }, [{ op: 'add_scout', person: pid, key }], before);
  };
  const removeCard = (key: string) => {
    const c = cardOf(key);
    if (!c) return;
    const before = plan;
    commit(`${code(key)} removed from the plan`, { op: 'remove_card', key }, { ...plan, cards: cards.filter((x) => x.key !== key) }, [{ op: 'add_card', key, scouts: c.scoutIds, cluster: c.cluster }], before);
  };
  const addCard = (key: string) => {
    const r = reqBy.get(key);
    if (!r || cardOf(key)) return;
    const scouts = prefillScouts(r, data.scouts.map((s) => ({ id: s.personId, workingOnRankId: s.workingOnRankId })), needs, holds);
    const before = plan;
    commit(
      `${code(key)} added${scouts.length ? ` with ${plural(scouts.length, 'scout')}` : ''}`,
      { op: 'add_card', key, scouts, cluster: null },
      { ...plan, cards: [...cards, { key, cluster: null, scoutIds: scouts }] },
      [{ op: 'remove_card', key }],
      before
    );
  };
  const setCluster = (key: string, letter: ClusterLetter | null) => {
    const c = cardOf(key);
    if (!c || c.cluster === letter) return;
    const before = plan;
    commit(
      letter ? `${code(key)} in cluster ${letter}` : `${code(key)} out of its cluster`,
      { op: 'set_cluster', keys: [key], cluster: letter },
      { ...plan, cards: cards.map((x) => (x.key === key ? { ...x, cluster: letter } : x)) },
      [{ op: 'set_cluster', keys: [key], cluster: c.cluster }],
      before
    );
  };
  const setLabel = (letter: ClusterLetter, label: string) => {
    const clean = label.trim().slice(0, 24);
    if ((plan.labels[letter] ?? '') === clean) return;
    const before = plan;
    const labels = { ...plan.labels };
    if (clean) labels[letter] = clean;
    else delete labels[letter];
    commit(clean ? `Cluster ${letter} named ${clean}` : `Cluster ${letter}'s name cleared`, { op: 'label', letter, label: clean }, { ...plan, labels }, [{ op: 'label', letter, label: plan.labels[letter] ?? '' }], before);
  };
  const switchToGroups = async () => {
    const res = await planOpAction({ entryId, op: { op: 'set_model', model: 'groups' } });
    if (!res.ok) return setProblem(res.error);
    router.refresh();
  };
  const startFromSuggestions = async () => {
    setStarting(true);
    const res = await planStartFromSuggestionsAction({ entryId });
    setStarting(false);
    if (!res.ok) return setProblem(res.error);
    router.refresh();
  };

  // ── a cluster's teachers: saved at once, not on the Undo list (a teacher is a person's yes, not the plan) ──
  const setTeacher = (letter: ClusterLetter, personId: number, on: boolean) => {
    const before = tslots;
    const who = props.teachers.pool.find((t) => t.personId === personId)?.name ?? 'Someone';
    setTslots(on ? [...tslots, { letter, personId, since: new Date().toISOString() }] : tslots.filter((t) => !(t.letter === letter && t.personId === personId)));
    setProblem(null);
    setNotice(on ? `${who} teaching cluster ${letter}` : `${who} off cluster ${letter}`);
    queue.current = queue.current.then(async () => {
      const res = await planClusterTeacherAction({ entryId, letter, personId, on }).catch(() => ({ ok: false as const, error: 'That didn’t save. Try again.' }));
      if (!res.ok) {
        setTslots(before);
        setProblem(res.error);
      }
    });
  };

  // ── holding a scout (tap / keyboard) ──
  const pick = (pid: number, from: string | null) => {
    if (!canEdit) return;
    if (held && held.personId === pid && held.from === from) return setHeld(null);
    setHeld({ personId: pid, from });
    setHoldMode(from ? 'move' : 'add');
  };
  const dropHeld = (key: string) => {
    if (!held) return;
    if (held.from && holdMode === 'move') {
      move(held.personId, held.from, key);
      setHeld(null);
    } else add(held.personId, key);
  };

  // ── drag ──
  const onDragStart = (e: DragEvent, pid: number, from: string | null) => {
    drag.current = { personId: pid, from };
    e.dataTransfer.setData('text/plain', String(pid));
    e.dataTransfer.effectAllowed = from ? 'copyMove' : 'copy';
  };
  const copying = (e: DragEvent) => !drag.current?.from || e.ctrlKey || e.altKey;
  const onCardDrop = (e: DragEvent, key: string) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    e.preventDefault();
    if (copying(e) || !d.from) add(d.personId, key);
    else move(d.personId, d.from, key);
  };
  const onRailDrop = (e: DragEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.from) return;
    e.preventDefault();
    takeOff(d.personId, d.from);
  };

  // ── derived ──
  const bands = cardBands(cards, reqBy, order, plan.labels);
  const onPlan = new Set(cards.flatMap((c) => c.scoutIds));
  const loads = new Map(data.scouts.map((s) => [s.personId, scoutLoad(cards, reqBy, s.personId, evening)]));
  const overCount = [...loads.values()].filter((l) => l.over).length;
  const retakes = cards.reduce((n, c) => n + c.scoutIds.filter((id) => holds.has(`${id}|${c.key}`)).length, 0);
  const clusters = clustersInUse(tdata, cards).map((l) => {
    const mine = cards.filter((c) => c.cluster === l);
    const ids = new Set(mine.flatMap((c) => c.scoutIds));
    return { letter: l, cards: mine, scouts: ids.size, min: mine.reduce((n, c) => n + (reqBy.get(c.key)?.minutes ?? 0), 0), teachers: clusterTeachers(tdata, l, cards, plan.labels) };
  });
  const heldName = held ? nameOf(held.personId) : '';

  return (
    <div className={cx(styles.board, held && styles.holding)}>
      <header className={styles.head}>
        <div>
          <p className={styles.kicker}>Meeting plan</p>
          <h1 className={styles.title}>{props.dayLabel}</h1>
          <p className={styles.sum}>
            <b>{plural(cards.length, 'requirement')}</b> · {plural(onPlan.size, 'scout')}
            {overCount ? ` · ${overCount} over ${evening} min` : ''}
            {retakes ? ` · ↻ ${plural(retakes, 'retake')}` : ''}
            {data.scouts.length - onPlan.size ? ` · ${data.scouts.length - onPlan.size} with nothing yet` : ''}
          </p>
        </div>
        <div className={styles.headEnd}>
          {props.weeks.length > 1 ? (
            <nav className={styles.weeks} aria-label="Meetings">
              {props.weeks.map((w) => (
                <Link key={w.entryId} href={`/planner?meeting=${w.entryId}`} className={styles.week} aria-current={w.current ? 'page' : undefined}>
                  {w.dayLabel}
                </Link>
              ))}
            </nav>
          ) : null}
          <div className={styles.tools}>
            <span className={styles.seg} role="group" aria-label="View">
              <button type="button" aria-pressed={view === 'board'} onClick={() => writePref(VIEW_KEY, 'board')}>
                Board
              </button>
              <button type="button" aria-pressed={view === 'grid'} onClick={() => writePref(VIEW_KEY, 'grid')}>
                Grid
              </button>
            </span>
            <span className={styles.seg} role="group" aria-label="Card order" hidden={view === 'grid'}>
              <button type="button" aria-pressed={order === 'book'} onClick={() => writeOrder('book')}>
                Book order
              </button>
              <button type="button" aria-pressed={order === 'cluster'} onClick={() => writeOrder('cluster')}>
                By cluster
              </button>
            </span>
            <a href={`/planner/print/${entryId}`} className={styles.week} target="_blank" rel="noopener">
              Print PDF
            </a>
            {canEdit || canSeed ? (
              <Button variant="secondary" size="sm" onClick={undoLast} disabled={!undo.length} title={undo.length ? `Undo: ${undo[undo.length - 1].label}` : 'Nothing to undo'}>
                Undo
              </Button>
            ) : null}
            {canSeed ? (
              <Button size="sm" onClick={() => setDialog({ kind: 'req' })}>
                + Requirement
              </Button>
            ) : null}
          </div>
        </div>
      </header>

      <p className={styles.status} role="status" aria-live="polite">
        {problem ? null : notice}
      </p>
      {problem ? (
        <p className={styles.problem} role="alert">
          {problem}
        </p>
      ) : null}

      {!cards.length ? (
        <div className={styles.empty}>
          <p>Nothing is on this plan yet.</p>
          {canSeed ? (
            <div className={styles.emptyActions}>
              <Button onClick={startFromSuggestions} disabled={starting}>
                {starting ? 'Adding what Suggestions proposes…' : 'Start from Suggestions'}
              </Button>
              <Button variant="secondary" onClick={() => setDialog({ kind: 'req' })}>
                + Requirement
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {view === 'grid' ? (
        <PlanGrid
          cards={bookOrder(cards, reqBy)}
          reqBy={reqBy}
          scouts={data.scouts}
          needs={needs}
          holds={holds}
          loads={loads}
          evening={evening}
          canEdit={canEdit}
          canSeed={canSeed}
          onToggle={(pid, key, on) => (on ? add(pid, key) : takeOff(pid, key))}
          onMenu={(key) => setDialog({ kind: 'card', key })}
        />
      ) : null}

      <div className={styles.layout} hidden={view === 'grid'}>
        <div className={styles.pile} aria-label="Requirements on the plan">
          {bands.map((b, n) => (
            <section key={`${b.title}-${n}`} className={styles.band} aria-labelledby={`plan-band-${n}`}>
              <h2 className={styles.bandH} id={`plan-band-${n}`}>
                {b.cluster ? <span className={cx(styles.dot, styles[`c${b.cluster}`])} aria-hidden="true" /> : null}
                {b.title}
              </h2>
              <div className={styles.cards}>
                {b.items.map((c) => (
                  <CardView
                    key={c.key}
                    card={c}
                    req={reqBy.get(c.key)}
                    label={c.cluster ? plan.labels[c.cluster] : undefined}
                    dim={spot != null && c.cluster !== spot}
                    scoutBy={scoutBy}
                    holds={holds}
                    offs={offs}
                    needs={needs}
                    loads={loads}
                    evening={evening}
                    held={held}
                    holdMode={holdMode}
                    canEdit={canEdit}
                    canSeed={canSeed}
                    onPick={pick}
                    onDropHeld={dropHeld}
                    onRemove={() => removeCard(c.key)}
                    onMenu={() => setDialog({ kind: 'card', key: c.key })}
                    onAddScout={() => setDialog({ kind: 'scout', key: c.key })}
                    onDragStart={onDragStart}
                    onDrop={onCardDrop}
                    copying={copying}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>

        <aside
          className={styles.rail}
          aria-label="Scouts and clusters"
          onDragOver={(e) => {
            if (drag.current?.from) {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
            }
          }}
          onDrop={onRailDrop}
        >
          {clusters.length ? (
            <>
              <h2 className={styles.railH}>Clusters</h2>
              <ul className={styles.clusters}>
                {clusters.map((c) => (
                  <li key={c.letter}>
                    <button
                      type="button"
                      className={cx(styles.dot, styles.dotBtn, styles[`c${c.letter}`])}
                      aria-pressed={spot === c.letter}
                      aria-label={`Show only cluster ${c.letter}`}
                      onClick={() => setSpot(spot === c.letter ? null : c.letter)}
                    >
                      {c.letter}
                    </button>
                    <div>
                      <div className={styles.clName}>{plan.labels[c.letter] || c.cards.map((x) => code(x.key)).join(', ')}</div>
                      <div className={styles.clMeta}>
                        {plan.labels[c.letter] ? `${c.cards.map((x) => code(x.key)).join(', ')} · ` : ''}
                        {plural(c.scouts, 'scout')} · {c.min} min
                      </div>
                      <ul className={styles.teachers} aria-label={`Cluster ${c.letter}'s teachers`}>
                        {c.teachers.map((t) => (
                          <li key={t.personId} className={styles.teacher}>
                            <span>{t.name}</span> <span className={cx(styles.tState, styles[`ts_${t.state}`])}>{STATE_WORDS[t.state]}</span>
                            {canEdit ? (
                              <button type="button" className={styles.x} aria-label={`Take ${t.name} off cluster ${c.letter}`} onClick={() => setTeacher(c.letter, t.personId, false)}>
                                ×
                              </button>
                            ) : null}
                          </li>
                        ))}
                        {!c.teachers.length ? <li className={styles.needsTeacher}>Needs a teacher</li> : null}
                      </ul>
                      {canEdit ? (
                        <button type="button" className={styles.linkBtn} onClick={() => setDialog({ kind: 'teacher', letter: c.letter })}>
                          + Teacher
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <h2 className={cx(styles.railH, clusters.length > 0 && styles.railGap)}>
            Scouts <span className={styles.railHint}>in a cluster · min</span>
          </h2>
          <ul className={styles.roster}>
            {data.scouts.map((s) => {
              const l = loads.get(s.personId)!;
              const mine = held?.personId === s.personId;
              return (
                <li key={s.personId}>
                  <button
                    type="button"
                    className={cx(styles.who, !l.n && styles.idle, mine && styles.mine)}
                    draggable={canEdit}
                    onDragStart={(e) => onDragStart(e, s.personId, null)}
                    onClick={() => pick(s.personId, null)}
                    disabled={!canEdit}
                    title={`${s.rankLabel} · ${l.min} of ${evening} min in clusters${l.unknown ? `, ${l.unknown} with no estimate` : ''}`}
                    aria-label={`${s.name}, ${l.nIn} of ${plural(l.n, 'requirement')} in a cluster, ${l.min} minutes${l.over ? `, over ${evening}` : ''}`}
                  >
                    <span className={styles.nm}>{s.name}</span>
                    <span className={styles.n}>
                      {l.n ? (
                        <>
                          <b>{l.nIn}</b>/{l.n}
                        </>
                      ) : null}
                    </span>
                    <span className={styles.mn}>{l.n ? l.over ? <span className={styles.over}>{l.min}</span> : `${l.min}${l.unknown ? '+' : ''}` : '–'}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {canSeed ? (
            <p className={styles.switchBack}>
              <button type="button" className={styles.linkBtn} onClick={switchToGroups}>
                Switch this meeting back to the group plan
              </button>
            </p>
          ) : null}
        </aside>
      </div>

      {held ? (
        <div className={styles.hold} role="region" aria-label="Holding a scout">
          <div className={styles.holdIn}>
            <b>{heldName}</b>
            <span className={cx(styles.holdLoad, loads.get(held.personId)?.over && styles.holdOver)}>
              {loads.get(held.personId)?.min ?? 0} of {evening} min in clusters
            </span>
            <span className={styles.holdEnd}>
              {held.from ? (
                <>
                  <span className={styles.segDark} role="group" aria-label="A card's button">
                    <button type="button" aria-pressed={holdMode === 'move'} onClick={() => setHoldMode('move')}>
                      Move
                    </button>
                    <button type="button" aria-pressed={holdMode === 'add'} onClick={() => setHoldMode('add')}>
                      Also add
                    </button>
                  </span>
                  <button
                    type="button"
                    className={styles.holdBtn}
                    onClick={() => {
                      takeOff(held.personId, held.from!);
                      setHeld(null);
                    }}
                  >
                    Take off {code(held.from)}
                  </button>
                </>
              ) : (
                <span>Choose cards to add them to</span>
              )}
              <button type="button" className={styles.holdBtn} onClick={() => setHeld(null)}>
                Done
              </button>
            </span>
          </div>
        </div>
      ) : null}

      {dialog?.kind === 'req' ? (
        <ReqPicker requirements={data.requirements} onPlan={new Set(cards.map((c) => c.key))} needers={(key) => data.scouts.filter((s) => needs.has(`${s.personId}|${key}`)).length} onPick={addCard} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === 'teacher' ? (
        <TeacherPicker
          title={`A teacher for cluster ${dialog.letter}${plan.labels[dialog.letter] ? ` · ${plan.labels[dialog.letter]}` : ''}`}
          pool={props.teachers.pool}
          on={new Set(tslots.filter((t) => t.letter === dialog.letter).map((t) => t.personId))}
          elsewhere={(pid) => tslots.filter((t) => t.letter !== dialog.letter && t.personId === pid).map((t) => t.letter)}
          onPick={(pid) => {
            setTeacher(dialog.letter, pid, true);
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'scout' && cardOf(dialog.key) ? (
        <ScoutPicker
          title={`Add a scout to ${code(dialog.key)}`}
          scouts={data.scouts}
          on={new Set(cardOf(dialog.key)!.scoutIds)}
          status={(pid) => (holds.has(`${pid}|${dialog.key}`) ? 'has' : needs.has(`${pid}|${dialog.key}`) ? 'needs' : 'other')}
          onPick={(pid) => add(pid, dialog.key)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'card' && cardOf(dialog.key) ? (
        <CardMenu
          card={cardOf(dialog.key)!}
          req={reqBy.get(dialog.key)}
          labels={plan.labels}
          used={new Set(cards.map((c) => c.cluster).filter((l): l is ClusterLetter => l != null))}
          onCluster={(l) => setCluster(dialog.key, l)}
          onLabel={setLabel}
          onRemove={() => {
            removeCard(dialog.key);
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}

function CardView(p: {
  card: PlanCard;
  req: BoardRequirement | undefined;
  label: string | undefined;
  dim: boolean;
  scoutBy: Map<number, BoardScout>;
  holds: Set<string>;
  offs: Set<string>;
  needs: Set<string>;
  loads: Map<number, { over: boolean; min: number }>;
  evening: number;
  held: Held | null;
  holdMode: 'move' | 'add';
  canEdit: boolean;
  canSeed: boolean;
  onPick: (pid: number, from: string | null) => void;
  onDropHeld: (key: string) => void;
  onRemove: () => void;
  onMenu: () => void;
  onAddScout: () => void;
  onDragStart: (e: DragEvent, pid: number, from: string | null) => void;
  onDrop: (e: DragEvent, key: string) => void;
  copying: (e: DragEvent) => boolean;
}) {
  const { card, req } = p;
  const [over, setOver] = useState(false);
  const h = p.held;
  const status = h ? (card.scoutIds.includes(h.personId) ? 'on' : p.holds.has(`${h.personId}|${card.key}`) ? 'has' : p.needs.has(`${h.personId}|${card.key}`) ? 'needs' : 'other') : null;
  const display = req?.display ?? card.key;
  return (
    <article
      className={cx(styles.card, card.cluster && styles.tagged, card.cluster && styles[`c${card.cluster}`], p.dim && styles.dim, over && styles.dropOver)}
      aria-label={`${display} ${req?.label ?? ''}, ${plural(card.scoutIds.length, 'scout')}${card.cluster ? `, cluster ${card.cluster}` : ''}`}
      onDragOver={(e) => {
        if (!p.canEdit) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = p.copying(e) ? 'copy' : 'move';
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
      }}
      onDrop={(e) => {
        setOver(false);
        p.onDrop(e, card.key);
      }}
    >
      <div className={styles.cardHead}>
        {p.canSeed ? (
          <button type="button" className={cx(styles.dot, styles.dotBtn, card.cluster && styles[`c${card.cluster}`], !card.cluster && styles.dotEmpty)} onClick={p.onMenu} aria-label={`Cluster for ${display}${card.cluster ? `, now ${card.cluster}` : ''}`}>
            {card.cluster ?? ''}
          </button>
        ) : card.cluster ? (
          <span className={cx(styles.dot, styles[`c${card.cluster}`])}>{card.cluster}</span>
        ) : null}
        <span className={styles.ttl} title={req?.label}>
          <span className={styles.code}>{display}</span> {req?.label}
        </span>
        <span className={styles.meta}>{status && status !== 'other' ? { on: 'on it', needs: 'needs it', has: '✓ has it' }[status] : `${req?.minutes ?? '?'} min`}</span>
        {p.canSeed ? (
          <button type="button" className={styles.x} onClick={p.onRemove} aria-label={`Remove ${display} from the plan`} title="Remove from the plan">
            ×
          </button>
        ) : null}
      </div>
      {p.label ? <div className={styles.with}>{p.label}</div> : null}
      <div className={styles.chips}>
        {card.scoutIds.map((pid) => {
          const s = p.scoutBy.get(pid);
          const retake = p.holds.has(`${pid}|${card.key}`);
          const mine = h?.personId === pid;
          const off = p.offs.has(`${pid}|${card.key}`);
          const name = s?.name ?? 'A scout no longer active';
          return (
            <button
              key={pid}
              type="button"
              className={cx(styles.chip, retake ? styles.retake : styles[RANK_CLASS[s?.rankId ?? ''] ?? 'rkNew'], mine && styles.chipMine, off && styles.off)}
              draggable={p.canEdit}
              onDragStart={(e) => p.onDragStart(e, pid, card.key)}
              onClick={() => p.onPick(pid, card.key)}
              disabled={!p.canEdit}
              title={`${name} · ${s?.rankLabel ?? ''}`}
              aria-label={`${name}${retake ? ', already signed off: a retake' : ''}${off ? ', family said not this week' : ''}${p.loads.get(pid)?.over ? `, ${p.loads.get(pid)!.min} of ${p.evening} minutes in clusters` : ''}${p.canEdit ? ', pick up' : ''}`}
            >
              {retake ? <span aria-hidden="true">↻</span> : null}
              <span>{shortName(name)}</span>
              {retake ? <span className={styles.flag}>retake?</span> : null}
              {off ? <span className={styles.flag}>family: not this week</span> : null}
            </button>
          );
        })}
        {p.canEdit ? (
          <button type="button" className={styles.plus} onClick={p.onAddScout} aria-label={`Add a scout to ${display}`}>
            +
          </button>
        ) : null}
      </div>
      {h && status !== 'on' ? (
        <button type="button" className={styles.dropBtn} onClick={() => p.onDropHeld(card.key)}>
          {h.from && p.holdMode === 'move' ? 'Move here' : 'Add here'}
        </button>
      ) : null}
    </article>
  );
}

function ReqPicker(p: { requirements: BoardRequirement[]; onPlan: Set<string>; needers: (key: string) => number; onPick: (key: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows = p.requirements.filter((r) => !words.length || words.every((w) => `${r.display} ${r.label} ${r.source}`.toLowerCase().includes(w))).slice(0, 80);
  return (
    <Drawer title="Add a requirement" sub="It comes with the scouts working on that rank (or badge) who still need it." onClose={p.onClose}>
      <input type="search" className={styles.search} placeholder="Search by rank, badge or number…" aria-label="Search requirements" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <ul className={styles.pickList}>
        {rows.map((r) => {
          const on = p.onPlan.has(r.key);
          const n = p.needers(r.key);
          return (
            <li key={r.key}>
              <button type="button" className={styles.pickRow} disabled={on} onClick={() => p.onPick(r.key)}>
                <span className={styles.code}>{r.display}</span> <span className={styles.pickLabel}>{r.label}</span>
                <span className={styles.pickMeta}>{on ? 'on the plan' : `${n ? `${plural(n, 'scout')} · ` : ''}${r.minutes ?? '?'} min`}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </Drawer>
  );
}

function ScoutPicker(p: { title: string; scouts: BoardScout[]; on: Set<number>; status: (pid: number) => 'has' | 'needs' | 'other'; onPick: (pid: number) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rank = { needs: 0, other: 1, has: 2 } as const;
  const rows = p.scouts
    .filter((s) => !p.on.has(s.personId) && (!words.length || words.every((w) => s.name.toLowerCase().includes(w))))
    .sort((a, b) => rank[p.status(a.personId)] - rank[p.status(b.personId)]);
  return (
    <Drawer title={p.title} sub="Scouts who need it come first. Adding someone who already has it is allowed: it's marked as a retake." onClose={p.onClose}>
      <input type="search" className={styles.search} placeholder="Search by name…" aria-label="Search scouts" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <ul className={styles.pickList}>
        {rows.map((s) => {
          const st = p.status(s.personId);
          return (
            <li key={s.personId}>
              <button type="button" className={styles.pickRow} onClick={() => p.onPick(s.personId)}>
                <span className={styles.pickLabel}>{s.name}</span>
                <span className={cx(styles.pickMeta, st === 'has' && styles.pickWarn)}>{st === 'needs' ? 'needs it' : st === 'has' ? '✓ has it: a retake' : s.rankLabel}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </Drawer>
  );
}

function TeacherPicker(p: { title: string; pool: ClusterTeachersData['pool']; on: Set<number>; elsewhere: (pid: number) => ClusterLetter[]; onPick: (pid: number) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows = p.pool
    .filter((t) => !p.on.has(t.personId) && (!words.length || words.every((w) => t.name.toLowerCase().includes(w))))
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'adult' ? -1 : 1));
  return (
    <Drawer title={p.title} sub="Adults first, then Junior Leaders. Someone already on another cluster can teach two." onClose={p.onClose}>
      <input type="search" className={styles.search} placeholder="Search by name…" aria-label="Search teachers" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <ul className={styles.pickList}>
        {rows.map((t) => {
          const other = p.elsewhere(t.personId);
          return (
            <li key={t.personId}>
              <button type="button" className={styles.pickRow} onClick={() => p.onPick(t.personId)}>
                <span className={styles.pickLabel}>{t.name}</span>
                <span className={cx(styles.pickMeta, other.length > 0 && styles.pickWarn)}>{other.length ? `teaching ${other.join(', ')}` : t.kind === 'junior' ? 'Junior Leader' : ''}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </Drawer>
  );
}

function CardMenu(p: {
  card: PlanCard;
  req: BoardRequirement | undefined;
  labels: Labels;
  used: Set<ClusterLetter>;
  onCluster: (l: ClusterLetter | null) => void;
  onLabel: (l: ClusterLetter, label: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(p.card.cluster ? (p.labels[p.card.cluster] ?? '') : '');
  return (
    <Drawer title={`${p.req?.display ?? p.card.key} ${p.req?.label ?? ''}`} sub="A cluster is a letter on cards that run together: everyone on them is assigned." onClose={p.onClose}>
      <div className={styles.letters} role="group" aria-label="Cluster">
        {CLUSTER_LETTERS.map((l) => (
          <button
            key={l}
            type="button"
            className={cx(styles.dot, styles.dotBig, styles[`c${l}`], !p.used.has(l) && styles.dotFree)}
            aria-pressed={p.card.cluster === l}
            title={p.labels[l] ? `${l} · ${p.labels[l]}` : p.used.has(l) ? `${l} · in use` : `${l} · not used yet`}
            onClick={() => {
              p.onCluster(l);
              setName(p.labels[l] ?? '');
            }}
          >
            {l}
          </button>
        ))}
        <button type="button" className={styles.noneBtn} aria-pressed={!p.card.cluster} onClick={() => p.onCluster(null)}>
          None
        </button>
      </div>
      {p.card.cluster ? (
        <label className={styles.nameRow}>
          <span>Cluster {p.card.cluster}&rsquo;s name</span>
          <input
            type="text"
            maxLength={24}
            value={name}
            placeholder="optional"
            onChange={(e) => setName(e.target.value)}
            onBlur={() => p.onLabel(p.card.cluster!, name)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') p.onLabel(p.card.cluster!, name);
            }}
          />
        </label>
      ) : null}
      <p className={styles.menuFoot}>
        <Button variant="danger" size="sm" onClick={p.onRemove}>
          Remove from the plan
        </Button>
      </p>
    </Drawer>
  );
}
