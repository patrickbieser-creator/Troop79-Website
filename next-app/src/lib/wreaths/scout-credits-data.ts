/**
 * Wreath sale › Scout credits: the reads behind the proposal (lib/wreaths/scout-credits buildScoutCredits). Service-role
 * client passed in; the page and the posting action both rebuild the proposal from here, so the action never trusts
 * the screen's figures. The 1000-row cap applies, so the ledger read pages (fetchAllRows).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllRows } from '@/lib/supabase/paginate';
import { HOLDER_CHIP, holderStatus } from '@/lib/scout-accounts';
import type { AdminOrder, AdminSale } from './admin-data';
import { buildScoutCredits, type CreditPerson, type ScoutCredits } from './scout-credits';

/** What this sale has already credited, one entry per non-voided scout_credit row. */
export async function loadSaleCredits(sb: SupabaseClient, saleId: number): Promise<{ personId: number; amount: number }[]> {
  const rows = await fetchAllRows<{ person_id: number; amount: number }>((from, to) =>
    sb
      .from('financial_transactions')
      .select('person_id, amount')
      .eq('wreath_sale_id', saleId)
      .eq('ledger_role', 'scout_credit')
      .is('voided_at', null)
      .order('id')
      .range(from, to)
  );
  return rows.map((r) => ({ personId: Number(r.person_id), amount: Number(r.amount) }));
}

async function loadCreditPeople(sb: SupabaseClient, ids: number[]): Promise<Map<number, CreditPerson>> {
  const out = new Map<number, CreditPerson>();
  if (!ids.length) return out;
  const [{ data: people, error: pe }, { data: scouts, error: se }] = await Promise.all([
    sb.from('people').select('id, display_name, is_test').in('id', ids),
    sb.from('scouts').select('person_id, active, is_webelos, inactive_reason').in('person_id', ids)
  ]);
  if (pe || se) throw new Error((pe ?? se)!.message);
  const scoutOf = new Map(((scouts ?? []) as { person_id: number; active: boolean; is_webelos: boolean | null; inactive_reason: string | null }[]).map((s) => [s.person_id, s]));
  for (const p of (people ?? []) as { id: number; display_name: string | null; is_test: boolean }[]) {
    const s = scoutOf.get(p.id);
    const status = holderStatus({ isScout: s != null, active: s?.active ?? null, isWebelos: s?.is_webelos ?? null, inactiveReason: s?.inactive_reason ?? null });
    out.set(p.id, { name: p.display_name ?? `Person ${p.id}`, chip: HOLDER_CHIP[status], isTest: p.is_test });
  }
  return out;
}

/** The proposal for a sale, from its orders (already loaded by the caller) and its ledger. */
export async function loadScoutCredits(sb: SupabaseClient, sale: Pick<AdminSale, 'id' | 'scoutShare' | 'donationShare'>, orders: AdminOrder[]): Promise<ScoutCredits> {
  const credited = await loadSaleCredits(sb, sale.id);
  const ids = [...new Set([...orders.map((o) => o.creditedPersonId).filter((id): id is number => id != null), ...credited.map((c) => c.personId)])];
  const people = await loadCreditPeople(sb, ids);
  return buildScoutCredits({ orders, people, credited, shares: { profit: sale.scoutShare, donation: sale.donationShare } });
}
