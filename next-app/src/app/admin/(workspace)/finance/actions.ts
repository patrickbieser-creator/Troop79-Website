'use server';

import { feeAmount, isNotionalAccount, money, uncreditedOverpayment, type PayMethod } from '@/lib/event-money';
import { GUEST_CLASSES } from '@/lib/participant-class';
import { PAY_CHOICE_LABEL, isPayChoice } from '@/lib/event-pay/options';
import {
  loadFamilyScoutAccounts,
  resolveScoutAccountPayer,
  type FamilyScoutAccount,
  type ScoutAccountPayer
} from '@/lib/family-scout-accounts';

/**
 * Troop Finances — read + write actions (Plans/Troop-Finances.md).
 *
 * Read actions (Phase 1) are reachable by finance.manage OR finance.view.
 * Write actions (Phase 2, below the READ / WRITE split) require
 * finance.manage outright — see requireCapability calls on each.
 */

import { revalidatePath } from 'next/cache';
import { requireAnyOf } from '@/lib/require-capability';
import { requireCapability } from '@/lib/require-capability';
import { createAdminClient } from '@/lib/supabase/server';
import { fetchAllRows } from '@/lib/supabase/paginate';
import { moneyScope } from '@/lib/event-money-scope';
import { bucketNameOf } from '@/lib/buckets';
import { signedReceiptMediaUrl } from '@/lib/receipt-media';
import { centralToday } from '@/lib/dates';
import { recordAudit } from '@/lib/audit';
import { cardCheckoutLive, cardDeps } from '@/lib/wreaths/stripe-client';
import { refundEventCardPayment } from '@/lib/event-pay/card';
import { isValidISODate } from '@/lib/date-entry';
import { signOffName, type AmountMode } from '@/lib/event-money';
import {
  FINANCE_PAGE_SIZE,
  computeBalance,
  ledgerToCsv,
  editTransactionGuard,
  bulkReassignGuard,
  amountRangeOrFilter,
  buildRunningFunds,
  runningFundsAsOf,
  TOTAL_FUNDS_ACCOUNTS,
  type Account,
  type ActivityTransactionRow,
  type TransactionKind,
  type TransactionKindRow,
  type TransactionMethod,
  type FinancialTransactionRow,
  type LedgerCsvRow,
  type RunningFundsInputRow
} from '@/lib/finance';

interface Result {
  ok: boolean;
  error?: string;
}

/** null = in no bucket; otherwise a real row id (qa-lead W5, 2026-10-17). */
function validBucketId(id: number | null | undefined): boolean {
  return id == null || (Number.isSafeInteger(id) && id > 0);
}

function revalidateFinance() {
  revalidatePath('/admin/finance');
}

export type LedgerSortKey = 'date' | 'account' | 'kind' | 'amount';

const SORT_TO_COLUMN: Record<LedgerSortKey, string> = {
  date: 'occurred_on',
  account: 'account',
  kind: 'kind',
  amount: 'amount'
};

export interface LedgerFilters {
  account?: Account;
  kind?: string;
  personId?: number;
  /** Case-insensitive substring match against the row's bucket name — "contains",
   *  not "equals", so "camp" finds every camping-related bucket without
   *  needing the exact full name. */
  activityLabel?: string;
  /** occurred_on range, both inclusive, both optional, YYYY-MM-DD. */
  dateFrom?: string;
  dateTo?: string;
  /**
   * Amount range by MAGNITUDE, not signed value — "between $50 and $200"
   * means a $75 expense or a $75 payment both match, not just one side of
   * zero. A treasurer searching for a specific dollar figure shouldn't have
   * to think about Direction to find it. Both optional, both non-negative.
   */
  amountMin?: number;
  amountMax?: number;
  sort?: LedgerSortKey;
  dir?: 'asc' | 'desc';
  page: number;
}

export interface LedgerRow {
  id: number;
  occurred_on: string;
  account: Account;
  amount: number;
  kind: string;
  method: string | null;
  person_id: number | null;
  personName: string | null;
  memo: string | null;
  /** The row's bucket (Plans/Buckets-Lookup.md) and its name, through the join. */
  bucket_id: number | null;
  bucketName: string | null;
  voided_at: string | null;
  /** Who entered this row and when (surfaced 2026-08-19). Both null for
   *  every historical import row — the import script never stamped an
   *  actor, and that's correct, not a gap: "existing entries that are
   *  blank are fine" (Patrick). */
  entered_by_person_id: number | null;
  enteredByName: string | null;
  created_at: string;
  /** Total funds (checking + savings) as they stood right after this row,
   *  chronologically — derived from the FULL history, not the display page
   *  (2026-08-21). A scout_account/scholarship row reads the funds at that
   *  moment; it doesn't move them. */
  runningFunds: number;
}

/** One page of transactions, newest first. This is a DISPLAY page (`.range()`
 *  for the current 50-row slice) — never use this to compute a balance; use
 *  the balance actions below, which pull the FULL history via fetchAllRows(). */
