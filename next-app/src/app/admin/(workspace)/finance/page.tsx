/**
 * /admin/finance — Troop Finances workspace (Plans/Troop-Finances.md Phase 2).
 *
 * Gated on finance.manage OR finance.view (requireAnyOf). Write affordances
 * (record transaction, transfer, void, reconciliation, CSV export) render
 * only for finance.manage — finance.view is read-only by design, enforced
 * again server-side in actions.ts (the UI hiding a button is not the
 * security boundary, requireCapability() in each action is).
 */
import { financeModalFromParam } from './finance-do';
import { listBucketsAction } from './bucket-actions';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireAnyOf } from '@/lib/require-capability';
import { createAdminClient } from '@/lib/supabase/server';
import { ACCOUNTS, FINANCE_PAGE_SIZE, type Account } from '@/lib/finance';
import {
  listFinancialTransactionsAction,
  getAccountBalancesAction,
  getScoutAccountBalancesAction,
  getReconciliationSummaryAction,
  listTransactionKindsAction,
  type LedgerSortKey
} from './actions';
import { bankMonths } from '@/lib/bank-recon-data';
import { money, monthName } from '@/lib/bank-recon-month';
import { FinanceWorkspace } from './finance-workspace';
import { PageTitle } from '../_components/page-title';
import { DateParamField } from '../_components/date-param-field';
import styles from './finance.module.css';
import { Button, buttonClass } from '../../_components/button';

export const metadata = {
  title: 'Financial Ledger — Troop 79'
};

interface SearchParams {
  account?: string;
  kind?: string;
  person?: string;
  activity?: string;
  dateFrom?: string;
  dateTo?: string;
  amountMin?: string;
  amountMax?: string;
  sort?: string;
  dir?: string;
  page?: string;
  /** Opens an Actions dialog on arrival (finance-do.ts). Never carried into the pager or sort links. */
  do?: string;
}

const SORT_KEYS: LedgerSortKey[] = ['date', 'account', 'kind', 'amount'];

function isKnownAccount(value: string): value is Account {
  return (ACCOUNTS as readonly string[]).includes(value);
}

function isSortKey(value: string): value is LedgerSortKey {
  return (SORT_KEYS as readonly string[]).includes(value);
}

function urlWith(base: SearchParams, overrides: Partial<SearchParams>): string {
  const merged: SearchParams = { ...base, ...overrides };
  delete merged.do;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(merged)) {
    if (v) params.set(k, String(v));
  }
  const qs = params.toString();
  return `/admin/finance${qs ? `?${qs}` : ''}`;
}

