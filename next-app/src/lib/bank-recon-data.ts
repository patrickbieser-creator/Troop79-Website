/**
 * Bank reconciliation: reading everything the screen and the matcher need
 * (Plans/Bank-Reconciliation.md). Callers check finance rights first.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchAllRows } from '@/lib/supabase/paginate';
import type { AllyAccount } from '@/lib/bank-ally';
import { autoMatch, movePair } from '@/lib/bank-recon';
import { buildList, inBank, money, reconState, type DataBank, type DataFix, type DataLedger, type DataLink, type ListRow, type ReconData, type Snapshot } from '@/lib/bank-recon-month';

interface BankRowRecord { id: number; month: string; account: AllyAccount; posted_on: string; posted_time: string; description: string; type: string; amount: number; check_number: string | null; fingerprint: string; is_old_money: boolean }
interface LedgerRecord {
  id: number; occurred_on: string; account: string; amount: number; kind: string; method: string | null; memo: string | null; voided_at: string | null;
  transfer_group: string | null; signup_entry_id: number | null; reimbursement_id: number | null; wreath_order_id: number | null; wreath_sale_id: number | null; event_card_payment_id: number | null;
  created_at: string; void_reason: string | null; who: { display_name: string } | null; entered_by: { display_name: string } | null; event: { title: string } | null; bucket: { name: string } | null;
}
interface MonthRecord {
  month: string; note: string | null; finished_at: string | null; close_reason: string | null; difference: number | null; snapshot: Snapshot | null;
  old_money_closed: boolean; old_money_accepted: number; old_money_reason: string | null; old_money_more: boolean;
}
interface AuditRecord { id: number; action: string; entity_id: string | null; summary: string; details: Record<string, unknown> | null }

const LEDGER_COLUMNS = 'id, occurred_on, account, amount, kind, method, memo, voided_at, transfer_group, signup_entry_id, reimbursement_id, wreath_order_id, wreath_sale_id, event_card_payment_id, created_at, void_reason, who:people!financial_transactions_person_id_fkey(display_name), entered_by:people!financial_transactions_entered_by_person_id_fkey(display_name), event:calendar_entries(title), bucket:buckets(name)';

function must<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(`bank reconciliation: ${res.error.message}`);
  return res.data as T;
}

/** What an entry belongs to, in words. Mirrors _bank_entry_owner(), which is what actually refuses the change. */
function ownerOf(l: LedgerRecord, orders: ReadonlyMap<number, string>): string | null {
  if (l.event_card_payment_id !== null) return 'an event card payment';
  if (l.signup_entry_id !== null) return 'an event payment';
  if (l.wreath_order_id !== null) return `wreath order ${orders.get(l.wreath_order_id) ?? ''}`.trim();
  if (l.wreath_sale_id !== null) return 'the wreath sale';
  if (l.reimbursement_id !== null) return 'a reimbursement';
  return l.transfer_group !== null ? 'a transfer' : null;
}

export interface LoadedRecon extends ReconData {
  /** The newest bank fix. Finishing refuses if there's been another since. */
  latest: number;
  /** The saved rows' fingerprints and times, for the next upload. */
  savedRows: (DataBank & { fingerprint: string })[];
}