export async function listFinancialTransactionsAction(
  filters: LedgerFilters
): Promise<{ rows: LedgerRow[]; total: number }> {
  await requireAnyOf(['finance.manage', 'finance.view']);
  const supabase = createAdminClient();

  let q = supabase
    .from('financial_transactions')
    .select(
      'id, occurred_on, account, amount, kind, method, person_id, memo, bucket_id, bucket:buckets(name), voided_at, entered_by_person_id, created_at',
      { count: 'exact' }
    );
  if (filters.account) q = q.eq('account', filters.account);
  if (filters.kind) q = q.eq('kind', filters.kind);
  if (filters.personId) q = q.eq('person_id', filters.personId);
  if (filters.activityLabel) {
    // The bucket filter is a name search: match the buckets first, then their rows (no label column since Release 2).
    const { data: hits, error: bucketError } = await supabase.from('buckets').select('id').ilike('name', `%${filters.activityLabel}%`);
    if (bucketError) throw new Error(`listFinancialTransactionsAction failed: ${bucketError.message}`);
    // No bucket matches: no rows (qa-lead — don't lean on PostgREST's reading of an empty in.()).
    if (!hits?.length) return { rows: [], total: 0 };
    q = q.in('bucket_id', hits.map((b) => b.id as number));
  }
  if (filters.dateFrom) q = q.gte('occurred_on', filters.dateFrom);
  if (filters.dateTo) q = q.lte('occurred_on', filters.dateTo);
  if (filters.amountMin != null || filters.amountMax != null) {
    const min = filters.amountMin ?? 0;
    const max = filters.amountMax ?? null;
    const orFilter = amountRangeOrFilter(min, max);
    if (orFilter) q = q.or(orFilter);
    else if (max != null) q = q.gte('amount', -max).lte('amount', max);
  }

  const sortColumn = SORT_TO_COLUMN[filters.sort ?? 'date'];
  const ascending = filters.dir === 'asc';
  q = q.order(sortColumn, { ascending }).order('id', { ascending });

  const from = (filters.page - 1) * FINANCE_PAGE_SIZE;
  const { data, count, error } = await q.range(from, from + FINANCE_PAGE_SIZE - 1);
  if (error) throw new Error(`listFinancialTransactionsAction failed: ${error.message}`);

  const rawRows = ((data ?? []) as unknown as (Omit<LedgerRow, 'personName' | 'enteredByName' | 'runningFunds' | 'bucketName'> & { bucket: unknown })[]).map(
    ({ bucket, ...r }) => ({ ...r, bucketName: bucketNameOf(bucket) })
  );
  const personIds = [
    ...new Set(
      rawRows.flatMap((r) => [r.person_id, r.entered_by_person_id]).filter((id): id is number => id != null)
    )
  ];
  // Running Total Funds needs the FULL checking+savings history (the
  // display page alone can't know what came before it) — fetchAllRows, same
  // as the balance actions; never `.range()`-capped. Names and history are
  // independent lookups, so they run together.
  const [nameMap, fundsHistory] = await Promise.all([
    loadNames(supabase, personIds),
    fetchAllRows<RunningFundsInputRow>((from, to) =>
      supabase
        .from('financial_transactions')
        .select('id, occurred_on, account, amount, voided_at')
        .in('account', [...TOTAL_FUNDS_ACCOUNTS])
        .order('occurred_on', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
    )
  ]);
  const fundsSeries = buildRunningFunds(fundsHistory);

  const rows: LedgerRow[] = rawRows.map((r) => ({
    ...r,
    personName: r.person_id != null ? (nameMap.get(r.person_id) ?? `#${r.person_id}`) : null,
    enteredByName:
      r.entered_by_person_id != null ? (nameMap.get(r.entered_by_person_id) ?? `#${r.entered_by_person_id}`) : null,
    runningFunds: runningFundsAsOf(fundsSeries, r)
  }));

  return { rows, total: count ?? 0 };
}

export interface AccountBalances {
  checking: number;
  savings: number;
  scholarship: number;
  sofi: number;
}

/** Derived from the FULL transaction history — never a stored balance
 *  column, and never just the current display page. */
export async function getAccountBalancesAction(): Promise<AccountBalances> {
  await requireAnyOf(['finance.manage', 'finance.view']);
  const supabase = createAdminClient();
  const groups = await loadBalanceGroups(supabase);
  return {
    checking: accountBalance(groups, 'checking'),
    savings: accountBalance(groups, 'savings'),
    scholarship: accountBalance(groups, 'scholarship'),
    sofi: accountBalance(groups, 'sofi')
  };
}

/** One (account, person) balance group from finance_balances() — Postgres sums the table
 *  (voided rows excluded, integer cents), so no action has to read every transaction. A few dozen
 *  groups (accounts + scouts), far under the PostgREST 1000-row cap. */
interface BalanceGroup {
  account: Account;
  person_id: number | null;
  balance_cents: number;
}

async function loadBalanceGroups(
  supabase: ReturnType<typeof createAdminClient>,
  asOf?: string
): Promise<BalanceGroup[]> {
  const { data, error } = await supabase.rpc('finance_balances', asOf ? { p_as_of: asOf } : {});
  if (error) throw new Error(error.message);
  return ((data ?? []) as { account: Account; person_id: number | null; balance_cents: number | string }[]).map((g) => ({
    account: g.account,
    person_id: g.person_id,
    balance_cents: Number(g.balance_cents)
  }));
}

/** An account's balance in dollars — the sum of its groups, like computeBalance without a person filter. */
function accountBalance(groups: readonly BalanceGroup[], account: Account): number {
  return groups.filter((g) => g.account === account).reduce((sum, g) => sum + g.balance_cents, 0) / 100;
}

export interface ScoutBalanceRow {
  personId: number;
  personName: string;
  balance: number;
}

export async function getScoutAccountBalancesAction(): Promise<ScoutBalanceRow[]> {
  await requireAnyOf(['finance.manage', 'finance.view']);
  const supabase = createAdminClient();
  const groups = await loadBalanceGroups(supabase);
  const balances = new Map<number, number>();
  for (const g of groups) {
    if (g.account === 'scout_account' && g.person_id !== null) balances.set(g.person_id, g.balance_cents / 100);
  }
  const personIds = [...balances.keys()];
  if (personIds.length === 0) return [];

  const nameMap = await loadNames(supabase, personIds);

  return personIds
    .map((personId) => ({
      personId,
      personName: nameMap.get(personId) ?? `#${personId}`,
      balance: balances.get(personId) ?? 0
    }))
    .sort((a, b) => a.personName.localeCompare(b.personName));
}

async function loadNames(
  supabase: ReturnType<typeof createAdminClient>,
  personIds: number[]
): Promise<Map<number, string>> {
  const nameMap = new Map<number, string>();
  if (personIds.length === 0) return nameMap;
  const { data } = await supabase.from('people').select('id, display_name').in('id', personIds);
  for (const p of (data ?? []) as { id: number; display_name: string }[]) {
    nameMap.set(p.id, p.display_name);
  }
  return nameMap;
}

// ═══════════════════════════════════════════════════════════════════════
// WRITE actions (Phase 2) — every one below requires finance.manage
// outright, not finance.view. See lib/require-capability.ts.
// ═══════════════════════════════════════════════════════════════════════

export interface AddTransactionInput {
  occurredOn: string; // YYYY-MM-DD
  account: Account;
  amount: number; // signed
  kind: TransactionKind;
  method: TransactionMethod | null;
  personId: number | null; // required when account === 'scout_account'
  memo: string | null;
  /** The bucket (Plans/Buckets-Lookup.md); null = in no bucket. */
  bucketId: number | null;
}

/** General single-leg transaction entry — the workhorse of the treasurer
 *  workspace. For a checking<->savings transfer or a scout-account deposit
 *  that also touches the real bank balance, use addTransferAction instead
 *  (it writes the paired legs atomically-in-intent via a shared
 *  transfer_group, which this function deliberately does not do). */
export async function addTransactionAction(input: AddTransactionInput): Promise<Result> {
  const actor = await requireCapability('finance.manage');
  if (input.amount === 0) return { ok: false, error: 'Amount cannot be zero.' };
  if (input.account === 'scout_account' && input.personId == null) {
    return { ok: false, error: 'A scout account transaction needs a person.' };
  }
  if (!validBucketId(input.bucketId)) return { ok: false, error: 'Not a real bucket.' };

  const supabase = createAdminClient();
  const { error } = await supabase.from('financial_transactions').insert({
    occurred_on: input.occurredOn,
    account: input.account,
    amount: input.amount,
    kind: input.kind,
    method: input.method,
    person_id: input.account === 'scout_account' ? input.personId : (input.personId ?? null),
    memo: input.memo,
    bucket_id: input.bucketId,
    source: 'app',
    entered_by_person_id: actor.personId
  });
  if (error) return { ok: false, error: error.message };

  revalidateFinance();
  return { ok: true };
}

/** Void, don't delete — the audit trail survives every treasurer
 *  correction. Balance queries already filter on voided_at is null. */
export async function voidTransactionAction(id: number): Promise<Result> {
  const actor = await requireCapability('finance.manage');
  const supabase = createAdminClient();
  const { error } = await supabase
    .from('financial_transactions')
    .update({ voided_at: new Date().toISOString(), voided_by_person_id: actor.personId })
    .eq('id', id)
    .is('voided_at', null);
  if (error) return { ok: false, error: error.message };

  revalidateFinance();
  return { ok: true };
}

export interface EditTransactionInput {
  id: number;
  occurredOn: string;
  account: Account;
  amount: number;
  kind: TransactionKind;
  method: TransactionMethod | null;
  personId: number | null;
  memo: string | null;
  bucketId: number | null;
}

/** In-place correction — typos happen (Patrick, 2026-08-18). Deliberately
 *  distinct from void: void is for a transaction that shouldn't have
 *  existed at all; edit is for one that did happen but got keyed in wrong. */
export async function editTransactionAction(input: EditTransactionInput): Promise<Result> {
  await requireCapability('finance.manage');
  if (input.amount === 0) return { ok: false, error: 'Amount cannot be zero.' };
  if (input.account === 'scout_account' && input.personId == null) {
    return { ok: false, error: 'A scout account transaction needs a person.' };
  }

  if (!validBucketId(input.bucketId)) return { ok: false, error: 'Not a real bucket.' };
  const supabase = createAdminClient();
  const { data: existing, error: findError } = await supabase
    .from('financial_transactions')
    .select('id, voided_at, signup_entry_id, reimbursement_id, wreath_sale_id')
    .eq('id', input.id)
    .maybeSingle();
  if (findError) return { ok: false, error: findError.message };
  const guardError = editTransactionGuard(existing);
  if (guardError) return { ok: false, error: guardError };

  const { error } = await supabase
    .from('financial_transactions')
    .update({
      occurred_on: input.occurredOn,
      account: input.account,
      amount: input.amount,
      kind: input.kind,
      method: input.method,
      person_id: input.account === 'scout_account' ? input.personId : (input.personId ?? null),
      memo: input.memo,
      bucket_id: input.bucketId,
      updated_at: new Date().toISOString()
    })
    .eq('id', input.id);
  if (error) return { ok: false, error: error.message };

  revalidateFinance();
  return { ok: true };
}

export interface BulkReassignResult extends Result {
  updated: number;
}

export interface BulkReassignUpdates {
  kind?: TransactionKind;
  /** Undefined = leave the bucket alone. An id = move every selected row
   *  into that bucket — there is no bulk "clear" here; that's the one case
   *  still left to a single-row edit. */
  bucketId?: number;
}

/**
 * Reassign Kind and/or Bucket on a batch of transactions at once — a pure
 * label change, unlike editTransactionAction (which also touches
 * amount/account and so carries the signup/reimbursement guard). Neither
 * field can affect the balance (Kind carries no direction, 2026-08-20;
 * Activity never did), so no guard beyond capability + valid values is
 * needed.
 *
 * Built for the 'income'/'expense' Kind retirement (Patrick, 2026-08-20):
 * filter the ledger to Kind=income or Kind=expense, select a page's worth,
 * reassign to a real category, repeat until both are empty — then those two
 * values can be deleted from transaction_kinds for good (deleteTransactionKindAction,
 * below). Activity rides along in the
 * same bar for the same workflow: fixing several mis-tagged/blank-activity
 * rows found while doing that pass, without leaving this tool and using the
 * separate global Rename/Merge Activity tool (which renames EVERY row under
 * a label, not just the ones selected here).
 */
export async function bulkReassignAction(ids: number[], updates: BulkReassignUpdates): Promise<BulkReassignResult> {
  try {
    await requireCapability('finance.manage');
  } catch {
    return { ok: false, error: 'Not authenticated', updated: 0 };
  }
  if (!Array.isArray(ids) || ids.length === 0) return { ok: false, error: 'Nothing selected.', updated: 0 };
  if (updates.kind == null && updates.bucketId == null) {
    return { ok: false, error: 'Pick a Kind and/or a Bucket to apply.', updated: 0 };
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (updates.kind != null) patch.kind = updates.kind;
  if (updates.bucketId != null) {
    if (!validBucketId(updates.bucketId)) return { ok: false, error: 'Not a real bucket.', updated: 0 };
    patch.bucket_id = updates.bucketId;
  }

  const supabase = createAdminClient();
  const { data: selected, error: readError } = await supabase.from('financial_transactions').select('wreath_sale_id').in('id', ids);
  if (readError) return { ok: false, error: readError.message, updated: 0 };
  const refusal = bulkReassignGuard((selected ?? []) as { wreath_sale_id: number | null }[], updates);
  if (refusal) return { ok: false, error: refusal, updated: 0 };
  const { error, count } = await supabase
    .from('financial_transactions')
    .update(patch, { count: 'exact' })
    .in('id', ids);
  if (error) {
    // 23503 = FK violation — transaction_kinds no longer has the code
    // typed in, which happens if it was deleted from another tab mid-edit.
    return {
      ok: false,
      error: error.code === '23503' ? 'Not a real Kind or Bucket — it may have just been removed.' : error.message,
      updated: 0
    };
  }
  revalidateFinance();
  return { ok: true, updated: count ?? ids.length };
}

export interface AddTransferInput {
  occurredOn: string;
  fromAccount: 'checking' | 'savings';
  toAccount: 'checking' | 'savings';
  amount: number; // positive; the two legs get +amount / -amount
  memo: string | null;
}

/** Both legs of a real transfer, sharing one transfer_group so they always
 *  read as a pair rather than two unrelated rows. */
export async function addTransferAction(input: AddTransferInput): Promise<Result> {
  const actor = await requireCapability('finance.manage');
  if (input.amount <= 0) return { ok: false, error: 'Transfer amount must be positive.' };
  if (input.fromAccount === input.toAccount) return { ok: false, error: 'Pick two different accounts.' };

  const supabase = createAdminClient();
  const transferGroup = crypto.randomUUID();
  const base = {
    occurred_on: input.occurredOn,
    kind: 'transfer' as const,
    method: 'bank' as const,
    memo: input.memo,
    source: 'app' as const,
    entered_by_person_id: actor.personId,
    transfer_group: transferGroup
  };
  const { error } = await supabase.from('financial_transactions').insert([
    { ...base, account: input.fromAccount, amount: -Math.abs(input.amount) },
    { ...base, account: input.toAccount, amount: Math.abs(input.amount) }
  ]);
  if (error) return { ok: false, error: error.message };

  revalidateFinance();
  return { ok: true };
}

export interface RecordEventFeePaymentInput {
  signupEntryId: number;
  amount: number;
  /** Ledger methods plus 'scholarship' (the scholarship fund pays: account
   *  'scholarship', method 'other'). */
  method: PayMethod;
  /** For revalidating the roster/Money pages this payment was recorded from. */
  signupId?: number;
  /** Defaults to today. */
  occurredOn?: string;
  memo?: string | null;
  /** Client-minted; a retried click with the same key is a no-op. */
  idempotencyKey?: string;
  /** Method 'scout_account' only: whose account pays. Omitted = the attendee's
   *  own; otherwise it must be someone in the attendee's family
   *  (lib/family-scout-accounts — checked here, not trusted from the client). */
  scoutAccountPersonId?: number | null;
}

/** The event's bucket for a money row linked to it (Buckets Release 2): the event's own, or — when it has none —
 *  the bucket named for its title, found or created and linked to the event (`event_bucket()`, the explicit form of
 *  what the label sync trigger did for a fee row labelled with the event title). */
async function eventBucketId(supabase: ReturnType<typeof createAdminClient>, calendarEntryId: number | null): Promise<number | null> {
  if (calendarEntryId == null) return null;
  const { data, error } = await supabase.rpc('event_bucket', { p_calendar_entry_id: calendarEntryId });
  if (error) throw new Error(`event_bucket failed: ${error.message}`);
  return (data as number | null) ?? null;
}

/** The bucket a name means, created when new (`bucket_id_for_name()`). */
async function bucketIdForName(supabase: ReturnType<typeof createAdminClient>, name: string): Promise<number | null> {
  const { data, error } = await supabase.rpc('bucket_id_for_name', { p_name: name });
  if (error) throw new Error(`bucket_id_for_name failed: ${error.message}`);
  return (data as number | null) ?? null;
}

/** Resolve the event (calendar entry id + title) behind a signup entry, so a
 *  money row can carry calendar_entry_id and the event's bucket. */
async function eventForSignupEntry(
  supabase: ReturnType<typeof createAdminClient>,
  signupEntryId: number
): Promise<{ entry: { id: number; person_id: number | null; event_signup_id: number; participant_class: string | null; isGuest: boolean }; calendarEntryId: number | null; title: string | null } | null> {
  const { data: entry } = await supabase
    .from('signup_entries')
    .select('id, person_id, event_signup_id, participant_class')
    .eq('id', signupEntryId)
    .maybeSingle();
  if (!entry) return null;
  const raw = entry as { id: number; person_id: number | null; event_signup_id: number; participant_class: string | null };
  // A guest row carries a person_id since Guests as People (2026-08-23); the
  // class is what says "guest" now, not a missing person.
  const e = { ...raw, isGuest: raw.person_id == null || (GUEST_CLASSES as readonly string[]).includes(raw.participant_class ?? '') };
  const { data: sig } = await supabase
    .from('event_signups')
    .select('calendar_entry_id, calendar_entries!inner(title)')
    .eq('id', e.event_signup_id)
    .maybeSingle();
  const s = sig as unknown as { calendar_entry_id: number; calendar_entries: { title: string } } | null;
  return { entry: e, calendarEntryId: s?.calendar_entry_id ?? null, title: s?.calendar_entries?.title ?? null };
}

/** Whose scout account a fee row lands on. Cash and scholarship rows keep the
 *  attendee; a scout-account row may name a family member instead, and a guest
 *  (no account of their own) must. */
async function scoutAccountPayerFor(
  supabase: ReturnType<typeof createAdminClient>,
  ctx: { entry: { person_id: number | null; isGuest: boolean } },
  method: PayMethod,
  requestedPersonId: number | null | undefined
): Promise<ScoutAccountPayer> {
  if (method !== 'scout_account') return { ok: true, personId: ctx.entry.person_id, onBehalfOf: null };
  const payer = await resolveScoutAccountPayer(supabase, ctx.entry.person_id, requestedPersonId);
  if (payer.ok && ctx.entry.isGuest && payer.personId === ctx.entry.person_id) {
    return { ok: false, error: 'A guest has no scout account — choose a family member’s account.' };
  }
  return payer;
}

/** A payment or refund date from the Money tab: a real day, from 1900, not in the future (Central). Omitted = today. */
function paidOnProblem(occurredOn: string | undefined): string | null {
  if (occurredOn === undefined) return null;
  if (typeof occurredOn !== 'string' || !isValidISODate(occurredOn)) return 'Pick the date it was paid.';
  if (occurredOn > centralToday()) return 'Pick a date that isn’t in the future.';
  return null;
}

/** An optional reason (custom amount, void): trimmed, null when blank, at most 200 characters. */
function optionalReason(reason: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (reason == null) return { ok: true, value: null };
  if (typeof reason !== 'string') return { ok: false, error: 'Type the reason as text.' };
  const v = reason.trim();
  if (v.length > 200) return { ok: false, error: 'Keep the reason under 200 characters.' };
  return { ok: true, value: v || null };
}

/** A money write the database refused for a reason no screen should show raw: log the code, say something useful. */
function moneyWriteFailed(error: { code?: string; message: string }): Result {
  console.error('event money write failed:', error.code ?? 'unknown');
  return { ok: false, error: 'Couldn’t save that. Try again, or reload the page.' };
}

function revalidateEventMoney(signupId?: number) {
  revalidateFinance();
  if (signupId) {
    revalidatePath(`/admin/rosters/${signupId}`);
    revalidatePath(`/admin/rosters/${signupId}/money`);
  }
}

/** The event-fee integration point (Plans/Troop-Finances.md, revised by
 *  Plans/Event-Logistics.md §C, 2026-08-22): writes ONE transaction linked to
 *  the signup entry. Many per entry are allowed — installments, split methods —
 *  and the entry's paid/balance is DERIVED from them (signup_entry_balances),
 *  never flagged. `owed` stays derived from event_prices (or the per-entry
 *  override); this never copies that amount into a stored "charge" row.
 *  A retried click carries the same idempotency key and is a no-op. */
export async function recordEventFeePaymentAction(input: RecordEventFeePaymentInput): Promise<Result> {
  // calendar.write OR finance.manage — "whoever can already mark payment_received
  // today keeps that power" (Plans/Troop-Finances.md's original design intent
  // for this integration point). Restored 2026-08-18 after qa-lead flagged that
  // an earlier pass had narrowed this to finance.manage-only, which would have
  // locked ordinary event leaders out of a checkbox they already used.
  const actor = await requireAnyOf(['calendar.write', 'finance.manage']);
  if (!(input.amount > 0)) return { ok: false, error: 'Amount must be positive.' };
  const dateProblem = paidOnProblem(input.occurredOn);
  if (dateProblem) return { ok: false, error: dateProblem };

  const supabase = createAdminClient();
  const ctx = await eventForSignupEntry(supabase, input.signupEntryId);
  if (!ctx) return { ok: false, error: 'Signup entry not found.' };

  // Paid from a notional account (scout account, scholarship fund) = a NEGATIVE
  // row on that account — its balance goes down; the event reads it as +paid
  // (the balances view flips notional fee rows). Cash methods land in checking.
  const account: Account = input.method === 'scout_account' ? 'scout_account' : input.method === 'scholarship' ? 'scholarship' : 'checking';
  const storedMethod: TransactionMethod = input.method === 'scholarship' ? 'other' : input.method;
  const payer = await scoutAccountPayerFor(supabase, ctx, input.method, input.scoutAccountPersonId);
  if (!payer.ok) return { ok: false, error: payer.error };
  const { error: insertError } = await supabase.from('financial_transactions').insert({
    occurred_on: input.occurredOn ?? centralToday(),
    account,
    amount: isNotionalAccount(account) ? -Math.abs(input.amount) : input.amount,
    kind: 'event_fee',
    method: storedMethod,
    person_id: payer.personId,
    signup_entry_id: ctx.entry.id,
    calendar_entry_id: ctx.calendarEntryId,
    bucket_id: await eventBucketId(supabase, ctx.calendarEntryId),
    // Paid from a family member's account: the memo says who the fee was for,
    // so that family's scout-account history and the ledger both read right.
    memo:
      input.method === 'scholarship'
        ? `Scholarship fund${input.memo?.trim() ? ` — ${input.memo.trim()}` : ''}`
        : [payer.onBehalfOf ? `For ${payer.onBehalfOf}` : null, input.memo?.trim() || null].filter(Boolean).join(' — ') || null,
    source: 'app',
    entered_by_person_id: actor.personId,
    idempotency_key: input.idempotencyKey ?? null
  });
  if (insertError) {
    if (insertError.code === '23505' && input.idempotencyKey) {
      revalidateEventMoney(input.signupId);
      return { ok: true }; // the retry of a write that already landed
    }
    return moneyWriteFailed(insertError);
  }

  revalidateEventMoney(input.signupId);
  return { ok: true };
}

/** Void ONE event-fee transaction by id — a real correction, not a delete.
 *  With many payments per entry, "un-tick the box" is gone; the Money tab
 *  voids the specific row. */
export async function voidEventFeePaymentAction(transactionId: number, signupId?: number, reason?: string | null): Promise<Result> {
  // Same calendar.write-OR-finance.manage gate as recordEventFeePaymentAction —
  // whoever can record a payment must be able to correct it too.
  const actor = await requireAnyOf(['calendar.write', 'finance.manage']);
  const why = optionalReason(reason);
  if (!why.ok) return { ok: false, error: why.error };
  const supabase = createAdminClient();

  const { data: txn, error: findError } = await supabase
    .from('financial_transactions')
    .select('id, signup_entry_id, kind, voided_at')
    .eq('id', transactionId)
    .maybeSingle();
  if (findError) return moneyWriteFailed(findError);
  const t = txn as { id: number; signup_entry_id: number | null; kind: string; voided_at: string | null } | null;
  if (!t) return { ok: false, error: 'Transaction not found.' };
  if (t.signup_entry_id == null || t.kind !== 'event_fee') {
    return { ok: false, error: 'Only event-fee payments can be voided here — use the Financial Ledger for other rows.' };
  }
  if (t.voided_at) return { ok: true };

  const { error: voidError } = await supabase
    .from('financial_transactions')
    .update({ voided_at: new Date().toISOString(), voided_by_person_id: actor.personId, void_reason: why.value })
    .eq('id', t.id);
  if (voidError) return moneyWriteFailed(voidError);

  revalidateEventMoney(signupId);
  return { ok: true };
}

/** A refund is a NEGATIVE event_fee row linked to the entry — the balance view
 *  nets it, the Activity Report nets it, and Kind stays a tag (finance.ts: the
 *  signed amount is the only thing that decides money in vs. out). */
export async function refundEventFeeAction(input: {
  signupEntryId: number;
  amount: number;
  method: PayMethod;
  memo?: string | null;
  signupId?: number;
  idempotencyKey?: string;
  /** As on a payment: whose scout account the refund goes back into. */
  scoutAccountPersonId?: number | null;
  /** Defaults to today. */
  occurredOn?: string;
}): Promise<Result> {
  const actor = await requireAnyOf(['calendar.write', 'finance.manage']);
  if (!(input.amount > 0)) return { ok: false, error: 'Refund amount must be positive.' };
  const dateProblem = paidOnProblem(input.occurredOn);
  if (dateProblem) return { ok: false, error: dateProblem };
  const supabase = createAdminClient();
  const ctx = await eventForSignupEntry(supabase, input.signupEntryId);
  if (!ctx) return { ok: false, error: 'Signup entry not found.' };
  const account: Account = input.method === 'scout_account' ? 'scout_account' : input.method === 'scholarship' ? 'scholarship' : 'checking';
  const payer = await scoutAccountPayerFor(supabase, ctx, input.method, input.scoutAccountPersonId);
  if (!payer.ok) return { ok: false, error: payer.error };
  const { error } = await supabase.from('financial_transactions').insert({
    occurred_on: input.occurredOn ?? centralToday(),
    account,
    // A refund INTO a notional account is a positive row there (balance back up);
    // the event reads it as −paid. Cash refunds are negative on checking.
    amount: isNotionalAccount(account) ? Math.abs(input.amount) : -Math.abs(input.amount),
    kind: 'event_fee',
    method: input.method === 'scholarship' ? 'other' : input.method,
    person_id: payer.personId,
    signup_entry_id: ctx.entry.id,
    calendar_entry_id: ctx.calendarEntryId,
    bucket_id: await eventBucketId(supabase, ctx.calendarEntryId),
    memo: [input.memo?.trim() || 'Refund', payer.onBehalfOf ? `for ${payer.onBehalfOf}` : null].filter(Boolean).join(' — '),
    source: 'app',
    entered_by_person_id: actor.personId,
    idempotency_key: input.idempotencyKey ?? null
  });
  if (error) {
    if (error.code === '23505' && input.idempotencyKey) return { ok: true };
    return moneyWriteFailed(error);
  }
  revalidateEventMoney(input.signupId);
  return { ok: true };
}

/** "Refund to card" on the Money tab (Patrick, 2026-11-14): returns one card payment in full through Stripe.
 *  finance.manage only, as the wreath refund (qa-lead): it moves real money and can't be undone, unlike the hand
 *  Refund, which only writes a row. Nothing is booked here: the charge.refunded webhook reverses the payment and the
 *  card fee on the ledger a few seconds later. `idempotencyKey` is per click (a retry after a failure is a new key). */
export async function refundEventCardPaymentAction(cardPaymentId: number, signupId: number, idempotencyKey?: string): Promise<Result> {
  await requireCapability('finance.manage');
  if (!Number.isSafeInteger(cardPaymentId) || !Number.isSafeInteger(signupId)) return { ok: false, error: 'Pick a card payment.' };
  if (!cardCheckoutLive()) return { ok: false, error: 'Card payments aren’t configured, so there is nothing to refund here.' };
  const key = typeof idempotencyKey === 'string' && /^[\w-]{1,64}$/.test(idempotencyKey) ? idempotencyKey : crypto.randomUUID();
  const res = await refundEventCardPayment({ cardPaymentId, signupId, idempotencyKey: key }, cardDeps());
  if (!res.ok) return { ok: false, error: res.error };
  // The money has moved: a failed audit write must not read as a failed refund.
  await recordAudit({
    area: 'calendar',
    action: 'refund_card',
    entityType: 'event_card_payment',
    entityId: cardPaymentId,
    summary: 'Refunded an event card payment',
    details: [
      { field: 'Refund', from: '—', to: `${money(res.total)} to the card` },
      { field: 'Stripe refund', from: '—', to: res.refundId }
    ]
  }).catch((e) => console.error('[events] refund audit failed', e instanceof Error ? e.message : e));
  revalidateEventMoney(signupId);
  return { ok: true };
}

/** Overpayment → scout-account credit (Patrick: "a perfect place to put it").
 *  The fee money already sits in checking; the credit is the NOTIONAL
 *  scout_account +X (kind adjustment, linked to the entry and the event),
 *  the finance plan's two-row pattern. The entry keeps showing the
 *  overpayment with a "credited" note — nothing is hidden or re-stated. */
export async function creditOverpaymentAction(input: {
  signupEntryId: number;
  amount: number;
  signupId?: number;
  idempotencyKey?: string;
}): Promise<Result> {
  const actor = await requireAnyOf(['calendar.write', 'finance.manage']);
  if (!(input.amount > 0)) return { ok: false, error: 'Credit amount must be positive.' };
  const supabase = createAdminClient();
  const ctx = await eventForSignupEntry(supabase, input.signupEntryId);
  if (!ctx) return { ok: false, error: 'Signup entry not found.' };
  if (ctx.entry.isGuest) return { ok: false, error: 'A guest has no scout account to credit.' };
  // Never credit more than the overpayment that is still uncredited — a second
  // click, a retry, or a stale tab must not mint a second credit (Patrick,
  // 2026-08-22: three clicks, three credits). Both figures are derived live.
  const [{ data: bal }, { data: prior }] = await Promise.all([
    supabase.from('signup_entry_balances').select('balance').eq('entry_id', ctx.entry.id).maybeSingle(),
    supabase
      .from('financial_transactions')
      .select('amount')
      .eq('signup_entry_id', ctx.entry.id)
      .eq('account', 'scout_account')
      .eq('kind', 'adjustment')
      .gt('amount', 0)
      .is('voided_at', null)
  ]);
  const credited = ((prior ?? []) as { amount: number }[]).reduce((n, r) => n + Number(r.amount), 0);
  const room = uncreditedOverpayment(Number((bal as { balance: number } | null)?.balance ?? 0));
  if (room <= 0) return { ok: false, error: credited > 0 ? `Already credited ${money(credited)} — nothing left to credit.` : 'Nothing is overpaid on this entry.' };
  if (Math.abs(input.amount) > room + 0.005) return { ok: false, error: `Only ${money(room)} is still uncredited.` };
  const { error } = await supabase.from('financial_transactions').insert({
    occurred_on: centralToday(),
    account: 'scout_account',
    amount: Math.abs(input.amount),
    kind: 'adjustment',
    method: 'other',
    person_id: ctx.entry.person_id,
    signup_entry_id: ctx.entry.id,
    calendar_entry_id: ctx.calendarEntryId,
    bucket_id: await eventBucketId(supabase, ctx.calendarEntryId),
    memo: `Overpayment credit${ctx.title ? ` — ${ctx.title}` : ''}`,
    source: 'app',
    entered_by_person_id: actor.personId,
    idempotency_key: input.idempotencyKey ?? null
  });
  if (error) {
    if (error.code === '23505' && input.idempotencyKey) return { ok: true };
    return moneyWriteFailed(error);
  }
  revalidateEventMoney(input.signupId);
  return { ok: true };
}

/** What one person owes (Tesomas tiers, BWCA 840 vs 850, Lapham "Expected"): null = the tier, 0 = Not paying, else a
 *  custom amount with an optional reason (Plans/Event-Money-Ledger-Redesign.md). One RPC writes the override, its
 *  reason and the history row together; saving what is already saved writes nothing. */
export async function setAmountOverrideAction(
  signupEntryId: number,
  amount: number | null,
  signupId?: number,
  reason?: string | null
): Promise<Result> {
  const actor = await requireAnyOf(['calendar.write', 'finance.manage']);
  if (!Number.isSafeInteger(signupEntryId)) return { ok: false, error: 'Pick a person.' };
  if (amount != null && !(typeof amount === 'number' && Number.isFinite(amount) && amount >= 0)) return { ok: false, error: 'Amount must be zero or more.' };
  const why = optionalReason(reason);
  if (!why.ok) return { ok: false, error: why.error };
  const supabase = createAdminClient();
  const { error } = await supabase.rpc('set_entry_amount_override', {
    p_entry_id: signupEntryId,
    p_amount: amount == null ? null : Math.round(amount * 100) / 100,
    p_reason: why.value,
    p_changed_by_person_id: actor.personId,
    p_changed_by_label: actor.label
  });
  if (error) {
    if (error.code === 'T7902') return { ok: false, error: error.message };
    console.error('set_entry_amount_override failed:', error.code ?? 'unknown');
    return { ok: false, error: 'Couldn’t save the amount. Try again.' };
  }
  revalidateEventMoney(signupId);
  return { ok: true };
}

export interface AddEventExpenseInput {
  signupId: number;
  calendarEntryId: number;
  occurredOn: string;
  /** Entered positive; stored negative. */
  amount: number;
  memo: string;
  /** 'troop' = the troop paid (check / card / bank) — a real expense row now.
   *  A person id = that person fronted it — a reimbursement request is
   *  created; the expense row is written when it is paid out
   *  (markReimbursementPaidAction), the one writer for that money. */
  paidBy: 'troop' | number;
  /** WHO paid — always an adult leader (Patrick, 2026-08-22: "we need to know
   *  who paid for something"). For a troop-funds expense this is the leader who
   *  used the card / wrote the check and lands in person_id on the expense
   *  row; for a fronted expense the requester IS the payer. Required. */
  payerPersonId: number;
  method: TransactionMethod;
  idempotencyKey?: string;
}

/** Expenses from the event's Money tab (the sheet's expense list). Patrick:
 *  "Expenses could be entered by any leader with access" — calendar.write or
 *  finance.manage; everything stays visible to leaders, which is the control. */
export async function addEventExpenseAction(input: AddEventExpenseInput): Promise<Result> {
  const actor = await requireAnyOf(['calendar.write', 'finance.manage']);
  if (!(input.amount > 0)) return { ok: false, error: 'Amount must be positive.' };
  const memo = input.memo.trim();
  if (!memo) return { ok: false, error: 'Say what the expense was for.' };
  if (!Number.isInteger(input.payerPersonId) || input.payerPersonId <= 0) return { ok: false, error: 'Say who paid.' };
  const supabase = createAdminClient();
  const { data: cal } = await supabase.from('calendar_entries').select('id, title, bucket_id').eq('id', input.calendarEntryId).maybeSingle();
  if (!cal) return { ok: false, error: 'Event not found.' };
  const title = (cal as { title: string }).title;

  if (input.paidBy === 'troop') {
    const { error } = await supabase.from('financial_transactions').insert({
      occurred_on: input.occurredOn,
      account: 'checking',
      amount: -Math.abs(input.amount),
      kind: 'expense',
      method: input.method,
      person_id: input.payerPersonId,
      memo,
      calendar_entry_id: input.calendarEntryId,
      // The event's bucket, else the bucket named for its title — but only a fee row claims a bucket for the event
      // (the Release 1 sync-trigger rule, kept by qa-lead 2026-10-18), so an expense never links the event.
      bucket_id: (cal as { bucket_id: number | null }).bucket_id ?? (await bucketIdForName(supabase, title)),
      source: 'app',
      entered_by_person_id: actor.personId,
      idempotency_key: input.idempotencyKey ?? null
    });
    if (error) {
      if (error.code === '23505' && input.idempotencyKey) return { ok: true };
      return { ok: false, error: error.message };
    }
  } else {
    const { error } = await supabase.from('reimbursement_requests').insert({
      requester_person_id: input.paidBy,
      amount: Math.abs(input.amount),
      description: `${title}: ${memo}`,
      receipt_path: null,
      status: 'submitted',
      calendar_entry_id: input.calendarEntryId,
      entered_by_person_id: actor.personId
    });
    if (error) return { ok: false, error: error.message };
    revalidatePath('/admin/finance/reimbursements');
  }
  revalidateEventMoney(input.signupId);
  return { ok: true };
}

export interface EventMoneyPerson {
  entryId: number;
  personId: number | null;
  name: string;
  isScout: boolean;
  status: string;
  participation: string;
  tierLabel: string | null;
  tierAmount: number;
  amountOverride: number | null;
  /** Why a custom amount (optional); null on the tier. */
  amountOverrideReason: string | null;
  /** How the family said they will pay, in words ("Scout account (Anjali’s)"); null when they didn't say. A
   *  request only: recording the payment is still the treasurer's (or Stripe's) job. */
  planToPay: string | null;
  owed: number;
  paid: number;
  balance: number;
  settled: boolean;
  credited: number;
  /** Every change to what they owe, oldest first; merged with `transactions` into the panel's history. */
  amountChanges: {
    oldAmount: number;
    newAmount: number;
    oldMode: AmountMode;
    newMode: AmountMode;
    reason: string | null;
    by: string | null;
    changedAt: string;
  }[];
  transactions: {
    id: number;
    occurredOn: string;
    amount: number;
    kind: string;
    method: string | null;
    memo: string | null;
    voidedAt: string | null;
    /** Set when a family member's scout account paid (or was refunded) —
     *  the row's person is not this attendee. */
    accountOf: string | null;
    /** That family member's person id — the refund dialog defaults to it. */
    accountPersonId: number | null;
    /** Who recorded / voided it, as the history signs it (initials, else "First L."); null = unknown or imported. */
    enteredBy: string | null;
    voidedBy: string | null;
    voidReason: string | null;
    createdAt: string;
    /** The card payment this row was booked from (by the Stripe webhook); null for a payment recorded by hand. One
     *  card payment can cover several people — `covers` names them, `total` includes the card fee. */
    card: { paymentId: number; refundable: boolean; total: number; fee: number; covers: string[] } | null;
  }[];
}

export interface EventMoneyData {
  /** The event's bucket (Plans/Buckets-Lookup.md); null = none yet, the tab reads only the event's own rows. */
  bucketId: number | null;
  people: EventMoneyPerson[];
  expenses: {
    id: number;
    occurredOn: string;
    amount: number;
    kind: string;
    method: string | null;
    memo: string | null;
    personName: string | null;
    voidedAt: string | null;
  }[];
  reimbursements: {
    id: number;
    requesterName: string;
    amount: number;
    description: string;
    status: string;
    createdAt: string;
  }[];
  milestones: {
    id: number;
    kind: 'payment' | 'registration' | 'form' | 'other';
    label: string;
    dueOn: string;
    amount: number | null;
    appliesTo: 'scouts' | 'adults' | 'both';
  }[];
}

/** Everything the event's Money tab shows — the sheet's money block for one
 *  event. Pure math over it lives in lib/event-money.ts. */
type Tx = {
  id: number;
  occurred_on: string;
  amount: number;
  kind: string;
  method: string | null;
  memo: string | null;
  person_id: number | null;
  signup_entry_id: number | null;
  voided_at: string | null;
  account: string;
  entered_by_person_id: number | null;
  voided_by_person_id: number | null;
  void_reason: string | null;
  created_at: string;
  event_card_payment_id: number | null;
};
type AmountChangeRow = {
  signup_entry_id: number;
  old_amount: number;
  new_amount: number;
  old_mode: AmountMode;
  new_mode: AmountMode;
  reason: string | null;
  changed_by_person_id: number | null;
  changed_at: string;
};

export async function getEventMoneyAction(signupId: number): Promise<EventMoneyData | null> {
  const viewer = await requireAnyOf(['calendar.write', 'finance.manage']);
  const canRefundCard = viewer.capabilities.has('finance.manage');
  const supabase = createAdminClient();
  const { data: sig } = await supabase.from('event_signups').select('id, calendar_entry_id').eq('id', signupId).maybeSingle();
  if (!sig) return null;
  const calendarEntryId = (sig as { calendar_entry_id: number }).calendar_entry_id;
  // The entry's bucket (every row in it), or the entry's own rows when it has none (lib/buckets moneyScopeFor).
  const scope = await moneyScope(supabase, calendarEntryId);

  const [
    { data: entries },
    { data: balances },
    { data: prices },
    { data: people },
    tx,
    { data: reqs },
    { data: ms },
    { data: allEntries },
    { data: codes },
    { data: changeRows },
    { data: cardRows }
  ] = await Promise.all([
      supabase
        .from('signup_entries')
        .select('id, person_id, person_kind, status, participation, price_id, amount_override, amount_override_reason, pay_method, pay_from_person_id')
        // Cancelled entries too: one with money on it stays on the tab (filtered below) so it can be refunded.
        .eq('event_signup_id', signupId),
      supabase.from('signup_entry_balances').select('entry_id, owed, paid, balance, settled').eq('event_signup_id', signupId),
      supabase.from('event_prices').select('id, label, amount, per').eq('event_signup_id', signupId),
      supabase.from('people').select('id, display_name, first_name, last_name'),
      fetchAllRows<Tx>((from, to) =>
        supabase
          .from('financial_transactions')
          .select(
            'id, occurred_on, amount, kind, method, memo, person_id, signup_entry_id, voided_at, account, entered_by_person_id, voided_by_person_id, void_reason, created_at, event_card_payment_id'
          )
          .or(scope.filter)
          .order('occurred_on')
          .order('id')
          .range(from, to)
      ),
      supabase
        .from('reimbursement_requests')
        .select('id, requester_person_id, amount, description, status, created_at')
        .eq('calendar_entry_id', calendarEntryId)
        .order('created_at'),
      supabase.from('event_milestones').select('id, kind, label, due_on, amount, applies_to, sort').eq('event_signup_id', signupId),
      // Every entry of this sign-up, cancelled ones too: their fee rows are this sign-up's, never "other" money.
      supabase.from('signup_entries').select('id').eq('event_signup_id', signupId),
      // Sign-off initials, to sign the history (one row per person; a retired code still names its own entries).
      supabase.from('leaders').select('code, person_id').not('person_id', 'is', null),
      supabase
        .from('signup_entry_amount_changes')
        .select('signup_entry_id, old_amount, new_amount, old_mode, new_mode, reason, changed_by_person_id, changed_at, signup_entries!inner(event_signup_id)')
        .eq('signup_entries.event_signup_id', signupId)
        .order('changed_at')
        .order('id'),
      // Card payments made through this sign-up: the history's "Refund to card".
      supabase.from('event_card_payments').select('id, status, total_cents, fee_cents, lines').eq('event_signup_id', signupId).in('status', ['paid', 'refunded'])
    ]);

  const personRows = (people ?? []) as { id: number; display_name: string; first_name: string | null; last_name: string | null }[];
  const nameOf = new Map(personRows.map((p) => [p.id, p.display_name]));
  const personById = new Map(personRows.map((p) => [p.id, p]));
  const codeOf = new Map(((codes ?? []) as { code: string; person_id: number }[]).map((l) => [l.person_id, l.code]));
  const signer = (id: number | null): string | null => {
    if (id == null) return null;
    const p = personById.get(id);
    if (!p) return codeOf.get(id) ?? null;
    return signOffName(codeOf.get(id), { first: p.first_name, last: p.last_name, display: p.display_name });
  };
  const changesByEntry = new Map<number, AmountChangeRow[]>();
  for (const c of (changeRows ?? []) as unknown as AmountChangeRow[]) {
    changesByEntry.set(c.signup_entry_id, [...(changesByEntry.get(c.signup_entry_id) ?? []), c]);
  }
  const priceById = new Map(((prices ?? []) as { id: number; label: string; amount: number; per: string }[]).map((p) => [p.id, p]));
  const balById = new Map(
    ((balances ?? []) as { entry_id: number; owed: number; paid: number; balance: number; settled: boolean }[]).map((b) => [b.entry_id, b])
  );
  const txRows = tx;
  const txByEntry = new Map<number, Tx[]>();
  for (const t of txRows) if (t.signup_entry_id != null) txByEntry.set(t.signup_entry_id, [...(txByEntry.get(t.signup_entry_id) ?? []), t]);

  const cardById = new Map(
    ((cardRows ?? []) as { id: number; status: string; total_cents: number; fee_cents: number; lines: { person_id: number | null }[] }[]).map((c) => [
      Number(c.id),
      {
        paymentId: Number(c.id),
        refundable: c.status === 'paid' && canRefundCard,
        total: Number(c.total_cents) / 100,
        fee: Number(c.fee_cents) / 100,
        covers: (c.lines ?? []).map((l) => (l.person_id != null ? (nameOf.get(Number(l.person_id)) ?? 'Unknown') : 'Unknown'))
      }
    ])
  );

  // A cancelled entry shows only while it has money on it, and then owes nothing: what it paid reads as overpaid,
  // to refund or credit (Patrick, 2026-11-14: Anjali cancelled after paying by card and vanished from the tab).
  const shown = ((entries ?? []) as Record<string, unknown>[]).filter(
    (e) => e.status !== 'cancelled' || (txByEntry.get(Number(e.id)) ?? []).some((t) => !t.voided_at)
  );
  const peopleRows: EventMoneyPerson[] = shown.map((e) => {
    const id = Number(e.id);
    const cancelled = e.status === 'cancelled';
    const raw = balById.get(id);
    const b = raw && cancelled ? { ...raw, owed: 0, balance: Number(raw.balance) - Number(raw.owed), settled: false } : raw;
    const tier = e.price_id ? priceById.get(Number(e.price_id)) : undefined;
    const mine = txByEntry.get(id) ?? [];
    const credited = mine
      .filter((t) => !t.voided_at && t.kind === 'adjustment' && t.amount > 0)
      .reduce((n, t) => n + Number(t.amount), 0);
    return {
      entryId: id,
      personId: e.person_id != null ? Number(e.person_id) : null,
      name: (e.person_id != null ? nameOf.get(Number(e.person_id)) : null) ?? 'Unknown',
      isScout: e.person_kind === 'scout',
      status: String(e.status),
      participation: String(e.participation),
      tierLabel: tier?.label ?? null,
      tierAmount: tier ? Number(tier.amount) : 0,
      // A cancelled person owes nothing, so a stored override is moot (and would count them as "Not paying").
      amountOverride: !cancelled && e.amount_override != null ? Number(e.amount_override) : null,
      amountOverrideReason: cancelled ? null : ((e.amount_override_reason as string | null) ?? null),
      planToPay: isPayChoice(e.pay_method)
        ? e.pay_method === 'scout_account' && e.pay_from_person_id != null && nameOf.has(Number(e.pay_from_person_id))
          ? `Scout account (${nameOf.get(Number(e.pay_from_person_id))!.split(' ')[0]}’s)`
          : PAY_CHOICE_LABEL[e.pay_method]
        : null,
      amountChanges: (changesByEntry.get(id) ?? []).map((c) => ({
        oldAmount: Number(c.old_amount),
        newAmount: Number(c.new_amount),
        oldMode: c.old_mode,
        newMode: c.new_mode,
        reason: c.reason,
        by: signer(c.changed_by_person_id),
        changedAt: c.changed_at
      })),
      owed: Number(b?.owed ?? 0),
      paid: Number(b?.paid ?? 0),
      balance: Number(b?.balance ?? 0),
      settled: b?.settled === true,
      credited: Math.round(credited * 100) / 100,
      transactions: mine.map((t) => ({
        id: t.id,
        occurredOn: t.occurred_on,
        // The event's sign: a −30 scout-account fee row shows as a $30 payment here.
        amount: feeAmount({ amount: Number(t.amount), kind: t.kind, account: t.account }),
        kind: t.kind,
        method: t.account === 'scholarship' ? 'scholarship' : t.method,
        memo: t.memo,
        voidedAt: t.voided_at,
        accountOf:
          t.account === 'scout_account' && t.person_id != null && t.person_id !== Number(e.person_id)
            ? (nameOf.get(t.person_id) ?? null)
            : null,
        accountPersonId:
          t.account === 'scout_account' && t.person_id != null && t.person_id !== Number(e.person_id) ? t.person_id : null,
        enteredBy: signer(t.entered_by_person_id),
        voidedBy: t.voided_at ? signer(t.voided_by_person_id) : null,
        voidReason: t.void_reason,
        createdAt: t.created_at,
        card: t.event_card_payment_id != null ? (cardById.get(Number(t.event_card_payment_id)) ?? null) : null
      }))
    };
  });
  peopleRows.sort((a, b) => a.name.localeCompare(b.name));
  const ownEntryIds = new Set(((allEntries ?? []) as { id: number }[]).map((e) => Number(e.id)));

  return {
    bucketId: scope.bucketId,
    people: peopleRows,
    // Everything in the bucket that isn't one of this sign-up's own fee rows — expenses, other income,
    // and a fee from another sign-up that shares the bucket (counted once, by its sign).
    expenses: txRows
      .filter((t) => t.signup_entry_id == null || !ownEntryIds.has(t.signup_entry_id))
      .map((t) => ({
        id: t.id,
        occurredOn: t.occurred_on,
        amount: Number(t.amount),
        kind: t.kind,
        method: t.method,
        memo: t.memo,
        personName: t.person_id != null ? (nameOf.get(t.person_id) ?? null) : null,
        voidedAt: t.voided_at
      })),
    reimbursements: ((reqs ?? []) as { id: number; requester_person_id: number; amount: number; description: string; status: string; created_at: string }[]).map(
      (r) => ({
        id: r.id,
        requesterName: nameOf.get(r.requester_person_id) ?? `#${r.requester_person_id}`,
        amount: Number(r.amount),
        description: r.description,
        status: r.status,
        createdAt: r.created_at
      })
    ),
    milestones: ((ms ?? []) as { id: number; kind: string; label: string; due_on: string; amount: number | null; applies_to: string; sort: number }[])
      .map((m) => ({
        id: m.id,
        kind: m.kind as 'payment' | 'registration' | 'form' | 'other',
        label: m.label,
        dueOn: m.due_on,
        amount: m.amount != null ? Number(m.amount) : null,
        appliesTo: m.applies_to as 'scouts' | 'adults' | 'both'
      }))
      .sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : a.id - b.id))
  };
}

