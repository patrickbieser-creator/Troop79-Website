/**
 * Meeting Plan IV (Plans/Meeting-Plan-IV.md): the pure rules of a plan made of requirement cards.
 *
 * A card is one requirement on the plan, keyed as the Suggestions engine keys it ('tenderfoot-3a', 'camping-4':
 * rank requirements and top-level merit badge numbers). A scout can be on any number of cards. A cluster is a letter
 * A–L tagged on whole cards; everyone on a clustered card is "assigned", everyone on an unclustered card is only a
 * suggestion. Minutes count assigned cards only. Nothing here refuses anything: retakes, over-the-evening and
 * missing estimates are warnings, and the leader decides.
 *
 * No database access, no React: the server actions, the Board and the Grid all read these.
 */
import { RANK_LABELS, RANK_ORDER } from '@/lib/advancement-report';

export const CLUSTER_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'] as const;
export type ClusterLetter = (typeof CLUSTER_LETTERS)[number];

export function isClusterLetter(x: unknown): x is ClusterLetter {
  return typeof x === 'string' && (CLUSTER_LETTERS as readonly string[]).includes(x);
}

export type PlanCard = { key: string; cluster: ClusterLetter | null; scoutIds: number[] };

/** What a card is about. minutes null = no teaching estimate in the catalog. */
export type CardRequirement =
  | { key: string; kind: 'rank'; rankId: string; code: string; minutes: number | null }
  | { key: string; kind: 'mb'; mbId: string; mbName: string; code: string; minutes: number | null };

/** "scoutId|key" pairs: a fast membership set for needs and holds. */
export type PairSet = ReadonlySet<string>;
const pair = (scoutId: number, key: string) => `${scoutId}|${key}`;

export type ScoutLoad = {
  /** assigned minutes (clustered cards with an estimate) */
  min: number;
  /** assigned cards with no estimate */
  unknown: number;
  /** cards the scout is on */
  n: number;
  /** of those, clustered (assigned) */
  nIn: number;
  /** assigned minutes exceed the evening */
  over: boolean;
};

export function scoutLoad(cards: readonly PlanCard[], reqs: ReadonlyMap<string, CardRequirement>, scoutId: number, evening: number): ScoutLoad {
  let min = 0, unknown = 0, n = 0, nIn = 0;
  for (const c of cards) {
    if (!c.scoutIds.includes(scoutId)) continue;
    n++;
    if (!c.cluster) continue;
    nIn++;
    const m = reqs.get(c.key)?.minutes ?? null;
    if (m == null) unknown++;
    else min += m;
  }
  return { min, unknown, n, nIn, over: min > evening };
}

export type PlanWarning =
  | { kind: 'retake'; scoutId: number; key: string }
  | { kind: 'over'; scoutId: number; min: number }
  | { kind: 'no-estimate'; key: string };

/**
 * Every warning on the plan, in a stable order: retakes card by card, then scouts over the evening (first seen
 * first), then assigned cards with no estimate. `holds` = requirements already signed off.
 */
export function planWarnings(cards: readonly PlanCard[], reqs: ReadonlyMap<string, CardRequirement>, holds: PairSet, evening: number): PlanWarning[] {
  const out: PlanWarning[] = [];
  for (const c of cards) for (const sid of c.scoutIds) if (holds.has(pair(sid, c.key))) out.push({ kind: 'retake', scoutId: sid, key: c.key });
  const seen = new Set<number>();
  for (const c of cards)
    for (const sid of c.scoutIds) {
      if (seen.has(sid)) continue;
      seen.add(sid);
      const l = scoutLoad(cards, reqs, sid, evening);
      if (l.over) out.push({ kind: 'over', scoutId: sid, min: l.min });
    }
  for (const c of cards) if (c.cluster && (reqs.get(c.key)?.minutes ?? null) == null) out.push({ kind: 'no-estimate', key: c.key });
  return out;
}