export async function loadRecon(sb: SupabaseClient): Promise<LoadedRecon> {
  const [months, balances, bankRows, linkRows, matchRows, matchEntries, rejects, moveRejects, waiting, ledgerRows, audit, kinds] = await Promise.all([
    sb.from('bank_months').select('month, note, finished_at, close_reason, difference, snapshot, old_money_closed, old_money_accepted, old_money_reason, old_money_more').order('month'),
    sb.from('bank_month_balances').select('month, account, start_balance, end_balance, covered_through').order('month'),
    fetchAllRows<BankRowRecord>((from, to) => sb.from('bank_rows').select('id, month, account, posted_on, posted_time, description, type, amount, check_number, fingerprint, is_old_money').order('id').range(from, to)),
    fetchAllRows<{ id: number; is_move: boolean; how: 'auto' | 'hand' }>((from, to) => sb.from('bank_match_links').select('id, is_move, how').order('id').range(from, to)),
    fetchAllRows<{ bank_row_id: number; link_id: number }>((from, to) => sb.from('bank_match_rows').select('bank_row_id, link_id').order('bank_row_id').range(from, to)),
    fetchAllRows<{ transaction_id: number; link_id: number }>((from, to) => sb.from('bank_match_entries').select('transaction_id, link_id').order('transaction_id').range(from, to)),
    fetchAllRows<{ bank_row_id: number; transaction_id: number }>((from, to) => sb.from('bank_match_rejects').select('bank_row_id, transaction_id').order('bank_row_id').order('transaction_id').range(from, to)),
    fetchAllRows<{ bank_row_id: number; other_row_id: number }>((from, to) => sb.from('bank_row_rejects').select('bank_row_id, other_row_id').order('bank_row_id').order('other_row_id').range(from, to)),
    fetchAllRows<{ transaction_id: number }>((from, to) => sb.from('bank_waiting').select('transaction_id').order('transaction_id').range(from, to)),
    fetchAllRows<LedgerRecord>((from, to) => sb.from('financial_transactions').select(LEDGER_COLUMNS).in('account', ['checking', 'savings']).order('id').range(from, to).overrideTypes<LedgerRecord[], { merge: false }>()),
    fetchAllRows<AuditRecord>((from, to) => sb.from('audit_log').select('id, action, entity_id, summary, details').eq('area', 'finance').like('action', 'bank.%').order('id', { ascending: false }).range(from, to)),
    sb.from('transaction_kinds').select('code, label')
  ]);
  const monthRecords = must(months) as unknown as MonthRecord[];
  const labels = new Map((must(kinds) as { code: string; label: string }[]).map((k) => [k.code, k.label]));

  // Entries a reconciled month remembers that have since been moved off checking and savings.
  const have = new Set(ledgerRows.map((l) => l.id));
  const remembered = monthRecords.flatMap((m) => (m.snapshot ? [...(m.snapshot.matches ?? []).flatMap((x) => x.ledger.map((e) => e.id)), ...(m.snapshot.open ?? []).map((e) => e.id)] : []));
  const moved = [...new Set([...remembered, ...matchEntries.map((e) => e.transaction_id)])].filter((id) => !have.has(id));
  const orderIds = [...new Set(ledgerRows.flatMap((l) => (l.wreath_order_id === null ? [] : [l.wreath_order_id])))];
  const [movedRows, orders] = await Promise.all([
    moved.length ? sb.from('financial_transactions').select(LEDGER_COLUMNS).in('id', moved) : { data: [], error: null },
    orderIds.length ? fetchAllRows<{ id: number; order_number: string }>((from, to) => sb.from('wreath_orders').select('id, order_number').in('id', orderIds).order('id').range(from, to)) : []
  ]);
  const orderNo = new Map(orders.map((o) => [o.id, o.order_number]));

  const ledger: DataLedger[] = [...ledgerRows, ...(must(movedRows) as unknown as LedgerRecord[])].map((l) => {
    return {
      id: l.id, date: l.occurred_on, amount: Number(l.amount), memo: l.memo, kind: l.kind, kindLabel: labels.get(l.kind) ?? l.kind, method: l.method,
      orderKey: l.wreath_order_id !== null ? `w${l.wreath_order_id}` : l.event_card_payment_id !== null ? `e${l.event_card_payment_id}` : null,
      account: l.account, voided: l.voided_at !== null, owner: ownerOf(l, orderNo), transferGroup: l.transfer_group,
      detail: {
        who: l.who?.display_name ?? null, event: l.event?.title ?? null, bucket: l.bucket?.name ?? null,
        enteredBy: l.entered_by?.display_name ?? null, enteredAt: l.created_at, voidedAt: l.voided_at, voidReason: l.void_reason
      }
    };
  });
  const savedRows = bankRows.map((b) => ({
    id: b.id, account: b.account, date: b.posted_on, time: b.posted_time, amount: Number(b.amount), description: b.description, type: b.type,
    checkNumber: b.check_number, oldMoney: b.is_old_money, fingerprint: b.fingerprint
  }));

  const links = new Map<number, DataLink>(linkRows.map((l) => [l.id, { id: l.id, how: l.how, move: l.is_move, bank: [], ledger: [] }]));
  for (const r of matchRows) links.get(r.link_id)?.bank.push(r.bank_row_id);
  for (const e of matchEntries) links.get(e.link_id)?.ledger.push(e.transaction_id);

  const undone = new Set(audit.filter((a) => a.action === 'bank.undo').map((a) => Number(a.details?.undoes)));
  const ids = (v: unknown) => (Array.isArray(v) ? v.map(Number) : []);
  const fixes: DataFix[] = audit
    .filter((a) => a.action !== 'bank.undo' && !undone.has(a.id) && a.entity_id !== null)
    .map((a) => ({
      id: a.id, month: a.entity_id!, action: a.action, summary: summaryOf(a), title: String(a.details?.title ?? ''),
      bank: ids(a.details?.bank), ledger: ids(a.details?.ledger),
      transaction: a.details?.transaction == null ? null : Number(a.details.transaction), link: a.details?.link == null ? null : Number(a.details.link),
      ...(Array.isArray(a.details?.replaced) && { replaced: (a.details.replaced as { id: number; bank: number[]; ledger: number[] }[]).map((k) => ({ id: Number(k.id), bank: ids(k.bank), ledger: ids(k.ledger) })) }),
      ...(Array.isArray(a.details?.months) && { months: a.details.months.map(String) })
    }));

  return {
    months: monthRecords.map((m) => ({
      month: m.month, note: m.note, finishedAt: m.finished_at, closeReason: m.close_reason, difference: m.difference === null ? null : Number(m.difference),
      snapshot: m.snapshot && { matches: m.snapshot.matches ?? [], waiting: m.snapshot.waiting ?? [], open: m.snapshot.open ?? [] },
      oldMoneyClosed: m.old_money_closed, oldMoneyAccepted: Number(m.old_money_accepted), oldMoneyReason: m.old_money_reason, oldMoneyMore: m.old_money_more
    })),
    balances: (must(balances) as { month: string; account: AllyAccount; start_balance: number; end_balance: number; covered_through: string }[]).map((b) => ({
      month: b.month, account: b.account, start: Number(b.start_balance), end: Number(b.end_balance), through: b.covered_through
    })),
    bank: savedRows,
    savedRows,
    ledger,
    links: stillTrue([...links.values()].filter((l) => l.bank.length), savedRows, ledger, new Set(monthRecords.filter((m) => m.finished_at).map((m) => m.month))),
    waiting: waiting.map((w) => w.transaction_id),
    rejected: [...rejects.map((r) => `${r.bank_row_id}:${r.transaction_id}`), ...moveRejects.map((r) => movePair(r.bank_row_id, r.other_row_id))],
    fixes,
    latest: audit[0]?.id ?? 0
  };
}

