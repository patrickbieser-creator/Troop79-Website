'use server';

/**
 * Wreath sale › Scout credits: post the approved amounts to the scouts' accounts (Patrick, 2026-11-28).
 *
 * The proposal is rebuilt here from the database, never taken from the screen. The screen sends what it showed for
 * each scout (proposed and already credited); if either has moved since (a payment marked, someone else posted or
 * voided), nothing is posted and the treasurer reloads. The amounts are checked (checkPosting), then
 * wreath_post_scout_credits writes every row in one transaction under a lock on the sale, re-checking "already
 * credited", the reason on an edited amount, the zero floor and test people.
 */
import { revalidatePath } from 'next/cache';
import { requireCapability } from '@/lib/require-capability';
import { createAdminClient } from '@/lib/supabase/server';
import { centralToday } from '@/lib/dates';
import { loadAdminOrders, loadAdminSale } from '@/lib/wreaths/admin-data';
import { loadScoutCredits } from '@/lib/wreaths/scout-credits-data';
import { checkPosting, creditMemo } from '@/lib/wreaths/scout-credits';
import { fromCents, toCents } from '@/lib/wreaths/rules';

export interface CreditEntry {
  personId: number;
  amount: number;
  reason: string;
  /** What the screen showed: the proposal and what was already credited. */
  seenProposed: number;
  seenCredited: number;
}

export type PostCreditsResult =
  | { ok: true; posted: number; total: number }
  | { ok: false; error: string; problems?: { personId: number | null; message: string }[] };

const CHANGED = 'The figures changed since this page opened (a payment came in, or credits were posted or voided). Nothing was posted. Reload the page to see the new amounts.';

export async function postScoutCredits(saleId: number, entries: CreditEntry[]): Promise<PostCreditsResult> {
  const actor = await requireCapability('finance.manage');
  if (!Number.isSafeInteger(saleId) || !Array.isArray(entries) || entries.length > 500) return { ok: false, error: 'That request didn’t make sense. Reload the page and try again.' };
  for (const e of entries) {
    if (!Number.isSafeInteger(e?.personId) || typeof e.amount !== 'number' || typeof e.reason !== 'string' || typeof e.seenProposed !== 'number' || typeof e.seenCredited !== 'number' || e.reason.length > 300) {
      return { ok: false, error: 'That request didn’t make sense. Reload the page and try again.' };
    }
  }
  if (new Set(entries.map((e) => e.personId)).size !== entries.length) return { ok: false, error: 'A scout appears more than once. Reload the page and try again.' };
  const sb = createAdminClient();
  const sale = await loadAdminSale(sb, saleId);
  if (!sale) return { ok: false, error: 'That wreath sale no longer exists.' };
  const orders = await loadAdminOrders(sb, sale.id);
  const { rows } = await loadScoutCredits(sb, sale, orders);

  const now = new Map(rows.map((r) => [r.personId, r]));
  for (const e of entries) {
    const r = now.get(e.personId);
    if (r && (toCents(r.proposed) !== toCents(e.seenProposed) || toCents(r.credited) !== toCents(e.seenCredited))) return { ok: false, error: CHANGED };
  }

  const checked = checkPosting(rows, entries.map(({ personId, amount, reason }) => ({ personId, amount, reason })));
  if (!checked.ok) return { ok: false, error: checked.problems[0].message, problems: checked.problems };

  const shares = { profit: sale.scoutShare, donation: sale.donationShare };
  const posts = checked.posts.map((p) => ({
    person_id: p.personId,
    amount: p.amount,
    proposed: p.proposed,
    reason: p.reason,
    memo: creditMemo(sale.year, shares, p.reason),
    expected_credited: p.expectedCredited
  }));
  const { data, error } = await sb.rpc('wreath_post_scout_credits', {
    p: { sale_id: sale.id, occurred_on: centralToday(), actor_person_id: actor.personId, bucket: `Wreaths '${String(sale.year).slice(-2)}`, posts }
  });
  if (error) {
    if (/stale/.test(error.message)) return { ok: false, error: CHANGED };
    console.error('[wreaths] postScoutCredits', error.message);
    return { ok: false, error: 'The ledger couldn’t record the credits, so nothing was posted. Try again.' };
  }
  revalidatePath('/admin/finance/wreaths');
  revalidatePath('/admin/finance/scout-accounts');
  revalidatePath('/admin/finance');
  return { ok: true, posted: Number(data ?? 0), total: fromCents(posts.reduce((n, p) => n + toCents(p.amount), 0)) };
}