export interface ReconciliationSummaryRow {
  account: 'checking' | 'savings';
  computedBalance: number;
  lastReconciledAt: string | null;
  lastStatementBalance: number | null;
  drift: number | null; // ledger through the statement date - lastStatementBalance, null if never reconciled
}

/** Per-account computed balance vs. the most recent reconciliation snapshot.
 *  The proportionate substitute for double-entry (Plans/Troop-Finances.md):
 *  this is what surfaces drift for a treasurer to investigate, not a
 *  constraint that blocks anything. */
export async function getReconciliationSummaryAction(): Promise<ReconciliationSummaryRow[]> {
  await requireAnyOf(['finance.manage', 'finance.view']);
  const supabase = createAdminClient();

  const accounts = ['checking', 'savings'] as const;
  // Both accounts' latest reconciliation and the all-time balances, in parallel — then one
  // as-of-date aggregate per reconciled account (Postgres does the summing; no row reads).
  const [groups, lasts] = await Promise.all([
    loadBalanceGroups(supabase),
    Promise.all(
      accounts.map(async (account) => {
        const { data } = await supabase
          .from('account_reconciliations')
          .select('as_of, statement_balance')
          .eq('account', account)
          .order('as_of', { ascending: false })
          .limit(1)
          .maybeSingle();
        return data;
      })
    )
  ]);
  const throughStatement = await Promise.all(
    lasts.map((last) => (last ? loadBalanceGroups(supabase, last.as_of) : Promise.resolve(null)))
  );

  return accounts.map((account, i) => {
    const last = lasts[i];
    const lastStatementBalance = last ? Number(last.statement_balance) : null;
    const through = throughStatement[i];
    return {
      account,
      computedBalance: accountBalance(groups, account),
      lastReconciledAt: last?.as_of ?? null,
      lastStatementBalance,
      // As of the statement's own date — rows entered since aren't drift.
      drift:
        last && lastStatementBalance != null && through
          ? (Math.round(accountBalance(through, account) * 100) - Math.round(lastStatementBalance * 100)) / 100
          : null
    };
  });
}