/** The audit trail is read by people without finance rights, so amounts stay in its details and are put into words here. */
const summaryOf = (a: AuditRecord) =>
  a.action === 'bank.use_bank_amount' ? `Ledger changed from ${money(Number(a.details?.old))} to ${money(Number(a.details?.new))}` : a.summary;

/**
 * A match in an open month ends when its entry is voided, moved off the bank's accounts or no longer adds up. The database
 * does the same on the next change (_bank_sweep); this keeps the page right until then, for view-only people too.
 */
function stillTrue(links: DataLink[], bank: readonly DataBank[], ledger: readonly DataLedger[], finished: ReadonlySet<string>): DataLink[] {
  const b = new Map(bank.map((x) => [x.id, x]));
  const l = new Map(ledger.map((x) => [x.id, x]));
  const cents = (n: number) => Math.round(n * 100);
  return links.filter((k) => {
    if (k.move || k.bank.some((id) => finished.has(b.get(id)!.date.slice(0, 7)))) return true;
    const entries = k.ledger.map((id) => l.get(id));
    if (!entries.length || entries.some((e) => !e || e.voided || !inBank(e.account))) return false;
    return k.bank.reduce((n, id) => n + cents(b.get(id)!.amount), 0) === entries.reduce((n, e) => n + cents(e!.amount), 0);
  });
}

/**
 * Matches whatever can now be matched, then reads everything again. An entry added or corrected in the Financial
 * Ledger is picked up this way too, the next time a treasurer opens the screen.
 */
export async function settleRecon(sb: SupabaseClient, personId: number | null): Promise<LoadedRecon> {
  const d = await loadRecon(sb);
  const links = autoMatch(reconState(d));
  if (links.length === 0) return d;
  const { data, error } = await sb.rpc('bank_recon_apply', { p_actor: personId, p_op: { op: 'auto', links: links.map((l) => ({ bank: l.bank, ledger: l.ledger })) } });
  if (error) throw new Error(`bank reconciliation: ${error.message}`);
  return (data as { added: number }).added ? loadRecon(sb) : d;
}

/** The same matching without saving it, for people who can only look and for other screens that quote the result. */
export async function viewRecon(sb: SupabaseClient): Promise<LoadedRecon> {
  const d = await loadRecon(sb);
  const found = autoMatch(reconState(d)).map((l, i): DataLink => ({ id: -1 - i, how: 'auto', move: l.ledger.length === 0, bank: [...l.bank], ledger: [...l.ledger] }));
  return found.length ? { ...d, links: [...d.links, ...found] } : d;
}

/** Every month with a statement, newest first. Empty, and one small read, until the first upload. */
export async function bankMonths(sb: SupabaseClient): Promise<ListRow[]> {
  const { data, error } = await sb.from('bank_months').select('month').limit(1);
  if (error) throw new Error(`bank reconciliation: ${error.message}`);
  return data.length ? buildList(await viewRecon(sb)).filter((r) => r.status !== 'none') : [];
}
