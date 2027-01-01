'use server';

/**
 * Bank reconciliation: Server Actions (Plans/Bank-Reconciliation.md). finance.manage for every write, finance.view
 * may read a statement. Each write is one database function call (bank_import or bank_recon_apply), which re-checks
 * everything itself and logs to audit_log; after it, whatever can now be matched is matched.
 */
import { revalidatePath } from 'next/cache';
import { requireAnyOf, requireCapability } from '@/lib/require-capability';
import { createAdminClient } from '@/lib/supabase/server';
import { BankCsvError } from '@/lib/bank-statement';
import { identifyAccounts, parseAllyCsv, type AllyAccount, type AllyRow } from '@/lib/bank-ally';
import { planImport, rowsTotal, wrongAccount, type ImportFile } from '@/lib/bank-recon-import';
import { buildMonth, lastDayOf, monthName, snapshotOf, TO_SORT } from '@/lib/bank-recon-month';
import { loadRecon, settleRecon, type LoadedRecon } from '@/lib/bank-recon-data';
import { isValidISODate } from '@/lib/date-entry';
import { centralToday } from '@/lib/dates';
import { fmtDate } from '@/lib/format-date';

export type ReconResult = { ok: true; fixId: number | null } | { ok: false; error: string };

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_BYTES = 2 * 1024 * 1024;
const FAILED = 'That didn’t save. Try again.';

function refresh() {
  revalidatePath('/admin/finance/reconcile', 'layout');
  revalidatePath('/admin/finance');
}

/** The database's own sentences are written for the treasurer (P0001); anything else is not. */
const spoken = (e: { code?: string; message: string }) => {
  if (e.code === 'P0001') return e.message;
  console.error('bank reconciliation:', e.code ?? '', e.message);
  return FAILED;
};

/** The change is saved by now. If matching fails, the next visit does it, so it mustn't read as "didn't save". */
async function settle(sb: ReturnType<typeof createAdminClient>, personId: number | null): Promise<LoadedRecon | null> {
  try {
    return await settleRecon(sb, personId);
  } catch (e) {
    console.error('bank reconciliation: saved, but matching failed:', e);
    return null;
  }
}

/* ------------------------------------------------------------------ upload */

export interface FilePreview {
  name: string;
  account: AllyAccount | null;
  first: string;
  last: string;
  /** What this file's rows and the saved ones add up to: the balance, if the account started at zero. */
  adds: { checking: number; savings: number };
  months: { month: string; added: number; saved: number }[];
}
export type PreviewResult = { ok: true; today: string; files: FilePreview[]; hasBalance: Record<AllyAccount, boolean> } | { ok: false; error: string };

const nothingNew = (n: number) => `Nothing new in ${n > 1 ? 'those files' : 'that file'}. All ${n > 1 ? 'their' : 'its'} transactions are already saved.`;
const asAlly = (rows: LoadedRecon['savedRows'], account: AllyAccount): AllyRow[] => rows.filter((r) => r.account === account).map((r) => ({ ...r, balance: null, memo: null }));

async function readFiles(form: FormData): Promise<{ name: string; rows: AllyRow[] }[]> {
  const files = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) throw new BankCsvError('Choose the CSV files you downloaded from Ally.');
  if (files.length > 2) throw new BankCsvError('Choose two files at most: one for checking and one for savings.');
  return Promise.all(
    files.map(async (f) => {
      if (f.size > MAX_BYTES) throw new BankCsvError(`${f.name} is over 2 MB, which is larger than an Ally file should be.`);
      try {
        return { name: f.name, rows: parseAllyCsv(await f.text()).rows };
      } catch (e) {
        if (e instanceof BankCsvError) throw new BankCsvError(`${f.name}: ${e.message}`);
        throw e;
      }
    })
  );
}