export interface AddReconciliationInput {
  account: 'checking' | 'savings';
  asOf: string; // YYYY-MM-DD
  statementBalance: number;
  note: string | null;
}

export async function addReconciliationAction(input: AddReconciliationInput): Promise<Result> {
  const actor = await requireCapability('finance.manage');
  const supabase = createAdminClient();

  const rows = await fetchAllRows<FinancialTransactionRow>((from, to) =>
    supabase
      .from('financial_transactions')
      .select('account, amount, person_id, voided_at')
      .eq('account', input.account)
      .range(from, to)
  );
  const computedBalance = computeBalance(rows, { account: input.account });

  const { error } = await supabase.from('account_reconciliations').upsert(
    {
      account: input.account,
      as_of: input.asOf,
      statement_balance: input.statementBalance,
      computed_balance: computedBalance,
      note: input.note,
      reconciled_by_person_id: actor.personId
    },
    { onConflict: 'account,as_of' }
  );
  if (error) return { ok: false, error: error.message };

  revalidateFinance();
  return { ok: true };
}

/** Full ledger, unpaginated, for the treasurer's CSV backup export
 *  (finance/export/route.ts). Includes voided rows, clearly marked — this
 *  is the disaster-recovery copy, it needs to be complete, not curated. */
export async function exportLedgerAction(): Promise<LedgerCsvRow[]> {
  await requireCapability('finance.manage');
  const supabase = createAdminClient();

  const rows = await fetchAllRows<{
    occurred_on: string;
    account: Account;
    amount: number;
    kind: TransactionKind;
    method: TransactionMethod | null;
    person_id: number | null;
    memo: string | null;
    bucket: unknown;
    voided_at: string | null;
    entered_by_person_id: number | null;
    created_at: string | null;
  }>((from, to) =>
    supabase
      .from('financial_transactions')
      .select(
        'occurred_on, account, amount, kind, method, person_id, memo, bucket:buckets(name), voided_at, entered_by_person_id, created_at'
      )
      .order('occurred_on', { ascending: true })
      .range(from, to)
  );

  const personIds = [
    ...new Set(rows.flatMap((r) => [r.person_id, r.entered_by_person_id]).filter((id): id is number => id != null))
  ];
  const nameMap = await loadNames(supabase, personIds);

  return rows.map(({ bucket, ...r }) => ({
    ...r,
    bucketName: bucketNameOf(bucket),
    personName: r.person_id != null ? (nameMap.get(r.person_id) ?? `#${r.person_id}`) : null,
    enteredByName:
      r.entered_by_person_id != null ? (nameMap.get(r.entered_by_person_id) ?? `#${r.entered_by_person_id}`) : null,
    enteredAt: r.created_at
  }));
}

