/**
 * Station catch-up rounds (Plans/Station-Catch-Up-Rounds.md, Patrick 2026-11-29): a Stations night that runs fewer
 * rounds than it has stations. Instead of rank groups visiting every station, each scout is placed one by one, at most
 * one station per round, and only at stations where they still have an open requirement (one is enough). When a scout
 * needs more stations than there are rounds, headcounts are balanced across stations.
 *
 * Who takes part is the full rotation's rule (lib/station-rotation): badge holders keep today's placement; teach,
 * none, group and request roles leave the rotation; a planner's catch-up move outranks a role. A scout who needs none
 * of the stations is listed in `nothingNeeded` and goes to normal placement.
 *
 * Balancing, deterministic: hand moves are pinned first (a move to a station the scout no longer needs, a round past
 * the night's count, or a station already taken in another round falls back). Then the most constrained scouts go
 * first (fewest needed stations, then roster order); each takes the needed stations with the lowest load, ties to the
 * earlier station, in the round where that station is emptiest. A repair pass then shifts unpinned scouts along
 * augmenting paths (overfull station → … → a station two lighter) until no round can be levelled further.
 *
 * Returns the full rotation's shape: groups are scouts with the same route (one round: group g = a station, in station
 * order), `rounds[r].stationOf[g]` is -1 when the group is free that round, and every row carries its `route`.
 * Computed on every read, never stored. Pure: no I/O, no framework imports.
 */
import { buildStationRotation, type RotationGroup, type RotationRow, type StationInput, type StationRotation } from '@/lib/station-rotation';

export interface CatchUpInput extends Omit<StationInput, 'moves'> {
  /** Rounds tonight, 1 to the station count - 1 (a full count is the full rotation). */
  rounds: number;
  /** Hand moves: by personId, the station key a planner chose for each round (1-based). */
  catchUpMoves?: ReadonlyMap<number, ReadonlyMap<number, string>>;
}

export interface CatchUpRotation extends StationRotation {
  /** Scouts without the badge who need none of the stations: they go to normal placement. */
  nothingNeeded: number[];
}

