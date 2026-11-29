/**
 * Wreath sale › Scout credits (Patrick, 2026-11-28): each scout's earnings, posted to their scout account.
 *
 * - Earned is the scout's share on PAID orders only (placed, not refunded, payment_status 'paid'), by the same
 *   sellerEarnings the dashboard and the scout's own page use. Unpaid orders are shown, not credited.
 * - Credited is what this sale has already posted to them: non-voided financial_transactions rows with this
 *   wreath_sale_id and ledger_role 'scout_credit' (summed by the caller).
 * - The proposal is the difference, so posting can be run again: a late payment becomes a top-up, and a scout fully
 *   credited has nothing to post. A negative difference (an order cancelled after crediting) is shown, never proposed;
 *   the treasurer may post it as a correction, with a reason.
 * - Test people (people.is_test) and the troop store (no credited scout) are never on the list.
 *
 * No offsetting row: a scout_account credit earmarks money already in checking, and Available funds is derived as
 * checking + savings − every scout account (finance/page.tsx), so the general fund drops by the credit on its own.
 */
import type { AdminOrder } from './admin-data';
import { isCounted } from './my-orders';
import { fmtMoney2, fromCents, sellerEarnings, toCents, type ScoutShares } from './rules';

export interface CreditPerson {
  name: string;
  /** The Scout Accounts chip (inactive, adult, Webelos); null for an active scout. */
  chip: string | null;
  isTest: boolean;
}

export interface ScoutCreditRow {
  personId: number;
  name: string;
  chip: string | null;
  paidOrders: number;
  unpaidOrders: number;
  unpaidAmount: number;
  earned: number;
  credited: number;
  /** earned − credited; negative when this sale credited more than the scout now earns. */
  delta: number;
  /** What the screen fills in: the difference, or 0 when it is negative. */
  proposed: number;
}

export interface ScoutCredits {
  rows: ScoutCreditRow[];
  totals: { earned: number; credited: number; proposed: number };
}

const sumCents = (xs: number[]) => xs.reduce((n, x) => n + toCents(x), 0);

export function buildScoutCredits(input: {
  orders: AdminOrder[];
  people: Map<number, CreditPerson>;
  credited: { personId: number; amount: number }[];
  shares: ScoutShares;
}): ScoutCredits {
  const { orders, people, credited, shares } = input;
  const byPerson = new Map<number, AdminOrder[]>();
  for (const o of orders) {
    if (o.creditedPersonId == null || !isCounted(o)) continue;
    byPerson.set(o.creditedPersonId, [...(byPerson.get(o.creditedPersonId) ?? []), o]);
  }
  const creditedCents = new Map<number, number>();
  for (const c of credited) creditedCents.set(c.personId, (creditedCents.get(c.personId) ?? 0) + toCents(c.amount));

  const ids = new Set<number>([...byPerson.keys(), ...[...creditedCents.entries()].filter(([, c]) => c !== 0).map(([id]) => id)]);
  const rows: ScoutCreditRow[] = [];
  for (const personId of ids) {
    const person = people.get(personId);
    if (person?.isTest) continue;
    const mine = byPerson.get(personId) ?? [];
    const paid = mine.filter((o) => o.paymentStatus === 'paid');
    const unpaid = mine.filter((o) => o.paymentStatus !== 'paid');
    const earnedC = toCents(sellerEarnings(paid, shares));
    const creditedC = creditedCents.get(personId) ?? 0;
    const deltaC = earnedC - creditedC;
    rows.push({
      personId,
      name: person?.name ?? mine[0]?.creditedName ?? `Person ${personId}`,
      chip: person?.chip ?? null,
      paidOrders: paid.length,
      unpaidOrders: unpaid.length,
      unpaidAmount: fromCents(sumCents(unpaid.map((o) => o.total))),
      earned: fromCents(earnedC),
      credited: fromCents(creditedC),
      delta: fromCents(deltaC),
      proposed: fromCents(Math.max(0, deltaC))
    });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  return {
    rows,
    totals: {
      earned: fromCents(sumCents(rows.map((r) => r.earned))),
      credited: fromCents(sumCents(rows.map((r) => r.credited))),
      proposed: fromCents(sumCents(rows.map((r) => r.proposed)))
    }
  };
}

export interface PostingEntry {
  personId: number;
  amount: number;
  reason: string;
}

export interface CheckedPost extends PostingEntry {
  proposed: number;
  /** What the screen saw as already credited; the database refuses the post if it has changed since. */
  expectedCredited: number;
}

export type PostingCheck = { ok: true; posts: CheckedPost[] } | { ok: false; problems: { personId: number | null; message: string }[] };

/**
 * The server's check of what the treasurer submitted, against a proposal it rebuilt itself (amounts on the screen
 * are never trusted as the proposal). Zero amounts are skipped; an amount that differs from the proposal needs a
 * reason; nothing may take a scout's credits from this sale below zero.
 */
export function checkPosting(rows: ScoutCreditRow[], entries: PostingEntry[]): PostingCheck {
  const byId = new Map(rows.map((r) => [r.personId, r]));
  const problems: { personId: number | null; message: string }[] = [];
  const posts: CheckedPost[] = [];
  for (const e of entries) {
    const row = byId.get(e.personId);
    if (!row) {
      problems.push({ personId: e.personId, message: 'That person has no wreath sales to credit.' });
      continue;
    }
    if (!Number.isFinite(e.amount) || Math.abs(e.amount * 100 - Math.round(e.amount * 100)) > 1e-6) {
      problems.push({ personId: e.personId, message: `${row.name}’s amount must be dollars and cents.` });
      continue;
    }
    const amountC = Math.round(e.amount * 100);
    if (amountC === 0) continue;
    const reason = (e.reason ?? '').trim();
    if (amountC !== toCents(row.proposed) && !reason) {
      problems.push({ personId: e.personId, message: `Say why ${row.name}’s amount differs from ${fmtMoney2(row.proposed)}.` });
      continue;
    }
    if (toCents(row.credited) + amountC < 0) {
      problems.push({
        personId: e.personId,
        message: `${row.name} has ${fmtMoney2(row.credited)} credited from this sale, so no more than ${fmtMoney2(row.credited)} can come off.`
      });
      continue;
    }
    posts.push({ personId: e.personId, amount: fromCents(amountC), proposed: row.proposed, reason, expectedCredited: row.credited });
  }
  if (problems.length) return { ok: false, problems };
  if (!posts.length) return { ok: false, problems: [{ personId: null, message: 'Nothing to post: every amount is $0.00.' }] };
  return { ok: true, posts };
}

const pct = (share: number) => `${Math.round(share * 1000) / 10}%`;

/** The ledger row's memo: the sale, the share, and the reason when the amount was edited. */
export function creditMemo(year: number, shares: ScoutShares, reason: string): string {
  const what = `Wreath sale ${year}: ${pct(shares.profit)} of profit${shares.donation > 0 ? ` + ${pct(shares.donation)} of donations` : ''}`;
  const why = reason.trim();
  return why ? `${what} · ${why}` : what;
}