/** CSV text, ready for the export route to stream as a download. Kept as a
 *  thin wrapper over ledgerToCsv (pure, tested separately) so the route
 *  handler doesn't need its own formatting logic. */
export async function exportLedgerCsvTextAction(): Promise<string> {
  const rows = await exportLedgerAction();
  return ledgerToCsv(rows);
}

// ═══════════════════════════════════════════════════════════════════════
// Reimbursements (Phase 4) — treasurer side. Family submission/withdrawal
// lives in app/(public)/member/reimbursements/actions.ts; these are the
// approve/deny/pay transitions, all finance.manage-only.
// ═══════════════════════════════════════════════════════════════════════

export interface ReimbursementQueueRow {
  id: number;
  requester_person_id: number;
  requesterName: string;
  amount: number;
  description: string;
  status: string;
  /** Null on a request entered from an event's Money tab (no receipt uploaded). */
  receipt_path: string | null;
  receiptUrl: string | null;
  denial_reason: string | null;
  created_at: string;
  decided_at: string | null;
  paid_at: string | null;
  /** How a paid request was paid: its linked ledger row's date and method. */
  payment: { occurredOn: string; method: string | null } | null;
  /** Approved only: live, unlinked ledger payouts of exactly this amount — the money may already have gone out
   *  (Patrick, 2026-10-18: Jason Porter's $140.43 was Venmo'd and booked by hand, so Mark paid would book it twice). */
  paymentCandidates: ReimbursementPaymentCandidate[];
}