const RANK_AT = new Map<string, number>(RANK_ORDER.map((r, i) => [r, i]));
const byCode = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** Book order: ranks in rank order, then merit badges by name; requirement numbers in order inside each (3a, 4a, 10a). */
export function bookOrder<C extends PlanCard>(cards: readonly C[], reqs: ReadonlyMap<string, CardRequirement>): C[] {
  const sortKey = (c: C): [number, string, string] => {
    const r = reqs.get(c.key);
    if (!r) return [RANK_ORDER.length + 1, c.key, ''];
    return r.kind === 'rank' ? [RANK_AT.get(r.rankId) ?? RANK_ORDER.length, '', r.code] : [RANK_ORDER.length, r.mbName, r.code];
  };
  return [...cards].sort((a, b) => {
    const [ga, na, ca] = sortKey(a), [gb, nb, cb] = sortKey(b);
    return ga - gb || na.localeCompare(nb) || byCode(ca, cb);
  });
}

export type CardBand<C extends PlanCard = PlanCard> = { title: string; cluster: ClusterLetter | null; items: C[] };

/**
 * The Board's sections. 'book': one per rank in rank order, then one for every merit badge. 'cluster': one per
 * letter in use (A to L, book order inside), then the unclustered cards. `labels` names a letter ('Knots').
 */
export function cardBands<C extends PlanCard>(
  cards: readonly C[],
  reqs: ReadonlyMap<string, CardRequirement>,
  mode: 'book' | 'cluster',
  labels: Partial<Record<ClusterLetter, string>> = {}
): CardBand<C>[] {
  const ordered = bookOrder(cards, reqs);
  if (mode === 'cluster') {
    const bands: CardBand<C>[] = CLUSTER_LETTERS.filter((l) => ordered.some((c) => c.cluster === l)).map((l) => ({
      title: labels[l] ? `Cluster ${l} · ${labels[l]}` : `Cluster ${l}`,
      cluster: l,
      items: ordered.filter((c) => c.cluster === l)
    }));
    const loose = ordered.filter((c) => !c.cluster);
    return loose.length ? [...bands, { title: 'Not in a cluster', cluster: null, items: loose }] : bands;
  }
  const bands: CardBand<C>[] = [];
  for (const c of ordered) {
    const r = reqs.get(c.key);
    const title = r?.kind === 'rank' ? (RANK_LABELS[r.rankId] ?? r.rankId) : 'Merit badges';
    const last = bands[bands.length - 1];
    if (last && last.title === title) last.items.push(c);
    else bands.push({ title, cluster: null, items: [c] });
  }
  return bands;
}

/**
 * Who a requirement added by hand arrives with: for a rank requirement, the scouts working on that rank who still
 * need it; for a merit badge requirement, every scout who needs it. A scout who already holds it is left off (they
 * can still be dragged on, with the retake warning). Roster order.
 */
export function prefillScouts(
  req: CardRequirement,
  scouts: readonly { id: number; workingOnRankId: string | null }[],
  needs: PairSet,
  holds: PairSet
): number[] {
  return scouts
    .filter((s) => needs.has(pair(s.id, req.key)) && !holds.has(pair(s.id, req.key)))
    .filter((s) => req.kind === 'mb' || s.workingOnRankId === req.rankId)
    .map((s) => s.id);
}

/** Adds the scout to a card, keeping them wherever else they are. Already there: the cards come back unchanged. */
export function addScout<C extends PlanCard>(cards: readonly C[], scoutId: number, to: string): C[] {
  const target = cards.find((c) => c.key === to);
  if (!target || target.scoutIds.includes(scoutId)) return [...cards];
  return cards.map((c) => (c.key === to ? { ...c, scoutIds: [...c.scoutIds, scoutId] } : c));
}

/** Moves the scout from one card to another (the plain drag). New arrays; the input is left as it was. */
export function moveScout<C extends PlanCard>(cards: readonly C[], scoutId: number, from: string, to: string): C[] {
  if (from === to) return [...cards];
  const off = cards.map((c) => (c.key === from ? { ...c, scoutIds: c.scoutIds.filter((id) => id !== scoutId) } : c));
  return addScout(off, scoutId, to);
}