export async function previewUploadAction(form: FormData): Promise<PreviewResult> {
  await requireCapability('finance.manage');
  try {
    const files = await readFiles(form);
    const d = await loadRecon(createAdminClient());
    const saved = { checking: asAlly(d.savedRows, 'checking'), savings: asAlly(d.savedRows, 'savings') };
    const prints = { checking: new Set(saved.checking.map((r) => r.fingerprint)), savings: new Set(saved.savings.map((r) => r.fingerprint)) };
    const accounts = identifyAccounts(files.map((f) => f.rows), prints);
    const known = new Set([...prints.checking, ...prints.savings]);
    // No new rows can still be news: a quiet account is then known to be covered up to a later day.
    const coveredToday = (a: AllyAccount | null) => d.balances.some((b) => b.account === a && b.through >= centralToday());
    if (files.every((f, i) => f.rows.every((r) => known.has(r.fingerprint)) && coveredToday(accounts[i]))) return { ok: false, error: nothingNew(files.length) };
    const finished = new Set(d.months.filter((m) => m.finishedAt).map((m) => m.month));
    for (const f of files) {
      const late = f.rows.find((r) => finished.has(r.date.slice(0, 7)) && !known.has(r.fingerprint));
      if (late) return { ok: false, error: `${monthName(late.date.slice(0, 7))} is reconciled, and ${f.name} has new rows in it. Reopen that month first.` };
    }
    const wrong = wrongAccount(d, files.map((f, i) => ({ account: accounts[i] ?? (i === 0 ? 'checking' : 'savings'), rows: f.rows })));
    if (wrong) return { ok: false, error: wrong };
    const addsUp = (rows: AllyRow[], a: AllyAccount) => rowsTotal([...saved[a], ...rows.filter((r) => !prints[a].has(r.fingerprint))]);
    return {
      ok: true,
      today: centralToday(),
      hasBalance: { checking: d.balances.some((b) => b.account === 'checking'), savings: d.balances.some((b) => b.account === 'savings') },
      files: files.map((f, i) => ({
        name: f.name, account: accounts[i], first: f.rows[0].date, last: f.rows[f.rows.length - 1].date,
        adds: { checking: addsUp(f.rows, 'checking'), savings: addsUp(f.rows, 'savings') },
        months: [...new Set(f.rows.map((r) => r.date.slice(0, 7)))].sort().map((month) => {
          const rows = f.rows.filter((r) => r.date.startsWith(month));
          const old = rows.filter((r) => known.has(r.fingerprint)).length;
          return { month, added: rows.length - old, saved: old };
        })
      }))
    };
  } catch (e) {
    if (e instanceof BankCsvError) return { ok: false, error: e.message };
    throw e;
  }
}

export interface UploadChoice {
  account: AllyAccount;
  runsThrough: string;
  endBalance: number;
  startBalance: number | null;
}

export async function saveUploadAction(form: FormData): Promise<{ ok: true; month: string } | { ok: false; error: string }> {
  const actor = await requireCapability('finance.manage');
  try {
    const files = await readFiles(form);
    const choices = JSON.parse(String(form.get('choices') ?? '[]')) as UploadChoice[];
    const today = centralToday();
    const valid = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e9;
    if (choices.length !== files.length || choices.some((c) => !['checking', 'savings'].includes(c.account) || !isValidISODate(c.runsThrough) || c.runsThrough > today || !valid(c.endBalance) || (c.startBalance !== null && !valid(c.startBalance)))) {
      return { ok: false, error: 'Check each file’s account, date and balance.' };
    }
    const sb = createAdminClient();
    const d = await loadRecon(sb);
    const input: ImportFile[] = files.map((f, i) => ({ rows: f.rows, ...choices[i] }));
    const wrong = wrongAccount(d, input);
    if (wrong) return { ok: false, error: wrong };
    const plan = planImport(d, input, { checking: asAlly(d.savedRows, 'checking'), savings: asAlly(d.savedRows, 'savings') });
    const have = new Set(d.savedRows.map((r) => `${r.account}${r.fingerprint}`));
    if (plan.every((p) => !p.months.length && p.rows.every((r) => have.has(`${p.account}${r.fingerprint}`)))) return { ok: false, error: nothingNew(files.length) };
    const { error } = await sb.rpc('bank_import', { p_actor: actor.personId, p_files: plan });
    if (error) return { ok: false, error: spoken(error) };
    const after = (await settle(sb, actor.personId)) ?? (await loadRecon(sb));
    refresh();
    // Months are finished in order, so the first open one is where the work is.
    return { ok: true, month: (after.months.find((m) => !m.finishedAt) ?? after.months[after.months.length - 1]).month };
  } catch (e) {
    if (e instanceof BankCsvError) return { ok: false, error: e.message };
    throw e;
  }
}