export interface ReimbursementPaymentCandidate {
  id: number;
  occurredOn: string;
  method: string | null;
  memo: string | null;
}

/** Every reimbursement request, newest first — the treasurer's queue is
 *  small enough (this is a 30-family troop) that no pagination is needed
 *  yet; add it if that stops being true. */
export async function listReimbursementsAction(): Promise<ReimbursementQueueRow[]> {
  await requireCapability('finance.manage');
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('reimbursement_requests')
    .select('id, requester_person_id, amount, description, status, receipt_path, denial_reason, created_at, decided_at, paid_at')
    .order('created_at', { ascending: false });
  if (error) throw new Error(`listReimbursementsAction failed: ${error.message}`);

  const rows = (data ?? []) as Omit<ReimbursementQueueRow, 'requesterName' | 'receiptUrl' | 'payment' | 'paymentCandidates'>[];
  const personIds = [...new Set(rows.map((r) => r.requester_person_id))];
  const nameMap = await loadNames(supabase, personIds);

  const paidIds = rows.filter((r) => r.status === 'paid').map((r) => r.id);
  const approvedOutflows = [...new Set(rows.filter((r) => r.status === 'approved').map((r) => -Math.abs(Number(r.amount))))];
  const [linked, loose] = await Promise.all([
    paidIds.length
      ? supabase.from('financial_transactions').select('reimbursement_id, occurred_on, method').in('reimbursement_id', paidIds).is('voided_at', null)
      : Promise.resolve({ data: [], error: null }),
    approvedOutflows.length
      ? supabase
          .from('financial_transactions')
          .select('id, occurred_on, method, memo, amount')
          .in('amount', approvedOutflows)
          .in('kind', PAYOUT_KINDS)
          .is('reimbursement_id', null)
          .is('voided_at', null)
          .is('wreath_order_id', null)
          .is('signup_entry_id', null)
          .is('transfer_group', null)
          .order('occurred_on', { ascending: false })
          .limit(200)
      : Promise.resolve({ data: [], error: null })
  ]);
  if (linked.error) throw new Error(`listReimbursementsAction failed: ${linked.error.message}`);
  if (loose.error) throw new Error(`listReimbursementsAction failed: ${loose.error.message}`);
  const paymentOf = new Map(
    ((linked.data ?? []) as { reimbursement_id: number; occurred_on: string; method: string | null }[]).map((t) => [t.reimbursement_id, { occurredOn: t.occurred_on, method: t.method }])
  );
  const looseRows = (loose.data ?? []) as { id: number; occurred_on: string; method: string | null; memo: string | null; amount: number }[];

  return Promise.all(
    rows.map(async (r) => ({
      ...r,
      requesterName: nameMap.get(r.requester_person_id) ?? `#${r.requester_person_id}`,
      receiptUrl: r.receipt_path ? await signedReceiptMediaUrl(supabase, r.receipt_path) : null,
      payment: paymentOf.get(r.id) ?? null,
      paymentCandidates:
        r.status === 'approved'
          ? looseRows
              .filter((t) => toCentsInt(Number(t.amount)) === -toCentsInt(Number(r.amount)))
              .map((t) => ({ id: t.id, occurredOn: t.occurred_on, method: t.method, memo: t.memo }))
          : []
    }))
  );
}