export function buildCatchUpRound(input: CatchUpInput): CatchUpRotation {
  // The station cells come from the full rotation's own walk, so both modes read the same checklist.
  const base = buildStationRotation({ ...input, scouts: [], roles: undefined });
  const stations = base.stations;
  const N = stations.length;
  const K = Math.max(1, Math.min(input.rounds, N));
  const stationIdx = new Map(stations.map((s, i) => [s.topicKey, i]));

  const holders: number[] = [];
  const unassigned: number[] = [];
  const teaching: number[] = [];
  const elsewhere: number[] = [];
  const nothingNeeded: number[] = [];
  type Who = { personId: number; order: number; need: number[]; route: number[]; pinned: Set<number> };
  const who: Who[] = [];
  const doneOf = new Map<number, (cell: string) => boolean>();

  input.scouts.forEach((s, order) => {
    const p = input.progress.get(s.scoutId);
    if (p?.awardedMbs?.has(input.badgeId)) {
      holders.push(s.personId);
      return;
    }
    const isDone = (cell: string) => !!p?.mbCodes.has(cell);
    doneOf.set(s.personId, isDone);
    const need = stations.flatMap((st, i) => (st.cells.some((c) => !isDone(c)) ? [i] : []));
    const moves = input.catchUpMoves?.get(s.personId);
    const route = Array<number>(K).fill(-1);
    const pinned = new Set<number>();
    for (const [round, key] of [...(moves ?? [])].sort((a, b) => a[0] - b[0])) {
      const i = stationIdx.get(key);
      if (!Number.isInteger(round) || round < 1 || round > K || i === undefined || !need.includes(i) || route.includes(i)) continue;
      route[round - 1] = i;
      pinned.add(round - 1);
    }
    if (!pinned.size) {
      const role = input.roles?.get(s.personId);
      if (role?.role === 'none') return void unassigned.push(s.personId);
      if (role?.role === 'teach') return void teaching.push(s.personId);
      if (role?.role === 'group' || role?.role === 'request') return void elsewhere.push(s.personId);
      if (!need.length) return void nothingNeeded.push(s.personId);
    }
    who.push({ personId: s.personId, order, need, route, pinned });
  });

  // load[r][i]: scouts at station i in round r.
  const load = Array.from({ length: K }, () => Array<number>(N).fill(0));
  for (const w of who) for (const r of w.pinned) load[r][w.route[r]]++;
  const byConstraint = [...who].sort((a, b) => a.need.length - b.need.length || a.order - b.order);
  for (const w of byConstraint) {
    const want = Math.min(K, w.need.length) - w.pinned.size;
    for (let n = 0; n < want; n++) {
      const free = w.route.flatMap((st, r) => (st === -1 ? [r] : []));
      const options = w.need.filter((i) => !w.route.includes(i));
      if (!free.length || !options.length) break;
      const total = (i: number) => free.reduce((t, r) => t + load[r][i], 0);
      const pick = options.reduce((best, i) => (total(i) < total(best) ? i : best));
      const round = free.reduce((best, r) => (load[r][pick] < load[best][pick] ? r : best));
      w.route[round] = pick;
      load[round][pick]++;
    }
  }

  // Repair: in each round, move unpinned scouts along a path from an overfull station to one at least two lighter.
  // Each shift lowers the round's sum of squared loads by at least 2, so this ends; no cap that could stop it early.
  for (let r = 0; r < K; r++) while (levelOnce(r));
  function levelOnce(r: number): boolean {
    const order = [...Array(N).keys()].sort((a, b) => load[r][b] - load[r][a] || a - b);
    for (const from of order) {
      // Breadth-first over stations: an edge x → y is an unpinned scout at x in round r who needs y and isn't at y in
      // another round.
      const prev = new Map<number, { at: number; w: Who }>();
      const seen = new Set([from]);
      const queue = [from];
      while (queue.length) {
        const x = queue.shift()!;
        for (const w of who) {
          if (w.route[r] !== x || w.pinned.has(r)) continue;
          for (const y of w.need) {
            if (seen.has(y) || w.route.includes(y)) continue;
            seen.add(y);
            prev.set(y, { at: x, w });
            if (load[r][y] <= load[r][from] - 2) {
              for (let at = y; at !== from; ) {
                const step = prev.get(at)!;
                step.w.route[r] = at;
                at = step.at;
              }
              load[r][from]--;
              load[r][y]++;
              return true;
            }
            queue.push(y);
          }
        }
      }
    }
    return false;
  }

  // Groups: scouts with the same route, in route order (station order per round; free rounds last).
  const routeKey = (route: number[]) => route.map((i) => (i < 0 ? N : i));
  const cmp = (a: number[], b: number[]) => {
    const x = routeKey(a);
    const y = routeKey(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  };
  const cohorts: { route: number[]; members: Who[] }[] = [];
  for (const w of [...who].sort((a, b) => cmp(a.route, b.route) || a.order - b.order)) {
    const last = cohorts.at(-1);
    if (last && cmp(last.route, w.route) === 0) last.members.push(w);
    else cohorts.push({ route: [...w.route], members: [w] });
  }
  const groups: RotationGroup[] = cohorts.map((c, g) => ({
    number: g + 1,
    name: `Group ${g + 1}`,
    ranks: [],
    seededFrom: c.route.map((i) => (i < 0 ? 'Free' : stations[i].name)).join(' → '),
    members: c.members.map((w) => w.personId)
  }));
  const rows: RotationRow[] = cohorts.flatMap((c, g) =>
    c.members.map((w) => {
      const isDone = doneOf.get(w.personId)!;
      return {
        personId: w.personId,
        group: g + 1,
        done: stations.flatMap((s) => s.cells.filter(isDone)),
        helperAt: stations.filter((s) => s.cells.length && s.cells.every(isDone)).map((s) => s.topicKey),
        hand: w.pinned.size > 0,
        route: w.route.map((i) => (i < 0 ? null : stations[i].topicKey))
      };
    })
  );

  const goals = stations.map((s) => s.goalMinutes).filter((m): m is number => m !== null);
  const roundMinutes = goals.length ? Math.max(...goals) : null;
  return {
    stations,
    groups,
    rounds: Array.from({ length: K }, (_, r) => ({ stationOf: cohorts.map((c) => c.route[r]) })),
    rows,
    holders,
    unassigned,
    teaching,
    elsewhere,
    nothingNeeded,
    roundMinutes,
    totalMinutes: roundMinutes === null ? null : roundMinutes * K
  };
}