/* ------------------------------------------------------------------- fixes */

export type Fix =
  /** `replace`: the matches the page showed as ending, by number. */
  | { op: 'link'; bank: number[]; ledger: number[]; replace?: number[] }
  | { op: 'unlink' | 'old_money'; bankRowId: number }
  | { op: 'reject' | 'use_bank_amount'; bankRowId: number; transactionId: number }
  | { op: 'wait' | 'void_entry' | 'change_back'; month: string; transactionId: number }
  | { op: 'add_entry'; bankRowId: number; kind: string; memo: string; bucketId: number | null }
  | { op: 'undo'; fixId: number }
  | { op: 'old_money_done'; month: string; state: 'more' | 'closed' | 'open'; accepted: number; reason: string }
  | { op: 'edit_month'; month: string; note: string; balances?: { account: AllyAccount; start: number; end: number }[] }
  | { op: 'reopen' | 'delete_month'; month: string };

/** The bank's own wording says how the money moved. */
function methodOf(description: string): string {
  if (/\bVENMO\b/i.test(description)) return 'venmo';
  if (/\bPAYPAL\b/i.test(description)) return 'paypal';
  if (/\bSTRIPE\b/i.test(description)) return 'card';
  return /^Check\b/i.test(description) ? 'check' : 'bank';
}

/** A month starts where the one before it ended, so changing an ending balance moves the next month's start with it. */
async function balancesWithNext(month: string, balances: { account: AllyAccount; start: number; end: number }[], sb: ReturnType<typeof createAdminClient>) {
  const { data } = await sb.from('bank_month_balances').select('month, account, end_balance').gt('month', month).order('month');
  return balances.flatMap((b) => {
    const next = (data ?? []).find((x) => x.account === b.account);
    return [{ month, account: b.account, start: b.start, end: b.end }, ...(next ? [{ month: next.month, account: b.account, start: b.end, end: Number(next.end_balance) }] : [])];
  });
}

/** Rebuilt field by field, so a caller can't slip anything else into the database call. */
async function payload(f: Fix, sb: ReturnType<typeof createAdminClient>): Promise<Record<string, unknown> | null> {
  const id = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0;
  const num = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e9;
  if ('month' in f && !MONTH.test(f.month)) return null;
  if ('bankRowId' in f && !id(f.bankRowId)) return null;
  if ('transactionId' in f && !id(f.transactionId)) return null;
  switch (f.op) {
    case 'link':
      return [...f.bank, ...f.ledger, ...(f.replace ?? [])].every(id) ? { op: 'link', bank: [...new Set(f.bank)], ledger: [...new Set(f.ledger)], ...(f.replace?.length && { replace: [...new Set(f.replace)] }) } : null;
    case 'unlink':
    case 'old_money':
      return { op: f.op, bank_row_id: f.bankRowId };
    case 'reject':
    case 'use_bank_amount':
      return { op: f.op, bank_row_id: f.bankRowId, transaction_id: f.transactionId };
    case 'wait':
    case 'void_entry':
    case 'change_back':
      return { op: f.op, month: f.month, transaction_id: f.transactionId };
    case 'add_entry': {
      if (typeof f.kind !== 'string' || !f.kind || typeof f.memo !== 'string' || (f.bucketId !== null && !id(f.bucketId))) return null;
      const { data } = await sb.from('bank_rows').select('description').eq('id', f.bankRowId).maybeSingle();
      return { op: 'add_entry', bank_row_id: f.bankRowId, kind: f.kind, memo: f.memo.slice(0, 500), bucket_id: f.bucketId, method: methodOf(data?.description ?? '') };
    }
    case 'undo':
      return id(f.fixId) ? { op: 'undo', fix_id: f.fixId } : null;
    case 'old_money_done':
      return ['more', 'closed', 'open'].includes(f.state) && num(f.accepted) ? { op: f.op, month: f.month, state: f.state, accepted: f.accepted, reason: String(f.reason).slice(0, 1000) } : null;
    case 'edit_month':
      if (!f.balances) return { op: f.op, month: f.month, note: String(f.note).slice(0, 2000) };
      if (!f.balances.every((b) => ['checking', 'savings'].includes(b.account) && num(b.start) && num(b.end))) return null;
      return { op: f.op, month: f.month, note: String(f.note).slice(0, 2000), balances: await balancesWithNext(f.month, f.balances, sb) };
    case 'reopen':
    case 'delete_month':
      return { op: f.op, month: f.month };
    default:
      return null;
  }
}

