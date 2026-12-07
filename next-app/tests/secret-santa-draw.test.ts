import { afterEach, describe, expect, it, vi } from 'vitest';
import { cryptoRandomInt, drawLoop, type DrawPair } from '@/lib/secret-santa-draw';

/** A small seeded generator, for draws a test can repeat. Production never uses it. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return (n: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s % n;
  };
}

/** Follow givers from the first participant; returns everyone visited before coming back to the start. */
function walk(pairs: DrawPair[]): number[] {
  const next = new Map(pairs.map((p) => [p.giver, p.recipient]));
  const seen: number[] = [];
  let at = pairs[0].giver;
  while (!seen.includes(at)) {
    seen.push(at);
    at = next.get(at)!;
  }
  return seen;
}

const people = (n: number) => Array.from({ length: n }, (_, i) => 100 + i);

afterEach(() => vi.restoreAllMocks());

describe('drawLoop', () => {
  it('Draw_ProducesSingleLoop_WhenNoExclusions', () => {
    for (const n of [3, 4, 7, 30]) {
      const ids = people(n);
      const r = drawLoop({ participants: ids, exclusions: [], rng: seeded(n) });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.pairs).toHaveLength(n);
      expect(new Set(r.pairs.map((p) => p.giver))).toEqual(new Set(ids));
      expect(new Set(r.pairs.map((p) => p.recipient))).toEqual(new Set(ids));
      expect(walk(r.pairs).sort()).toEqual([...ids].sort());
    }
  });

  it('Draw_NeverPairsSelf_Or_Swaps_WhenTwoOrMoreParticipants', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const r = drawLoop({ participants: people(3 + (seed % 9)), exclusions: [], rng: seeded(seed) });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const to = new Map(r.pairs.map((p) => [p.giver, p.recipient]));
      for (const p of r.pairs) {
        expect(p.recipient).not.toBe(p.giver);
        expect(to.get(p.recipient)).not.toBe(p.giver);
      }
    }
  });

  it('Draw_RespectsSiblingExclusions_WhenHouseholdsShareScouts', () => {
    const ids = people(12);
    // Three households: a pair, a pair and three siblings.
    const exclusions: Array<[number, number]> = [[100, 101], [102, 103], [104, 105], [104, 106], [105, 106]];
    const banned = new Set(exclusions.flatMap(([a, b]) => [`${a}>${b}`, `${b}>${a}`]));
    for (let seed = 1; seed <= 100; seed++) {
      const r = drawLoop({ participants: ids, exclusions, rng: seeded(seed) });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      for (const p of r.pairs) expect(banned.has(`${p.giver}>${p.recipient}`)).toBe(false);
      expect(walk(r.pairs)).toHaveLength(12);
    }
  });

  it('finds the loop when the exclusions leave only one', () => {
    // 1–2 and 3–4 may not pair, so the only loop alternates: 1 3 2 4 (either direction).
    const r = drawLoop({ participants: [1, 2, 3, 4], exclusions: [[1, 2], [3, 4]], rng: seeded(7) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const p of r.pairs) expect([`${p.giver}${p.recipient}`]).not.toContain('12');
    const pairKeys = r.pairs.map((p) => [p.giver, p.recipient].sort().join('-'));
    expect(pairKeys).not.toContain('1-2');
    expect(pairKeys).not.toContain('3-4');
    expect(walk(r.pairs)).toHaveLength(4);
  });

  it('finds a loop the random shuffles miss', () => {
    // Twelve people in a ring where each may only pair with a ring neighbour: exactly one loop exists
    // (two directions) among 11!/2 orders, so shuffling never lands on it and the search has to.
    const ids = people(12);
    const exclusions: Array<[number, number]> = [];
    for (let a = 0; a < 12; a++) for (let b = a + 1; b < 12; b++) if (b - a !== 1 && b - a !== 11) exclusions.push([ids[a], ids[b]]);
    const r = drawLoop({ participants: ids, exclusions, rng: seeded(3), maxShuffles: 50 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(walk(r.pairs)).toHaveLength(12);
    for (const p of r.pairs) expect([1, 11]).toContain(Math.abs(ids.indexOf(p.giver) - ids.indexOf(p.recipient)));
  });

  it('Draw_FailsWithNames_WhenExclusionsAreImpossible', () => {
    // Three siblings and nobody else: no one can buy for anyone.
    const r = drawLoop({ participants: [1, 2, 3], exclusions: [[1, 2], [1, 3], [2, 3]], rng: seeded(1) });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe('impossible');
    expect([...r.stuck].sort()).toEqual([1, 2, 3]);
  });

  it('names the participant who cannot be placed, most excluded first', () => {
    // 9 is excluded from everyone but 1: it can give or receive, never both.
    const r = drawLoop({ participants: [1, 2, 3, 4, 9], exclusions: [[2, 9], [3, 9], [4, 9]], rng: seeded(5) });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe('impossible');
    expect(r.stuck[0]).toBe(9);
  });

  it('Draw_RefusesToRun_WhenFewerThanThreeParticipants', () => {
    for (const ids of [[], [1], [1, 2]]) {
      const r = drawLoop({ participants: ids, exclusions: [] });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe('too_few');
    }
  });

  it('counts a participant listed twice once', () => {
    const r = drawLoop({ participants: [1, 2, 2, 3, 3, 3], exclusions: [], rng: seeded(2) });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.pairs).toHaveLength(3);
    const two = drawLoop({ participants: [1, 2, 2], exclusions: [] });
    expect(two.ok).toBe(false);
  });

  it('ignores an exclusion that names someone who is not taking part', () => {
    const r = drawLoop({ participants: [1, 2, 3], exclusions: [[1, 99], [98, 97]], rng: seeded(4) });
    expect(r.ok).toBe(true);
  });

  it('does not change the lists it is given', () => {
    const participants = [5, 6, 7, 8];
    const exclusions: Array<[number, number]> = [[5, 6]];
    drawLoop({ participants, exclusions, rng: seeded(9) });
    expect(participants).toEqual([5, 6, 7, 8]);
    expect(exclusions).toEqual([[5, 6]]);
  });

  it('Draw_UsesCryptoRandomness_NotMathRandom', () => {
    const math = vi.spyOn(Math, 'random');
    const crypto = vi.spyOn(globalThis.crypto, 'getRandomValues');
    const r = drawLoop({ participants: people(10), exclusions: [] });
    expect(r.ok).toBe(true);
    expect(math).not.toHaveBeenCalled();
    expect(crypto).toHaveBeenCalled();
  });

  it('gives different loops on different runs', () => {
    const orders = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const r = drawLoop({ participants: people(10), exclusions: [] });
      if (r.ok) orders.add(walk(r.pairs).join(','));
    }
    expect(orders.size).toBeGreaterThan(15);
  });
});

describe('cryptoRandomInt', () => {
  it('stays inside the range and reaches every value', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const v = cryptoRandomInt(7);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(7);
      seen.add(v);
    }
    expect(seen.size).toBe(7);
  });

  it('rejects a range it cannot serve', () => {
    expect(() => cryptoRandomInt(0)).toThrow();
    expect(() => cryptoRandomInt(1.5)).toThrow();
  });
});