export async function approveReimbursementAction(id: number): Promise<Result> {
  const actor = await requireCapability('finance.manage');
  const supabase = createAdminClient();
  const { error } = await supabase
    .from('reimbursement_requests')
    .update({ status: 'approved', decided_by_person_id: actor.personId, decided_at: new Date().toISOString() })
    .eq('id', id)
    .eq('status', 'submitted');
  if (error) return { ok: false, error: error.message };
  revalidatePath('/admin/finance/reimbursements');
  return { ok: true };
}

export async function denyReimbursementAction(id: number, reason: string): Promise<Result> {
  if (!reason.trim()) return { ok: false, error: 'A denial needs a reason — the family will see it.' };
  const actor = await requireCapability('finance.manage');
  const supabase = createAdminClient();
  const { error } = await supabase
    .from('reimbursement_requests')
    .update({
      status: 'denied',
      denial_reason: reason.trim(),
      decided_by_person_id: actor.personId,
      decided_at: new Date().toISOString()
    })
    .eq('id', id)
    .eq('status', 'submitted');
  if (error) return { ok: false, error: error.message };
  revalidatePath('/admin/finance/reimbursements');
  return { ok: true };
}

const toCentsInt = (dollars: number) => Math.round(dollars * 100);
/** A row that can be a reimbursement's payout: an expense or reimbursement, not tied to a wreath order, a sign-up
 *  fee or a transfer (qa-lead 2026-10-18 — same amount alone could pick up someone else's money). */
const PAYOUT_KINDS = ['expense', 'reimbursement'];

/**
 * approved -> paid against a payout already in the ledger (Patrick, 2026-10-18): the money went out by hand — Venmo'd
 * and booked on the Financial Ledger — so Mark paid would book it a second time. Links that row to the request
 * instead. The row must be live, unlinked, and exactly the request's amount going out; the unique index on
 * reimbursement_id and the conditional updates keep a race from linking one row to two requests.
 */
export async function linkReimbursementPaymentAction(id: number, transactionId: number): Promise<Result> {
  await requireCapability('finance.manage');
  const supabase = createAdminClient();
  const [{ data: req }, { data: txn }] = await Promise.all([
    supabase.from('reimbursement_requests').select('id, amount, status').eq('id', id).maybeSingle(),
    supabase
      .from('financial_transactions')
      .select('id, amount, kind, occurred_on, voided_at, reimbursement_id, wreath_order_id, signup_entry_id, transfer_group')
      .eq('id', transactionId)
      .maybeSingle()
  ]);
  if (!req) return { ok: false, error: 'Request not found.' };
  if (req.status !== 'approved') return { ok: false, error: 'Only an approved request can be marked paid.' };
  if (!txn || txn.voided_at) return { ok: false, error: 'That ledger row is gone or voided.' };
  if (txn.reimbursement_id != null) return { ok: false, error: 'That ledger row already pays another reimbursement.' };
  if (!PAYOUT_KINDS.includes(txn.kind) || txn.wreath_order_id != null || txn.signup_entry_id != null || txn.transfer_group != null) {
    return { ok: false, error: 'That ledger row is a wreath, sign-up or transfer row, not a payout.' };
  }
  if (toCentsInt(Number(txn.amount)) !== -toCentsInt(Number(req.amount))) {
    return { ok: false, error: `That ledger row isn’t a $${Number(req.amount).toFixed(2)} payout.` };
  }

  const { data: claimed, error: linkError } = await supabase
    .from('financial_transactions')
    .update({ reimbursement_id: id })
    .eq('id', transactionId)
    .is('reimbursement_id', null)
    .is('voided_at', null)
    .select('id')
    .maybeSingle();
  if (linkError || !claimed) return { ok: false, error: linkError?.code === '23505' ? 'This request is already linked to a ledger row.' : 'That ledger row changed. Reload and try again.' };

  const { data: paid } = await supabase
    .from('reimbursement_requests')
    .update({ status: 'paid', paid_at: new Date().toISOString() })
    .eq('id', id)
    .eq('status', 'approved')
    .select('id')
    .maybeSingle();
  if (!paid) {
    const { error: revertError } = await supabase.from('financial_transactions').update({ reimbursement_id: null }).eq('id', transactionId).eq('reimbursement_id', id);
    if (revertError) console.error('[finance] linkReimbursementPayment: request update missed and the link revert failed', id, transactionId, revertError.message);
    return { ok: false, error: 'The request changed while you were linking it. Reload and try again.' };
  }

  revalidatePath('/admin/finance/reimbursements');
  revalidateFinance();
  return { ok: true };
}

/** approved -> paid: atomically creates the linked checking transaction —
 *  the only place reimbursement money actually moves (Plans/Troop-Finances.md
 *  Phase 4), same one-writer principle as recordEventFeePaymentAction. */
export async function markReimbursementPaidAction(id: number, method: TransactionMethod): Promise<Result> {
  const actor = await requireCapability('finance.manage');
  const supabase = createAdminClient();

  const { data: req, error: findError } = await supabase
    .from('reimbursement_requests')
    .select('id, requester_person_id, amount, status')
    .eq('id', id)
    .maybeSingle();
  if (findError) return { ok: false, error: findError.message };
  if (!req) return { ok: false, error: 'Request not found.' };
  if (req.status !== 'approved') return { ok: false, error: 'Only an approved request can be marked paid.' };

  const { data: txn, error: txnError } = await supabase
    .from('financial_transactions')
    .insert({
      occurred_on: centralToday(),
      account: 'checking',
      amount: -Math.abs(Number(req.amount)),
      kind: 'reimbursement',
      method,
      person_id: req.requester_person_id,
      reimbursement_id: req.id,
      source: 'app',
      entered_by_person_id: actor.personId
    })
    .select('id')
    .single();
  if (txnError || !txn) return { ok: false, error: txnError?.message ?? 'Could not record the payout transaction.' };

  const { error: updateError } = await supabase
    .from('reimbursement_requests')
    .update({ status: 'paid', paid_at: new Date().toISOString() })
    .eq('id', id);
  if (updateError) {
    return {
      ok: false,
      error: `Payout transaction recorded, but the request status failed to update (${updateError.message}).`
    };
  }

  revalidatePath('/admin/finance/reimbursements');
  revalidateFinance();
  return { ok: true };
}