export default async function FinancePage({
  searchParams
}: {
  searchParams: Promise<SearchParams>;
}) {
  const actor = await requireAnyOf(['finance.manage', 'finance.view']);
  const canManage = actor.capabilities.has('finance.manage');
  const raw = await searchParams;
  const account = raw.account && isKnownAccount(raw.account) ? raw.account : undefined;
  const kind = raw.kind?.trim() || undefined;
  const personId = raw.person ? Number(raw.person) : undefined;
  const activity = raw.activity?.trim() || undefined;
  // YYYY-MM-DD only — an occurred_on comparison, so anything else is
  // silently dropped rather than sent to Postgres and rejected mid-query.
  const dateFrom = raw.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(raw.dateFrom) ? raw.dateFrom : undefined;
  const dateTo = raw.dateTo && /^\d{4}-\d{2}-\d{2}$/.test(raw.dateTo) ? raw.dateTo : undefined;
  const amountMin = raw.amountMin && Number.isFinite(Number(raw.amountMin)) ? Number(raw.amountMin) : undefined;
  const amountMax = raw.amountMax && Number.isFinite(Number(raw.amountMax)) ? Number(raw.amountMax) : undefined;
  const sort = raw.sort && isSortKey(raw.sort) ? raw.sort : 'date';
  const dir: 'asc' | 'desc' = raw.dir === 'asc' ? 'asc' : 'desc';
  const page = Math.max(1, parseInt(raw.page ?? '1', 10) || 1);

  // The Monthly reconciliation dialog became its own screen (2026-12-31); old links and bookmarks land there.
  if (raw.do === 'reconcile') redirect('/admin/finance/reconcile');

  const supabase = createAdminClient();
  const [{ rows, total }, accountBalances, scoutBalances, reconciliation, peopleRes, buckets, kinds, months] =
    await Promise.all([
      listFinancialTransactionsAction({
        account,
        kind,
        personId,
        activityLabel: activity,
        dateFrom,
        dateTo,
        amountMin,
        amountMax,
        sort,
        dir,
        page
      }),
      getAccountBalancesAction(),
      getScoutAccountBalancesAction(),
      getReconciliationSummaryAction(),
      supabase.from('people_active').select('id, display_name').order('display_name'),
      listBucketsAction(),
      listTransactionKindsAction(),
      bankMonths(supabase)
    ]);
  const bank = months[0];

  const totalPages = Math.max(1, Math.ceil(total / FINANCE_PAGE_SIZE));
  const pageStart = total === 0 ? 0 : (page - 1) * FINANCE_PAGE_SIZE + 1;
  const pageEnd = Math.min(page * FINANCE_PAGE_SIZE, total);
  const scoutAccountTotal = scoutBalances.reduce((sum, s) => sum + s.balance, 0);
  const people = (peopleRes.data ?? []) as { id: number; display_name: string }[];

  // Scholarship Fund is earmarked money (financial assistance for
  // families), not troop-discretionary cash — same as an individual scout's
  // balance, just not tied to one person. Combined here for both display
  // and the Available Funds math (Patrick, 2026-08-18): "Scholarship are a
  // subset of scout accounts."
  const totalFunds = accountBalances.checking + accountBalances.savings;
  const earmarkedTotal = scoutAccountTotal + accountBalances.scholarship;
  const availableFunds = totalFunds - earmarkedTotal;

  return (
    <>
      <PageTitle back={null}
        title="Troop Finances"
        sub={
          canManage
            ? 'The books of record — checking, savings, and every scout account, derived from full transaction history (never a stored total).'
            : 'Read-only view of troop finances — every historical transaction and current balances.'
        }
      />

      <div className={styles.balanceGrid}>
        <div className={`${styles.balanceCard} ${styles.balanceCardEmphasis}`}>
          <p className={`adminLabel ${styles.balanceLabel}`}>Total funds</p>
          <p className={styles.balanceValue}>${totalFunds.toFixed(2)}</p>
          <p className={styles.balanceSubtext}>Checking + savings</p>
        </div>
        <div className={styles.balanceCard}>
          <p className={`adminLabel ${styles.balanceLabel}`}>Checking</p>
          <p className={styles.balanceValue}>${accountBalances.checking.toFixed(2)}</p>
          {bank && (
            <p className={styles.balanceSubtext}>
              {monthName(bank.month)} bank: <Link href={`/admin/finance/reconcile/${bank.month}`}>{bank.label.replace(/^[A-Z]/, (c) => c.toLowerCase())}</Link>
              {bank.unexplained !== null && Math.round(bank.unexplained * 100) !== 0 && `, ${money(Math.abs(bank.unexplained))} unexplained`}
            </p>
          )}
        </div>
        <div className={styles.balanceCard}>
          <p className={`adminLabel ${styles.balanceLabel}`}>Savings</p>
          <p className={styles.balanceValue}>${accountBalances.savings.toFixed(2)}</p>
        </div>
        <div className={styles.balanceCard}>
          <p className={`adminLabel ${styles.balanceLabel}`}>Scout &amp; scholarship accounts</p>
          <p className={styles.balanceValue}>${earmarkedTotal.toFixed(2)}</p>
          <p className={styles.balanceSubtext}>
            {scoutBalances.length} scouts, ${scoutAccountTotal.toFixed(2)} · scholarship $
            {accountBalances.scholarship.toFixed(2)} · <Link href="/admin/finance/scout-accounts">By scout</Link>
          </p>
        </div>
        <div className={`${styles.balanceCard} ${styles.balanceCardEmphasis}`}>
          <p className={`adminLabel ${styles.balanceLabel}`}>Available funds</p>
          <p className={styles.balanceValue}>${availableFunds.toFixed(2)}</p>
          <p className={styles.balanceSubtext}>Total funds minus scout &amp; scholarship accounts</p>
        </div>
      </div>

      <form className={styles.toolbar} method="get">
        <select name="account" defaultValue={account ?? ''} className={styles.select} aria-label="Filter by account">
          <option value="">All accounts</option>
          {ACCOUNTS.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        <select name="kind" defaultValue={kind ?? ''} className={styles.select} aria-label="Filter by kind">
          <option value="">All kinds</option>
          {kinds.map((k) => (
            <option key={k.code} value={k.code}>
              {k.label}
            </option>
          ))}
        </select>
        <select name="person" defaultValue={personId ? String(personId) : ''} className={styles.select} aria-label="Filter by person">
          <option value="">All people</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.display_name}
            </option>
          ))}
        </select>
        <label className={styles.toolbarField}>
          Bucket
          <input
            type="text"
            name="activity"
            list="activity-labels-filter"
            placeholder="contains…"
            defaultValue={activity ?? ''}
            aria-label="Filter: bucket contains"
          />
          <datalist id="activity-labels-filter">
            {buckets.map(({ name: label }) => (
              <option key={label} value={label} />
            ))}
          </datalist>
        </label>
        {/* The flexible date picker used on the other admin range filters
            (Patrick, 2026-08-24) — a GET-form adapter over DatePickerField. */}
        <label className={styles.toolbarField} htmlFor="ledger-date-from">
          From
          <DateParamField id="ledger-date-from" name="dateFrom" defaultValue={dateFrom ?? ''} />
        </label>
        <label className={styles.toolbarField} htmlFor="ledger-date-to">
          To
          <DateParamField id="ledger-date-to" name="dateTo" defaultValue={dateTo ?? ''} />
        </label>
        <label className={styles.toolbarField}>
          Min $
          <input
            type="number"
            name="amountMin"
            step="0.01"
            min="0"
            placeholder="0.00"
            defaultValue={amountMin ?? ''}
            aria-label="Filter: minimum amount"
            className={styles.amountInput}
          />
        </label>
        <label className={styles.toolbarField}>
          Max $
          <input
            type="number"
            name="amountMax"
            step="0.01"
            min="0"
            placeholder="any"
            defaultValue={amountMax ?? ''}
            aria-label="Filter: maximum amount"
            className={styles.amountInput}
          />
        </label>
        {/* Sort survives a filter change — carried as hidden fields rather
            than reset, so adjusting a filter doesn't silently undo a sort
            the treasurer just picked. */}
        <input type="hidden" name="sort" value={sort} />
        <input type="hidden" name="dir" value={dir} />
        <Button variant="secondary" type="submit">
          Filter
        </Button>
        {(account || kind || personId || activity || dateFrom || dateTo || amountMin != null || amountMax != null) && (
          <Button variant="secondary" href="/admin/finance">
            Clear
          </Button>
        )}
      </form>

      <FinanceWorkspace
        // A new ?do= (a menu or search link while already on this page) remounts the workspace with that dialog open.
        key={financeModalFromParam(raw.do, canManage) ?? 'ledger'}
        canManage={canManage}
        rows={rows}
        people={people}
        reconciliation={reconciliation}
        sort={sort}
        dir={dir}
        filters={{
          account,
          kind,
          person: personId ? String(personId) : undefined,
          activity,
          dateFrom,
          dateTo,
          amountMin: amountMin != null ? String(amountMin) : undefined,
          amountMax: amountMax != null ? String(amountMax) : undefined
        }}
        buckets={buckets}
        kinds={kinds}
        initialModal={financeModalFromParam(raw.do, canManage)}
      />

      <div className={styles.pager}>
        <Link
          href={urlWith(raw, { page: String(page - 1) })}
          className={buttonClass('secondary', 'sm', page <= 1 ? styles.pagerBtnDisabled : undefined)}
          aria-disabled={page <= 1}
        >
          ← Previous
        </Link>
        <Link
          href={urlWith(raw, { page: String(page + 1) })}
          className={buttonClass('secondary', 'sm', page >= totalPages ? styles.pagerBtnDisabled : undefined)}
          aria-disabled={page >= totalPages}
        >
          Next →
        </Link>
        <span>
          Showing {pageStart}–{pageEnd} of {total} · page {page} / {totalPages}
        </span>
      </div>
    </>
  );
}
