/**
 * Bank reconciliation: the arithmetic and the automatic matching
 * (Plans/Bank-Reconciliation.md). The bank is the truth; every figure here asks
 * where the ledger departs from it. No balancing entry is ever invented.
 *
 * Pure functions, no I/O. Cents arithmetic throughout.
 *
 * The bank accounts opened at zero while the ledger's checking account simply
 * carried on from the previous bank. d0, the date of the first bank row, is
 * where the two histories meet: entries before it are never rows to sort out,
 * and the deposits that moved the old money over ("old money") are explained
 * against the ledger balance on the day before.
 */

import { exactSubset, daysBetween } from './bank-statement';
import { pairMoves, type AllyAccount, type AllyRow } from './bank-ally';

export interface ReconBank {
  id: number;
  account: AllyAccount;
  date: string;
  time: string;
  amount: number;
  description: string;
  checkNumber: string | null;
  /** Marked by the treasurer: this deposit came from the troop's previous accounts. */
  oldMoney: boolean;
}

/** A live (non-voided) ledger entry on checking. */
export interface ReconLedger {
  id: number;
  date: string;
  amount: number;
  memo: string | null;
  kind: string;
  method: string | null;
  /** Entries for one order or card payment (sale, donation, card fee) share a key: the bank pays them out as one sum. */
  orderKey: string | null;
}

export interface ReconLink {
  bank: number[];
  ledger: number[];
  /** Two bank rows, one per account, that cancel. No ledger entry. */
  move: boolean;
}

export interface ReconState {
  bank: readonly ReconBank[];
  ledger: readonly ReconLedger[];
  links: readonly ReconLink[];
  /** Ledger entries the treasurer marked as waiting for the bank. */
  waiting: ReadonlySet<number>;
  /** Pairs the treasurer said don't belong together: "bankId:ledgerId", or movePair() for two bank rows. */
  rejected: ReadonlySet<string>;
  /** Reconciled months (YYYY-MM). Their bank rows can't be matched until the month is reopened. */
  finished?: ReadonlySet<string>;
  /** Both accounts' balance before the first bank row. */
  startBalance: number;
  /** Set once the treasurer says all the old money has arrived. `accepted` is the part of the remainder they accepted. */
  oldMoneyClosed: { month: string; accepted: number } | null;
}

/** How an unmatched pair of bank rows is remembered in `rejected`. */
export const movePair = (a: number, b: number) => `${Math.min(a, b)}|${Math.max(a, b)}`;

const cents = (n: number) => Math.round(n * 100);
const sum = (rows: readonly { amount: number }[]) => rows.reduce((n, r) => n + cents(r.amount), 0);

/** The first bank row's date, or null before anything is uploaded. */
export function firstBankDate(s: Pick<ReconState, 'bank'>): string | null {
  return s.bank.reduce<string | null>((d, b) => (d === null || b.date < d ? b.date : d), null);
}

const linkedIds = (links: readonly ReconLink[]) => ({
  bank: new Set(links.flatMap((l) => l.bank)),
  ledger: new Set(links.flatMap((l) => l.ledger))
});

export interface OpenRows {
  bank: ReconBank[];
  ledger: ReconLedger[];
}

/** Everything dated through `through` that nothing explains yet. */
export function openRows(s: ReconState, through: string): OpenRows {
  const d0 = firstBankDate(s);
  const linked = linkedIds(s.links);
  return {
    bank: s.bank.filter((b) => b.date <= through && !b.oldMoney && !linked.bank.has(b.id)),
    ledger: s.ledger.filter((l) => d0 !== null && l.date >= d0 && l.date <= through && !linked.ledger.has(l.id) && !s.waiting.has(l.id))
  };
}

export interface Position {
  /** What the bank has. */
  bank: number;
  /** The ledger's checking balance. */
  ledger: number;
  /** In the ledger, not yet at the bank. */
  waiting: number;
  /** At the bank, dated later in the ledger. */
  early: number;
  /** Old money that hasn't been moved to the new bank yet. */
  stillToCome: number;
  /** What never arrived (negative) or came extra (positive), once closed. Null until then. */
  remainder: number | null;
  /** bank + stillToCome − (ledger − waiting + early) − accepted remainder. */
  unexplained: number;
}

/**
 * Where bank and ledger stand at the end of day `through`. Pass the balance the
 * bank itself shows when it is known; otherwise the rows are added up.
 */
