/**
 * The Secret Santa draw. Pure: no database, no clock, no stored seed (a seed kept beside the list would let
 * anyone replay the draw and read every match).
 *
 * Everyone goes into ONE loop (A buys for B, B for C, … the last for A). A single loop of three or more
 * means nobody draws themselves and no two people simply swap. An exclusion (siblings, or one a leader adds)
 * is symmetric: neither may buy for the other.
 *
 * How: shuffle and accept the order if no neighbours in the loop are excluded. That is uniform over the
 * allowed loops and, with sibling-only exclusions, lands in a handful of tries. If the shuffles run out, a
 * search either finds a loop or proves there is none, so "impossible" is never said on bad luck alone.
 * A rule is never relaxed to make a draw work.
 */

export type DrawPair = { giver: number; recipient: number };

export type DrawResult =
  | { ok: true; pairs: DrawPair[] }
  | {
      ok: false;
      /** too_few: fewer than three taking part. impossible: no loop satisfies the exclusions. */
      reason: 'too_few' | 'impossible';
      /** The people to look at, most excluded first (empty for too_few). */
      stuck: number[];
    };

export type DrawInput = {
  participants: readonly number[];
  /** Pairs who may not buy for each other, either direction. Ids not taking part are ignored. */
  exclusions: ReadonlyArray<readonly [number, number]>;
  /** A whole number in [0, n), uniform. Tests pass a seeded one; production uses cryptoRandomInt. */
  rng?: (n: number) => number;
  /** Shuffles tried before the search takes over. */
  maxShuffles?: number;
};

export const MIN_PARTICIPANTS = 3;
const DEFAULT_SHUFFLES = 10_000;
/** Steps the search may take before giving up: a bound on the time an impossible draw can cost a request.
 *  Thirty scouts with family exclusions need a few hundred. */
const SEARCH_BUDGET = 50_000;

/** A whole number in [0, n) from the platform's cryptographic generator, without modulo bias. */
export function cryptoRandomInt(n: number): number {
  if (!Number.isInteger(n) || n < 1 || n > 0xffffffff) throw new RangeError(`cryptoRandomInt: bad range ${n}`);
  const limit = Math.floor(0x100000000 / n) * n; // values at or above this would favour the low numbers
  const box = new Uint32Array(1);
  for (;;) {
    globalThis.crypto.getRandomValues(box);
    if (box[0] < limit) return box[0] % n;
  }
}

function shuffled<T>(items: readonly T[], rng: (n: number) => number): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const toPairs = (order: readonly number[]): DrawPair[] => order.map((giver, i) => ({ giver, recipient: order[(i + 1) % order.length] }));

export function drawLoop(input: DrawInput): DrawResult {
  const rng = input.rng ?? cryptoRandomInt;
  const ids = [...new Set(input.participants)];
  if (ids.length < MIN_PARTICIPANTS) return { ok: false, reason: 'too_few', stuck: [] };

  const taking = new Set(ids);
  const banned = new Map<number, Set<number>>(ids.map((id) => [id, new Set<number>()]));
  for (const [a, b] of input.exclusions) {
    if (a === b || !taking.has(a) || !taking.has(b)) continue;
    banned.get(a)!.add(b);
    banned.get(b)!.add(a);
  }
  const allowed = (a: number, b: number) => !banned.get(a)!.has(b);
  const mostExcludedFirst = () => ids.filter((id) => banned.get(id)!.size > 0).sort((a, b) => banned.get(b)!.size - banned.get(a)!.size || a - b);

  // In a loop everyone has two different neighbours, so anyone left with fewer than two possible partners
  // sinks the draw whatever the order. Name them rather than searching.
  const cornered = ids.filter((id) => ids.length - 1 - banned.get(id)!.size < 2);
  if (cornered.length) {
    const rest = mostExcludedFirst().filter((id) => !cornered.includes(id));
    return { ok: false, reason: 'impossible', stuck: [...cornered.sort((a, b) => banned.get(b)!.size - banned.get(a)!.size || a - b), ...rest] };
  }

  const fits = (order: readonly number[]) => order.every((id, i) => allowed(id, order[(i + 1) % order.length]));
  const tries = input.maxShuffles ?? DEFAULT_SHUFFLES;
  for (let t = 0; t < tries; t++) {
    const order = shuffled(ids, rng);
    if (fits(order)) return { ok: true, pairs: toPairs(order) };
  }

  // The shuffles ran out: search for a loop, trying partners in random order so the result is still not predictable.
  const start = ids[rng(ids.length)];
  const path = [start];
  const used = new Set([start]);
  let budget = SEARCH_BUDGET;
  const extend = (): boolean => {
    if (path.length === ids.length) return allowed(path[path.length - 1], start);
    const last = path[path.length - 1];
    // Fewest onward choices first (it fails fast on a dead end); ties in random order.
    const options = shuffled(ids.filter((id) => !used.has(id) && allowed(last, id)), rng)
      .map((id) => ({ id, onward: ids.filter((x) => !used.has(x) && x !== id && allowed(id, x)).length }))
      .sort((a, b) => a.onward - b.onward);
    for (const { id } of options) {
      if (--budget < 0) return false;
      path.push(id); used.add(id);
      if (extend()) return true;
      path.pop(); used.delete(id);
    }
    return false;
  };
  if (extend()) return { ok: true, pairs: toPairs(path) };
  return { ok: false, reason: 'impossible', stuck: mostExcludedFirst() };
}