// ═══════════════════════════════════════════════════════════════════════
// Per-event/activity report (Phase 6) — read-only, finance.manage OR
// finance.view, same gate as the ledger itself.
// ═══════════════════════════════════════════════════════════════════════

/** The governed Kind vocabulary (transaction_kinds, 2026-08-20) — powers
 *  every Kind picker (Record, Edit, bulk reassign). Unlike Activity, this
 *  IS an enforced FK (financial_transactions_kind_fkey), so a value not in
 *  this list is rejected by the database, not just unsuggested. */
export async function listTransactionKindsAction(): Promise<TransactionKindRow[]> {
  await requireAnyOf(['finance.manage', 'finance.view']);
  const supabase = createAdminClient();
  const { data, error } = await supabase.from('transaction_kinds').select('code, label, sort_order').order('sort_order');
  if (error) throw new Error(`transaction_kinds lookup failed: ${error.message}`);
  return (data ?? []) as TransactionKindRow[];
}

export interface KindActionResult extends Result {
  code?: string;
}

/** Add a new Kind — "governed, extensible without a deploy" (Patrick,
 *  2026-08-20). Same everyday need as calendar_categories: a treasurer
 *  reassigning the retired 'income'/'expense' rows may find no existing
 *  category fits and needs a new one on the spot, not a deploy. */
export async function createTransactionKindAction(formData: FormData): Promise<KindActionResult> {
  try {
    await requireCapability('finance.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const code = String(formData.get('code') ?? '').trim();
  const label = String(formData.get('label') ?? '').trim() || code;
  if (!code) return { ok: false, error: 'Give the new Kind a name.' };
  // Matches the seeded values' shape (lowercase, underscore) so a
  // hand-typed code reads consistently with the original 9 — not enforced
  // by the DB, just a light nudge before it round-trips through a <select>.
  const normalized = code.toLowerCase().replace(/\s+/g, '_');

  const supabase = createAdminClient();
  const { count } = await supabase.from('transaction_kinds').select('code', { count: 'exact', head: true });
  const { error } = await supabase
    .from('transaction_kinds')
    .insert({ code: normalized, label, sort_order: ((count ?? 0) + 1) * 10 });
  if (error) {
    return {
      ok: false,
      error: error.code === '23505' ? `"${normalized}" already exists.` : error.message
    };
  }

  revalidateFinance();
  return { ok: true, code: normalized };
}

/** Rename a Kind's code — cascades to every transaction that uses it via
 *  ON UPDATE CASCADE, the same free rename calendar_categories gets. */
export async function renameTransactionKindAction(formData: FormData): Promise<Result> {
  try {
    await requireCapability('finance.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const originalCode = String(formData.get('original_code') ?? '').trim();
  const code = String(formData.get('code') ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
  const label = String(formData.get('label') ?? '').trim();
  if (!originalCode || !code || !label) return { ok: false, error: 'Malformed request.' };

  const supabase = createAdminClient();
  const { error } = await supabase
    .from('transaction_kinds')
    .update({ code, label })
    .eq('code', originalCode);
  if (error) {
    return {
      ok: false,
      error: error.code === '23505' ? `"${code}" already exists.` : error.message
    };
  }

  revalidateFinance();
  return { ok: true };
}

/** Delete a Kind — refused by the database (ON DELETE RESTRICT) if any
 *  transaction still uses it, same protection calendar_categories has for
 *  a category still in use on a calendar entry. */
export async function deleteTransactionKindAction(formData: FormData): Promise<Result> {
  try {
    await requireCapability('finance.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const code = String(formData.get('code') ?? '').trim();
  if (!code) return { ok: false, error: 'Malformed request.' };

  const supabase = createAdminClient();
  const { error } = await supabase.from('transaction_kinds').delete().eq('code', code);
  if (error) {
    return {
      ok: false,
      error:
        error.code === '23503'
          ? 'Still in use on at least one transaction — reassign those first (the bulk Kind tool on the ledger).'
          : error.message
    };
  }

  revalidateFinance();
  return { ok: true };
}

export interface ActivityDrilldownRow {
  id: number;
  occurred_on: string;
  account: Account;
  amount: number;
  kind: string;
  memo: string | null;
  personName: string | null;
  voided_at: string | null;
  /** Link to the specific calendar event this row came from, when it
   *  carries a real signup_entry_id — precise per-event drill-down (via
   *  signup_entries -> event_signups -> calendar_entries), not just the
   *  bucket. Null for every row without one (checking-account expenses,
   *  fundraiser income, etc.). */
  eventHref: string | null;
}

/** Every transaction in the bucket of that name — the Bucket
 *  Report's drill-down (Patrick, 2026-08-19: "I need to drill in to see the
 *  details of any activities in the report"). Read-only, same
 *  finance.manage-OR-finance.view gate as the report itself. */
export async function getActivityTransactionsAction(activityLabel: string): Promise<ActivityDrilldownRow[]> {
  await requireAnyOf(['finance.manage', 'finance.view']);
  const supabase = createAdminClient();

  // The report groups by bucket name (unique, see buckets_name_key), so the name finds its one bucket.
  const { data: bucket } = await supabase.from('buckets').select('id').eq('name', activityLabel).maybeSingle();
  if (!bucket) return [];
  const { data, error } = await supabase
    .from('financial_transactions')
    .select('id, occurred_on, account, amount, kind, memo, person_id, voided_at, signup_entry_id')
    .eq('bucket_id', bucket.id)
    .order('occurred_on', { ascending: true });
  if (error) throw new Error(`getActivityTransactionsAction failed: ${error.message}`);

  type Row = {
    id: number;
    occurred_on: string;
    account: Account;
    amount: number;
    kind: string;
    memo: string | null;
    person_id: number | null;
    voided_at: string | null;
    signup_entry_id: number | null;
  };
  const rows = (data ?? []) as Row[];

  const personIds = [...new Set(rows.map((r) => r.person_id).filter((id): id is number => id != null))];
  const nameMap = await loadNames(supabase, personIds);

  const signupEntryIds = [...new Set(rows.map((r) => r.signup_entry_id).filter((id): id is number => id != null))];
  const eventHrefBySignupEntry = new Map<number, string>();
  if (signupEntryIds.length > 0) {
    const { data: entries } = await supabase
      .from('signup_entries')
      .select('id, event_signup_id')
      .in('id', signupEntryIds);
    const signupIds = [
      ...new Set((entries ?? []).map((e) => (e as { event_signup_id: number }).event_signup_id))
    ];
    if (signupIds.length > 0) {
      const { data: signups } = await supabase
        .from('event_signups')
        .select('id, calendar_entry_id')
        .in('id', signupIds);
      const calendarBySignup = new Map(
        (signups ?? []).map((s) => [
          (s as { id: number }).id,
          (s as { calendar_entry_id: number }).calendar_entry_id
        ])
      );
      for (const e of entries ?? []) {
        const entry = e as { id: number; event_signup_id: number };
        const calendarEntryId = calendarBySignup.get(entry.event_signup_id);
        if (calendarEntryId != null) {
          eventHrefBySignupEntry.set(entry.id, `/admin/calendar/${calendarEntryId}`);
        }
      }
    }
  }

  return rows.map((r) => ({
    id: r.id,
    occurred_on: r.occurred_on,
    account: r.account,
    amount: r.amount,
    kind: r.kind,
    memo: r.memo,
    personName: r.person_id != null ? (nameMap.get(r.person_id) ?? `#${r.person_id}`) : null,
    voided_at: r.voided_at,
    eventHref: r.signup_entry_id != null ? (eventHrefBySignupEntry.get(r.signup_entry_id) ?? null) : null
  }));
}

/** Every bucketed transaction, unpaginated (fetchAllRows — the 1000-row cap) — the report groups these
 *  client-side via summarizeByActivity(), a pure function so the grouping is unit-tested without a DB. */
export async function getActivityReportAction(): Promise<ActivityTransactionRow[]> {
  await requireAnyOf(['finance.manage', 'finance.view']);
  const supabase = createAdminClient();
  const rows = await fetchAllRows<{ account: Account; amount: number; voided_at: string | null; occurred_on: string; bucket: unknown }>((from, to) =>
    supabase
      .from('financial_transactions')
      .select('account, amount, voided_at, occurred_on, bucket:buckets(name)')
      .not('bucket_id', 'is', null)
      .order('id', { ascending: true })
      .range(from, to)
  );
  return rows.map(({ bucket, ...r }) => ({ ...r, bucketName: bucketNameOf(bucket) }));
}

/** The scout-account balance behind a signup entry — shown in the Record
 *  payment dialog when the method is "Scout account balance" (Patrick,
 *  2026-08-22: "we need to see how much that Scout has available"). Derived
 *  from the FULL scout_account history for that person (never a stored
 *  figure); null balance = a guest (no scout account). `family` is every
 *  other account in the attendee's family, any of which may pay the fee
 *  (Patrick, 2026-10-05). */
export async function getScoutAccountBalanceForEntryAction(
  signupEntryId: number
): Promise<{ personId: number | null; balance: number | null; scholarshipBalance: number; family: FamilyScoutAccount[] }> {
  await requireAnyOf(['calendar.write', 'finance.manage']);
  const supabase = createAdminClient();
  const { data: entry } = await supabase.from('signup_entries').select('person_id').eq('id', signupEntryId).maybeSingle();
  const personId = (entry as { person_id: number | null } | null)?.person_id ?? null;
  const scholarshipRows = await fetchAllRows<FinancialTransactionRow>((from, to) =>
    supabase.from('financial_transactions').select('account, amount, person_id, voided_at').eq('account', 'scholarship').range(from, to)
  );
  const scholarshipBalance = computeBalance(scholarshipRows, { account: 'scholarship' });
  if (personId == null) return { personId: null, balance: null, scholarshipBalance, family: [] };
  const accounts = await loadFamilyScoutAccounts(supabase, personId);
  return { personId, balance: accounts.ownBalance, scholarshipBalance, family: accounts.family };
}