export function position(s: ReconState, through: string, bankBalance?: number): Position {
  const d0 = firstBankDate(s);
  const linked = linkedIds(s.links);
  const bankById = new Map(s.bank.map((b) => [b.id, b]));
  const ledgerById = new Map(s.ledger.map((l) => [l.id, l]));

  const bank = bankBalance === undefined ? cents(s.startBalance) + sum(s.bank.filter((b) => b.date <= through)) : cents(bankBalance);
  const ledger = sum(s.ledger.filter((l) => l.date <= through));

  let waiting = sum(s.ledger.filter((l) => l.date <= through && s.waiting.has(l.id) && !linked.ledger.has(l.id)));
  let early = 0;
  for (const link of s.links) {
    if (link.move) continue;
    const b = link.bank.map((id) => bankById.get(id)).filter((r): r is ReconBank => !!r);
    const l = link.ledger.map((id) => ledgerById.get(id)).filter((r): r is ReconLedger => !!r);
    // Worked out per match, so a batch that straddles a month end counts only its uncleared part.
    if (b.some((r) => r.date > through)) waiting += sum(l.filter((r) => r.date <= through)) - sum(b.filter((r) => r.date <= through));
    // All of it is at the bank. An entry changed or voided since then no longer agrees, and that difference stays unexplained.
    else early += sum(l.filter((r) => r.date > through));
  }

  const before = s.ledger.filter((l) => d0 !== null && l.date < d0);
  const inTransit = sum(before.filter((l) => s.waiting.has(l.id) || linked.ledger.has(l.id)));
  const arrived = sum(s.bank.filter((b) => b.oldMoney && b.date <= through));
  const due = d0 === null ? 0 : sum(before) - inTransit - cents(s.startBalance) - arrived;
  const closed = s.oldMoneyClosed !== null && through.slice(0, 7) >= s.oldMoneyClosed.month;

  const stillToCome = closed ? 0 : due;
  const remainder = closed ? -due : null;
  // Stored with the sign the treasurer saw it with, so subtracting it settles it exactly.
  const accepted = closed ? cents(s.oldMoneyClosed!.accepted) : 0;
  return {
    bank: bank / 100,
    ledger: ledger / 100,
    waiting: waiting / 100,
    early: early / 100,
    stillToCome: stillToCome / 100,
    remainder: remainder === null ? null : remainder / 100,
    unexplained: (bank + stillToCome - (ledger - waiting + early) - accepted) / 100
  };
}

const lastDayOf = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};
const previousMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

/**
 * What this month alone fails to explain: the running difference at its end
 * less the one at the end of the month before. An old gap counts once, in its
 * own month. `balances` holds the bank's own balance per month, `through` the
 * covered day of a month the files don't reach the end of.
 */
export function monthOwn(
  s: ReconState,
  month: string,
  { balances = {}, through = {} }: { balances?: Record<string, number>; through?: Record<string, string> } = {}
): number {
  const at = (m: string) => cents(position(s, through[m] ?? lastDayOf(m), balances[m]).unexplained);
  const d0 = firstBankDate(s);
  if (d0 === null) return 0;
  return (at(month) - (month > d0.slice(0, 7) ? at(previousMonth(month)) : 0)) / 100;
}

/* ------------------------------------------------------------------ matching */

/** How a payment processor's payout reads at the bank, and the ledger method it pays out. */
const CHANNELS: readonly [RegExp, string][] = [
  [/\bVENMO\b/i, 'venmo'],
  [/\bPAYPAL\b/i, 'paypal'],
  [/\bSTRIPE\b/i, 'card']
];
export const channelOf = (description: string): string | null => CHANNELS.find(([re]) => re.test(description))?.[1] ?? null;

/** Days a bank row may land after its ledger date. A first card payout can hold two weeks of sales. */
const LATE = { usual: 10, card: 14, check: 60 };
const EARLY = 7;
/** A payout can't hold a payment made after it. One day's grace for a payment entered under the next day's date. */
const BATCH_EARLY = 1;
const GROUP_CANDIDATES = 20;

interface Unit {
  rows: ReconLedger[];
  amount: number;
  date: string;
  method: string | null;
}