export async function applyFixAction(fix: Fix): Promise<ReconResult> {
  const actor = await requireCapability('finance.manage');
  const sb = createAdminClient();
  const op = await payload(fix, sb);
  if (!op) return { ok: false, error: FAILED };
  const { data, error } = await sb.rpc('bank_recon_apply', { p_actor: actor.personId, p_op: op });
  if (error) return { ok: false, error: spoken(error) };
  await settle(sb, actor.personId);
  refresh();
  return { ok: true, fixId: (data as { fix_id?: number }).fix_id ?? null };
}

/** Mark reconciled, or close with a difference when a reason is given. What's left is worked out here, never taken from the page. */
export async function finishMonthAction(input: { month: string; reason: string | null; coversMonth: boolean }): Promise<ReconResult> {
  const actor = await requireCapability('finance.manage');
  if (!MONTH.test(input.month)) return { ok: false, error: FAILED };
  const sb = createAdminClient();
  let d = await settleRecon(sb, actor.personId);
  let v = buildMonth(d, input.month);
  if (!v || v.finishedAt) return { ok: false, error: 'Someone else changed this month. Reload the page.' };
  const reason = input.reason?.trim() || null;
  const forced = reason !== null;
  if (v.problem && !(forced && v.problem.canClose)) return { ok: false, error: `Can’t ${forced ? 'close' : 'finish'} yet: ${v.problem.text}` };
  if (v.partial && !input.coversMonth) return { ok: false, error: 'Confirm that the files cover the whole month, or upload later ones first.' };
  if (v.partial) {
    // Record it first: an entry or a bank row in those last days counts from here on, and may need sorting out.
    if (lastDayOf(input.month) > centralToday()) return { ok: false, error: `${v.name} isn’t over yet.` };
    const before = v;
    const { error } = await sb.rpc('bank_recon_apply', { p_actor: actor.personId, p_op: { op: 'cover_month', month: input.month } });
    if (error) return { ok: false, error: spoken(error) };
    d = await loadRecon(sb);
    v = buildMonth(d, input.month)!;
    const open = (x: typeof before) => x.rows.filter((r) => TO_SORT.includes(r.type)).length;
    if (v.problem && !(forced && v.problem.canClose && v.unexplained === before.unexplained && open(v) === open(before))) {
      refresh();
      return { ok: false, error: `Not finished. The days after ${fmtDate(before.through)} count now too: ${v.problem.text}` };
    }
  }
  const { data, error } = await sb.rpc('bank_recon_apply', {
    p_actor: actor.personId,
    p_op: { op: 'finish', month: input.month, difference: v.unexplained ?? 0, reason, snapshot: snapshotOf(d, input.month), after: d.latest }
  });
  if (error) return { ok: false, error: spoken(error) };
  refresh();
  return { ok: true, fixId: (data as { fix_id: number }).fix_id };
}

/* --------------------------------------------------------------- statement */

export interface Statement {
  month: string;
  previous: string | null;
  next: string | null;
  accounts: { account: AllyAccount; start: number; end: number; through: string; rows: { id: number; date: string; description: string; amount: number }[] }[];
}

export async function getStatementAction(month: string): Promise<Statement | null> {
  await requireAnyOf(['finance.manage', 'finance.view']);
  if (!MONTH.test(month)) return null;
  const d = await loadRecon(createAdminClient());
  const all = d.months.map((m) => m.month).sort();
  const i = all.indexOf(month);
  if (i < 0) return null;
  return {
    month, previous: all[i - 1] ?? null, next: all[i + 1] ?? null,
    accounts: d.balances.filter((b) => b.month === month).sort((a, b) => (a.account < b.account ? -1 : 1)).map((b) => ({
      account: b.account, start: b.start, end: b.end, through: b.through,
      rows: d.savedRows.filter((r) => r.account === b.account && r.date.startsWith(month))
        .sort((x, y) => (x.date + x.time < y.date + y.time ? -1 : x.date + x.time > y.date + y.time ? 1 : x.id - y.id))
        .map((r) => ({ id: r.id, date: r.date, description: r.description, amount: r.amount }))
    }))
  };
}