/** One order's entries on one day, paid one way, are one sum to the bank. */
function units(rows: readonly ReconLedger[]): Unit[] {
  const by = new Map<string, ReconLedger[]>();
  for (const l of rows) {
    const key = l.orderKey ? `${l.orderKey}|${l.method}|${l.date}` : `#${l.id}`;
    by.set(key, [...(by.get(key) ?? []), l]);
  }
  return [...by.values()].map((r) => ({ rows: r, amount: sum(r) / 100, date: r[0].date, method: r[0].method }));
}

/**
 * New links for whatever is still open. Order matters: moves between the two
 * accounts first, then one-to-one (the same payment method before any other),
 * then several payments in one payout. Everything matches to the cent.
 */
export function autoMatch(s: ReconState): ReconLink[] {
  const out: ReconLink[] = [];
  const linked = linkedIds(s.links);
  const d0 = firstBankDate(s);
  if (d0 === null) return out;
  const usedB = new Set<number>();
  const usedL = new Set<number>();

  const free = s.bank.filter((b) => !b.oldMoney && !linked.bank.has(b.id) && !s.finished?.has(b.date.slice(0, 7)));
  const side = (account: AllyAccount) => free.filter((b) => b.account === account) as unknown as (AllyRow & ReconBank)[];
  for (const { a, b } of pairMoves(side('checking'), side('savings'), (x, y) => !s.rejected.has(movePair(x.id, y.id)))) {
    usedB.add(a.id).add(b.id);
    out.push({ bank: [a.id, b.id], ledger: [], move: true });
  }

  const freeLedger = s.ledger.filter((l) => !linked.ledger.has(l.id));
  const distance = (b: ReconBank, u: Unit) => Math.abs(daysBetween(u.date, b.date));
  const fits = (b: ReconBank, u: Unit) => {
    if (u.rows.some((l) => usedL.has(l.id) || s.rejected.has(`${b.id}:${l.id}`))) return false;
    const lag = daysBetween(u.date, b.date);
    // Waiting lifts the late limit only: the bank can't have shown it long before it was written down.
    if (u.rows.every((l) => s.waiting.has(l.id))) return lag >= -EARLY;
    const channel = channelOf(b.description);
    // Before the first bank row, only a processor's payout can be ours to match: any other deposit may be old money.
    if (u.date < d0 && channel === null) return false;
    const late = b.checkNumber ? LATE.check : channel === 'card' ? LATE.card : LATE.usual;
    return lag >= -EARLY && lag <= late;
  };
  const take = (bank: ReconBank[], ledger: ReconLedger[]) => {
    bank.forEach((b) => usedB.add(b.id));
    ledger.forEach((l) => usedL.add(l.id));
    out.push({ bank: bank.map((b) => b.id), ledger: ledger.map((l) => l.id).sort((x, y) => x - y), move: false });
  };

  const oneToOne = (candidates: Unit[], allowed: (b: ReconBank, u: Unit) => boolean) => {
    const pairs: { b: ReconBank; u: Unit; d: number }[] = [];
    for (const b of free) {
      if (usedB.has(b.id)) continue;
      for (const u of candidates) if (cents(b.amount) === cents(u.amount) && allowed(b, u) && fits(b, u)) pairs.push({ b, u, d: distance(b, u) });
    }
    pairs.sort((p, q) => p.d - q.d || p.u.rows[0].id - q.u.rows[0].id || p.b.id - q.b.id);
    for (const { b, u } of pairs) if (!usedB.has(b.id) && !u.rows.some((l) => usedL.has(l.id))) take([b], u.rows);
  };
  const grouped = units(freeLedger);
  const single = freeLedger.map((l): Unit => ({ rows: [l], amount: l.amount, date: l.date, method: l.method }));
  const sameWay = (b: ReconBank, u: Unit) => channelOf(b.description) !== null && channelOf(b.description) === u.method;
  oneToOne(grouped, sameWay);
  oneToOne(single, sameWay);
  oneToOne(single, () => true);

  // A payout that batches several payments made the same way.
  for (const b of free) {
    const channel = channelOf(b.description);
    if (usedB.has(b.id) || channel === null) continue;
    const near = grouped
      .filter((u) => u.method === channel && fits(b, u) && daysBetween(b.date, u.date) <= BATCH_EARLY)
      .sort((x, y) => distance(b, x) - distance(b, y) || x.rows[0].id - y.rows[0].id)
      .slice(0, GROUP_CANDIDATES);
    const hit = exactSubset(near.map((u) => u.amount), b.amount);
    if (hit) take([b], hit.flatMap((i) => near[i].rows));
  }
  return out;
}
