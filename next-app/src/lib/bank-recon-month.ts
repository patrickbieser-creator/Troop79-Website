/**
 * Bank reconciliation: what one month's screen shows (Plans/Bank-Reconciliation.md).
 * Turns the saved rows, matches and fixes into display rows with their wording,
 * the balance sum, and the reasons a month can't be finished yet.
 *
 * Pure functions, no I/O; the server page and the finish action both use them,
 * so the screen and the server never disagree about what's left.
 */
import { daysBetween, nearMissReason } from './bank-statement';
import type { AllyAccount } from './bank-ally';
import { channelOf, firstBankDate, openRows, position, type Position, type ReconBank, type ReconLedger, type ReconLink, type ReconState } from './bank-recon';
import { TRANSACTION_METHOD_LABEL } from './finance';
import { fmtDate, fmtMonthYear } from './format-date';

export const BANK_ACCOUNTS: readonly { key: AllyAccount; name: string }[] = [
  { key: 'checking', name: 'Checking' },
  { key: 'savings', name: 'Savings' }
];
export const accountName = (a: AllyAccount) => BANK_ACCOUNTS.find((x) => x.key === a)!.name;
const other = (a: AllyAccount): AllyAccount => (a === 'checking' ? 'savings' : 'checking');

export interface DataBank extends ReconBank {
  type: string;
}
/** A checking or savings entry, or one that used to be. */
export interface DataLedger extends ReconLedger {
  account: string;
  voided: boolean;
  kindLabel: string;
  /** "wreath order W-1023", when the entry belongs to something else and can't be changed here. */
  owner: string | null;
  transferGroup: string | null;
  detail?: EntryDetail;
}
/** The rest of what the ledger knows about an entry, for reading only. */
export interface EntryDetail {
  who: string | null;
  event: string | null;
  bucket: string | null;
  enteredBy: string | null;
  enteredAt: string;
  voidedAt: string | null;
  voidReason: string | null;
}
/** What an entry is called on screen. Event fees rarely have a memo, so those go by whose fee it is and what for. */
export const entryName = (l: DataLedger) => l.memo ?? (l.detail?.who ? `${l.detail.who}, ${l.detail.event ?? l.kindLabel}` : l.kindLabel);
export interface DataLink extends ReconLink {
  id: number;
  how: 'auto' | 'hand';
}
export interface SnapshotEntry {
  id: number;
  amount: number;
  date: string;
  /** Which of the ledger's bank accounts it was under. */
  account?: string;
}
export interface Snapshot {
  matches: { bank: number[]; ledger: SnapshotEntry[] }[];
  waiting: number[];
  open: SnapshotEntry[];
}
export interface DataMonth {
  month: string;
  note: string | null;
  finishedAt: string | null;
  closeReason: string | null;
  difference: number | null;
  snapshot: Snapshot | null;
  oldMoneyClosed: boolean;
  oldMoneyAccepted: number;
  oldMoneyReason: string | null;
  oldMoneyMore: boolean;
}
export interface DataBalance {
  month: string;
  account: AllyAccount;
  start: number;
  end: number;
  through: string;
}
export interface DataFix {
  id: number;
  month: string;
  action: string;
  title: string;
  summary: string;
  bank: number[];
  ledger: number[];
  transaction: number | null;
  link: number | null;
  /** The matches this one ended, which Undo puts back. */
  replaced?: { id: number; bank: number[]; ledger: number[] }[];
  /** Every month it touched, when that can be more than `month`. */
  months?: string[];
  /** For a changed match, the rows it put together. */
  what?: string;
}
export interface ReconData {
  months: readonly DataMonth[];
  balances: readonly DataBalance[];
  bank: readonly DataBank[];
  ledger: readonly DataLedger[];
  links: readonly DataLink[];
  waiting: readonly number[];
  rejected: readonly string[];
  /** Newest first, undone ones left out. */
  fixes: readonly DataFix[];
}

const cents = (n: number) => Math.round(n * 100);
const total = (rows: readonly { amount: number }[]) => rows.reduce((n, r) => n + cents(r.amount), 0);
export const money = (n: number) => `${cents(n) < 0 ? '−' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const signedMoney = (n: number) => (cents(n) > 0 ? '+' : '') + money(n);
export const monthName = (month: string) => fmtMonthYear(`${month}-01`);
export const lastDayOf = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};
export const nextMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};
const isTransfer = (b: ReconBank) => /^Internet transfer (?:to|from) /i.test(b.description);
const isInterest = (b: ReconBank) => /\binterest\b/i.test(b.description);
const ending = (b: ReconBank) => /X(\d{3,4})\s*$/.exec(b.description)?.[1] ?? null;

/** The ledger accounts that are money at the bank. The two bank accounts together are compared with these together. */
export const inBank = (account: string) => account === 'checking' || account === 'savings';

/** Ledger transfers that only move money between checking and savings. They change nothing at the bank, unless one half was matched. */
function innerTransfers(d: ReconData): DataLedger[][] {
  const matched = new Set(d.links.flatMap((k) => k.ledger));
  const groups = new Map<string, DataLedger[]>();
  for (const l of d.ledger) if (l.transferGroup && !l.voided && inBank(l.account)) groups.set(l.transferGroup, [...(groups.get(l.transferGroup) ?? []), l]);
  return [...groups.values()].filter((g) => g.length > 1 && total(g) === 0 && !g.some((l) => matched.has(l.id)));
}

/** The engine's view of the data: live entries on the bank's accounts, without transfers between them. */
export function reconState(d: ReconData): ReconState {
  const inner = new Set(innerTransfers(d).flat().map((l) => l.id));
  const first = [...d.balances].sort((a, b) => (a.month < b.month ? -1 : 1));
  const start = BANK_ACCOUNTS.reduce((n, a) => n + cents(first.find((b) => b.account === a.key)?.start ?? 0), 0) / 100;
  const closed = d.months.find((m) => m.oldMoneyClosed);
  return {
    bank: d.bank,
    ledger: d.ledger.filter((l) => !l.voided && inBank(l.account) && !inner.has(l.id)),
    links: d.links,
    waiting: new Set(d.waiting),
    rejected: new Set(d.rejected),
    finished: new Set(d.months.filter((m) => m.finishedAt).map((m) => m.month)),
    startBalance: start,
    oldMoneyClosed: closed ? { month: closed.month, accepted: closed.oldMoneyAccepted } : null
  };
}

export interface AccountMonth {
  account: AllyAccount;
  start: number;
  end: number;
  /** The balance on the month's common covered day. */
  asOf: number;
  /** What the starting balance and the rows add up to. Differs from `end` when rows are missing. */
  addsUpTo: number;
}
interface Coverage {
  missing: AllyAccount | null;
  through: string;
  accounts: AccountMonth[];
  /** Both accounts together on `through`; null while a file is missing. */
  bank: number | null;
}

function coverage(d: ReconData, month: string): Coverage {
  const bal = d.balances.filter((b) => b.month === month);
  const through = bal.reduce((t, b) => (b.through < t ? b.through : t), lastDayOf(month));
  const accounts = BANK_ACCOUNTS.flatMap((a): AccountMonth[] => {
    const b = bal.find((x) => x.account === a.key);
    if (!b) return [];
    const rows = d.bank.filter((r) => r.account === a.key && r.date.startsWith(month));
    const later = total(rows.filter((r) => r.date > through));
    return [{ account: a.key, start: b.start, end: b.end, asOf: (cents(b.end) - later) / 100, addsUpTo: (cents(b.start) + total(rows)) / 100 }];
  });
  const missing = BANK_ACCOUNTS.find((a) => !accounts.some((x) => x.account === a.key))?.key ?? null;
  return { missing, through, accounts, bank: missing ? null : accounts.reduce((n, a) => n + cents(a.asOf), 0) / 100 };
}

const at = (s: ReconState, c: Coverage): Position => position(s, c.through, c.bank ?? undefined);

/* -------------------------------------------------------------------- rows */

export type RowType = 'match' | 'move' | 'old' | 'amount' | 'changed' | 'half' | 'bank' | 'ledger' | 'waiting' | 'void';
export const TO_SORT: readonly RowType[] = ['amount', 'changed', 'bank', 'ledger'];

export interface ViewRow {
  key: string;
  type: RowType;
  bank: DataBank[];
  ledger: DataLedger[];
  /** What's wrong, in one bold phrase and one sentence. */
  lead: string;
  rest: string;
  /** This row's part of the month's unexplained amount. */
  share: number;
  fix: DataFix | null;
  /** The other half of an unmatched transfer, when it's also open. */
  pairWith: number | null;
  /** An already matched entry reads the same: this one looks entered twice. */
  duplicate: boolean;
  /** Why the ledger entry can't be changed or voided here. */
  owner: string | null;
  /** Offer "Mark as from the old account". */
  canBeOldMoney: boolean;
  /** The button that puts an entry back as it was reconciled. */
  back: 'amount' | 'restore' | 'void' | 'entry' | 'wait' | null;
  backTo: number | null;
}

function nearPairs(bank: readonly DataBank[], ledger: readonly DataLedger[], rejected: ReadonlySet<string>) {
  const found: { b: DataBank; l: DataLedger; why: 'transposed' | 'sign' | 'cents'; d: number }[] = [];
  for (const b of bank) {
    const channel = channelOf(b.description);
    if (isTransfer(b)) continue;
    for (const l of ledger) {
      const d = Math.abs(daysBetween(l.date, b.date));
      const why = nearMissReason(b, l);
      if (!why || d > 10 || rejected.has(`${b.id}:${l.id}`) || (channel !== null && l.method !== channel)) continue;
      found.push({ b, l, why, d });
    }
  }
  const rank = { transposed: 0, sign: 1, cents: 2 };
  found.sort((x, y) => rank[x.why] - rank[y.why] || x.d - y.d || x.b.id - y.b.id || x.l.id - y.l.id);
  const used = new Set<string>();
  return found.filter(({ b, l }) => {
    if (used.has(`b${b.id}`) || used.has(`l${l.id}`)) return false;
    used.add(`b${b.id}`).add(`l${l.id}`);
    return true;
  });
}

interface Change {
  id: number;
  back: ViewRow['back'];
  backTo: number | null;
  text: string;
  /** The bank rows the entry was matched to. */
  bank: number[];
}

/** Ledger entries that no longer read as they did when the month was reconciled. */
function changes(d: ReconData, m: DataMonth, open: readonly DataLedger[]): Change[] {
  const snap = m.snapshot;
  if (!snap) return [];
  const by = new Map(d.ledger.map((l) => [l.id, l]));
  const out: Change[] = [];
  const compare = (e: SnapshotEntry, bank: number[], matched: boolean) => {
    const l = by.get(e.id);
    if (!l || l.voided) out.push({ id: e.id, back: 'restore', backTo: e.amount, text: `It was ${money(e.amount)} when this month was reconciled, and has been voided since.`, bank });
    else if (cents(l.amount) !== cents(e.amount)) out.push({ id: e.id, back: 'amount', backTo: e.amount, text: `It was ${money(e.amount)} when this month was reconciled.`, bank });
    else if (!inBank(l.account)) out.push({ id: e.id, back: 'entry', backTo: null, text: 'It was in checking or savings when this month was reconciled.', bank });
    else if ((matched && l.date.slice(0, 7) !== e.date.slice(0, 7)) || (!matched && !l.date.startsWith(m.month))) {
      out.push({ id: e.id, back: 'entry', backTo: null, text: `It was dated ${fmtDate(e.date)} when this month was reconciled.`, bank });
    }
  };
  for (const x of snap.matches) for (const e of x.ledger) compare(e, x.bank, true);
  for (const e of snap.open) compare(e, [], false);
  const known = new Set([...snap.matches.flatMap((x) => x.ledger.map((e) => e.id)), ...snap.waiting, ...snap.open.map((e) => e.id)]);
  if (m.finishedAt) {
    const waited = new Set(snap.waiting);
    for (const l of open) if (waited.has(l.id)) out.push({ id: l.id, back: 'wait', backTo: null, text: 'It was waiting for the bank when this month was reconciled.', bank: [] });
    for (const l of open) if (!known.has(l.id)) out.push({ id: l.id, back: 'void', backTo: null, text: 'It was added after this month was reconciled.', bank: [] });
  }
  return out;
}

export interface Line {
  label: string;
  amount: number;
}
export interface MonthView {
  month: string;
  name: string;
  through: string;
  partial: boolean;
  missing: AllyAccount | null;
  accounts: AccountMonth[];
  /** Accounts whose rows don't add up to the ending balance. */
  short: AllyAccount[];
  bankRowCount: number;
  /** Bank rows saved for days the other account's file doesn't reach yet. */
  heldBack: number;
  note: string | null;
  finishedAt: string | null;
  closeReason: string | null;
  changed: boolean;
  /** Reconciled at one figure and at another now, with no changed entry of its own to point at. */
  drifted: { from: number; to: number } | null;
  sum: {
    ledger: number;
    waiting: number;
    waitingCount: number;
    early: number;
    /** Left over from earlier months. */
    previous: number;
    previousMonths: string[];
    stillToCome: number;
    remainder: number | null;
    accepted: number;
    expected: number;
    bank: number;
  } | null;
  /** The month's own unexplained amount. Null while a file is missing. */
  unexplained: number | null;
  rows: ViewRow[];
  fixes: DataFix[];
  old: { closed: string | null; more: boolean; canClose: boolean; canReopen: boolean; reason: string | null; firstDay: string };
  /** Entries from before the first bank row, which can be marked as still on their way to the bank. First month only. */
  earlier: DataLedger[];
  /** Unmatched rows from other months, for Find a match: a late check, or one from before the first bank row. */
  elsewhere: { bank: DataBank[]; ledger: DataLedger[] };
  /** Matches with a row in this month or near it, which Find a match can take rows from. None that touch a reconciled month. */
  matched: Matched[];
  /** Why the month can't be finished, or null. `row` is the first row to look at; `canClose`: a written reason gets past it. */
  problem: { text: string; row: string | null; old?: boolean; canClose?: boolean } | null;
  previousMonth: string | null;
  nextMonth: string | null;
}

/** One existing match, by its number. */
export interface Matched {
  link: number;
  row: ViewRow;
}
type Item = DataBank | DataLedger;
const isEntry = (x: Item): x is DataLedger => 'kind' in x;
const andList = (a: readonly string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
export const itemName = (x: Item) => `${fmtDate(x.date, { year: false })} ${isEntry(x) ? entryName(x) : x.description} ${money(x.amount)}`;
/** Names them all, or past three counts the entries: a card payout can hold dozens. */
export const itemNames = (items: readonly Item[]) => {
  const entries = items.filter(isEntry);
  return andList(items.length > 3 && entries.length > 1 ? [...items.filter((x) => !isEntry(x)).map(itemName), `${entries.length} ledger entries`] : items.map(itemName));
};

/** What matching the ticked rows would do to the matches they're in now. */
export function effectOf(matched: readonly Matched[], bank: ReadonlySet<number>, ledger: ReadonlySet<number>) {
  const ticked = (x: Item) => (isEntry(x) ? ledger : bank).has(x.id);
  const ended = matched.filter((m) => [...m.row.bank, ...m.row.ledger].some(ticked));
  const items = ended.flatMap((m): Item[] => [...m.row.bank, ...m.row.ledger]);
  const left = items.filter((x) => !ticked(x));
  return {
    ended,
    /** The ticks are exactly one match, so there's nothing to change yet. */
    whole: ended.length === 1 && left.length === 0 && items.length === bank.size + ledger.size,
    says: left.length ? `${itemNames(left)} ${left.length > 1 ? 'go' : 'goes'} back to be sorted out.` : ''
  };
}

/** Everything a search in Find a match looks through. */
export const searchText = (r: ViewRow) => [...r.bank, ...r.ledger].flatMap((x) => [
  itemName(x), fmtDate(x.date), Math.abs(x.amount).toFixed(2),
  ...(isEntry(x) ? [`#${x.id}`, x.memo, x.kindLabel, x.owner, x.detail?.who, x.detail?.event, x.detail?.bucket, x.detail?.enteredBy,
    x.detail && fmtDate(x.detail.enteredAt), x.method && (TRANSACTION_METHOD_LABEL[x.method as keyof typeof TRANSACTION_METHOD_LABEL] ?? x.method), accountName(x.account as AllyAccount)] : [accountName(x.account)])
]).filter(Boolean).join(' ').toLowerCase();

/** Whether the server would still accept Undo for this fix. */
function canUndo(d: ReconData, f: DataFix): boolean {
  const linkedB = new Set(d.links.flatMap((l) => l.bank));
  const linkedL = new Set(d.links.flatMap((l) => l.ledger));
  const free = () => f.bank.every((id) => !linkedB.has(id) && d.bank.some((b) => b.id === id && !b.oldMoney)) && !f.ledger.some((l) => linkedL.has(l) || (f.action === 'bank.reject' && d.waiting.includes(l)) || d.ledger.find((x) => x.id === l)?.voided !== false);
  const done = new Set(d.months.filter((m) => m.finishedAt).map((m) => m.month));
  // Ended matches go back over anything the matcher did since, but not over a match made by hand.
  const canPutBack = () => !(f.months ?? []).some((m) => done.has(m)) && (f.replaced ?? []).every((old) =>
    old.bank.every((id) => d.bank.some((b) => b.id === id && !b.oldMoney))
    && old.ledger.every((id) => { const l = d.ledger.find((x) => x.id === id); return !!l && !l.voided && inBank(l.account); })
    && total(d.bank.filter((b) => old.bank.includes(b.id))) === total(d.ledger.filter((l) => old.ledger.includes(l.id)))
    && !d.links.some((k) => k.id !== f.link && (k.how === 'hand' || k.bank.some((id) => done.has(d.bank.find((b) => b.id === id)?.date.slice(0, 7) ?? ''))) && (k.bank.some((id) => old.bank.includes(id)) || k.ledger.some((id) => old.ledger.includes(id)))));
  switch (f.action) {
    case 'bank.link':
      return d.links.some((l) => l.id === f.link) && canPutBack();
    case 'bank.add_entry':
    case 'bank.use_bank_amount':
      return d.links.some((l) => l.id === f.link);
    case 'bank.unlink':
      return f.replaced ? canPutBack() : free();
    case 'bank.reject':
      return free();
    case 'bank.wait':
      return f.transaction !== null && d.waiting.includes(f.transaction) && !linkedL.has(f.transaction);
    case 'bank.old_money':
      return d.bank.some((b) => f.bank.includes(b.id) && b.oldMoney);
    case 'bank.void_entry':
      return d.ledger.some((l) => l.id === f.transaction && l.voided);
    default:
      return false;
  }
}

const viewRow = (type: RowType, bank: DataBank[], ledger: DataLedger[], over: Partial<ViewRow> = {}): ViewRow => ({
  key: bank[0] ? `b${bank[0].id}` : `l${ledger[0].id}`,
  type, bank, ledger, lead: '', rest: '', share: 0, fix: null, pairWith: null, duplicate: false,
  owner: ledger.find((l) => l.owner)?.owner ?? null, canBeOldMoney: false, back: null, backTo: null, ...over
});

export function buildMonth(d: ReconData, month: string): MonthView | null {
  const m = d.months.find((x) => x.month === month);
  if (!m) return null;
  const s = reconState(d);
  const c = coverage(d, month);
  const all = d.months.map((x) => x.month).sort();
  const i = all.indexOf(month);
  const prev = i > 0 ? all[i - 1] : null;
  const d0 = firstBankDate(s) ?? `${month}-01`;
  const inMonth = (date: string) => date.startsWith(month) && date <= c.through;
  const bankBy = new Map(d.bank.map((b) => [b.id, b]));
  const ledgerBy = new Map(d.ledger.map((l) => [l.id, l]));
  const pos = at(s, c);
  const prevCover = prev ? coverage(d, prev) : null;
  const before = prevCover ? cents(at(s, prevCover).unexplained) : 0;
  const unexplained = c.missing ? null : (cents(pos.unexplained) - before) / 100;

  const open = openRows(s, c.through);
  const openBank = (open.bank as DataBank[]).filter((b) => b.date.startsWith(month));
  const openLedger = (open.ledger as DataLedger[]).filter((l) => l.date.startsWith(month));
  const inner = innerTransfers(d);
  const innerIds = new Set(inner.flat().map((l) => l.id));

  const fixes = d.fixes.filter((f) => (f.months ?? [f.month]).includes(month) && canUndo(d, f)).map((f): DataFix => {
    if (f.action !== 'bank.link' || !f.replaced?.length) return f;
    const [b, l] = [f.bank.map((id) => bankBy.get(id)!), f.ledger.map((id) => ledgerBy.get(id)!)];
    const left: Item[] = f.replaced.flatMap((k) => [...k.bank.filter((id) => !f.bank.includes(id)).map((id) => bankBy.get(id)!), ...k.ledger.filter((id) => !f.ledger.includes(id)).map((id) => ledgerBy.get(id)!)]);
    return { ...f, what: `${itemNames(b)}${l.length ? ` with ${itemNames(l)}` : ''}${left.length ? `, instead of ${itemNames(left)}` : ''}` };
  });
  const fixFor = (r: { bank: DataBank[]; ledger: DataLedger[] }) =>
    fixes.find((f) => (f.link !== null && d.links.some((k) => k.id === f.link && k.bank.includes(r.bank[0]?.id))) || (f.action === 'bank.wait' && r.ledger.some((l) => l.id === f.transaction)) || (f.action === 'bank.void_entry' && r.ledger.some((l) => l.id === f.transaction)) || (f.action === 'bank.old_money' && r.bank.some((b) => f.bank.includes(b.id)))) ?? null;
  const rows: ViewRow[] = [];
  const add = (type: RowType, bank: DataBank[], ledger: DataLedger[], over: Partial<ViewRow> = {}) => {
    const row = viewRow(type, bank, ledger, over);
    row.fix = fixFor(row);
    rows.push(row);
  };

  const changed = changes(d, m, openLedger);
  const changedBy = new Map(changed.map((x) => [x.id, x]));
  const usedB = new Set<number>();
  const usedL = new Set<number>();

  // An entry changed after the month was reconciled stands out, whether or not the month has been reopened.
  for (const x of changed) {
    const l = ledgerBy.get(x.id);
    if (!l) continue;
    const bank = x.bank.map((id) => bankBy.get(id)).filter((b): b is DataBank => !!b);
    const link = d.links.find((k) => k.ledger.includes(x.id));
    if (!m.finishedAt && link) continue; // Sorted out again since.
    if (!m.finishedAt && !bank.length) continue; // It wasn't matched, so once reopened it's an ordinary row again.
    if (bank.some((b) => usedB.has(b.id))) continue; // One row per match; the next change in it shows once this one is settled.
    if (!m.finishedAt && bank.some((b) => s.rejected.has(`${b.id}:${l.id}`))) continue; // Said to be two different payments.
    if (!m.finishedAt && x.back === 'restore' && !bank.some((b) => openBank.includes(b))) continue;
    const mates = link ? link.ledger.map((id) => ledgerBy.get(id)).filter((r): r is DataLedger => !!r) : [l];
    const reads = [...new Set([l, ...mates])];
    bank.forEach((b) => usedB.add(b.id));
    reads.forEach((r) => usedL.add(r.id));
    // Once the bank has shown a match in full, a later ledger date is only timing.
    const settled = !!link && bank.every((b) => b.date <= c.through);
    const live = reads.filter((r) => !r.voided && inBank(r.account) && (settled || r.date <= c.through));
    add('changed', bank, reads, {
      lead: 'Changed since reconciled.', rest: reads.length > 1 ? x.text.replace(/^It /, `“${entryName(l)}” `) : x.text, back: x.back, backTo: x.backTo,
      share: (total(bank.filter((b) => b.date <= c.through)) - total(live)) / 100
    });
  }

  for (const k of d.links) {
    const bank = k.bank.map((id) => bankBy.get(id)!).filter(Boolean);
    const ledger = k.ledger.map((id) => ledgerBy.get(id)!).filter(Boolean);
    if (bank.some((b) => usedB.has(b.id))) continue;
    if (bank.some((b) => inMonth(b.date))) add(k.move ? 'move' : 'match', bank, ledger);
    else {
      const early = ledger.filter((l) => inMonth(l.date));
      const cleared = bank.map((b) => b.date).sort()[0];
      if (early.length && cleared > c.through) add('waiting', [], early, { lead: 'Waiting for the bank.', rest: `It reached the bank ${fmtDate(cleared)}.` });
    }
  }
  for (const b of d.bank) if (b.oldMoney && inMonth(b.date)) add('old', [b], []);
  for (const g of inner) if (g.some((l) => l.date >= d0 && inMonth(l.date))) add('match', [], g, { lead: 'A transfer that cancels out.' });

  const freeB = openBank.filter((b) => !usedB.has(b.id));
  const freeL = openLedger.filter((l) => !usedL.has(l.id) && !(m.finishedAt && changedBy.has(l.id)));
  for (const { b, l, why } of nearPairs(freeB, freeL, s.rejected)) {
    usedB.add(b.id);
    usedL.add(l.id);
    const gap = Math.abs(cents(b.amount) - cents(l.amount)) / 100;
    add('amount', [b], [l], {
      lead: `Amounts differ by ${money(gap)}.`,
      rest: why === 'transposed' ? 'Two digits look swapped in the ledger.' : why === 'sign' ? 'The ledger has it going the other way.' : 'The rest of the entry looks the same.',
      share: (cents(b.amount) - cents(l.amount)) / 100
    });
  }

  const savedEnding = (a: AllyAccount) => {
    // A paired move names the other account on each half.
    for (const k of d.links) if (k.move) for (const id of k.bank) { const b = bankBy.get(id); if (b && b.account === other(a)) return ending(b); }
    return null;
  };
  const oldOpen = s.oldMoneyClosed === null;
  for (const b of freeB) {
    if (usedB.has(b.id)) continue;
    const base = { share: b.amount };
    if (isTransfer(b)) {
      if (c.missing === other(b.account) && ending(b) !== null && ending(b) === savedEnding(c.missing)) {
        add('half', [b], []);
        continue;
      }
      const twin = freeB.find((o) => o.account !== b.account && !usedB.has(o.id) && isTransfer(o) && cents(o.amount) === -cents(b.amount) && Math.abs(daysBetween(o.date, b.date)) <= 5);
      if (twin) add('bank', [b], [], { ...base, lead: 'Looks like a transfer.', rest: `It matches ${signedMoney(twin.amount)} in ${accountName(twin.account)}.`, pairWith: twin.id });
      else add('bank', [b], [], { ...base, lead: 'Half of a transfer.', rest: c.missing ? `The other half may be in the ${other(b.account)} file, which isn’t in yet.` : `The other half isn’t in your ${other(b.account)} rows.`, canBeOldMoney: b.amount > 0 && oldOpen });
      continue;
    }
    add('bank', [b], [], {
      ...base,
      lead: 'Not in the ledger.',
      rest: isInterest(b) ? 'Looks like bank interest.' : 'Money moved at the bank, and the ledger has no entry for it.',
      canBeOldMoney: b.amount > 0 && oldOpen && !isInterest(b) && channelOf(b.description) === null
    });
  }
  const matchedIds = new Set(d.links.flatMap((k) => k.ledger));
  for (const l of freeL) {
    if (usedL.has(l.id)) continue;
    const duplicate = !l.owner && !!l.memo && d.ledger.some((o) => o.id !== l.id && matchedIds.has(o.id) && o.memo === l.memo && cents(o.amount) === cents(l.amount) && Math.abs(daysBetween(o.date, l.date)) <= 14);
    add('ledger', [], [l], {
      share: -l.amount,
      duplicate,
      lead: 'Not at the bank.',
      rest: duplicate ? `Looks entered twice: the other “${l.memo}” already matches.`
        : l.method === 'check' && l.amount < 0 ? 'A recent check that may not have been cashed yet.'
        : 'Nothing at the bank matches this entry.'
    });
  }
  for (const id of d.waiting) {
    const l = ledgerBy.get(id);
    if (!l || l.voided || !inBank(l.account) || innerIds.has(id) || matchedIds.has(id) || l.date > c.through) continue;
    add('waiting', [], [l], { lead: 'Waiting for the bank.', rest: l.date.startsWith(month) ? 'It carries into later months until the bank shows it.' : `Carried from ${monthName(l.date.slice(0, 7))}.` });
  }
  for (const f of fixes) {
    const l = f.action === 'bank.void_entry' ? ledgerBy.get(f.transaction ?? -1) : undefined;
    if (l && !rows.some((r) => r.ledger.some((x) => x.id === l.id))) add('void', [], [l]);
  }
  const dateOf = (r: ViewRow) => (r.bank[0] ?? r.ledger[0]).date;
  rows.sort((a, b) => (dateOf(a) < dateOf(b) ? -1 : dateOf(a) > dateOf(b) ? 1 : a.key < b.key ? -1 : 1));

  const drifted = m.finishedAt && m.difference !== null && unexplained !== null && !changed.length && cents(unexplained) !== cents(m.difference) ? { from: m.difference, to: unexplained } : null;
  const short = c.accounts.filter((a) => cents(a.addsUpTo) !== cents(a.end)).map((a) => a.account);
  const waitingCount = rows.filter((r) => r.type === 'waiting').length;
  const accepted = s.oldMoneyClosed && month >= s.oldMoneyClosed.month ? s.oldMoneyClosed.accepted : 0;
  const closer = d.months.find((x) => x.oldMoneyClosed) ?? null;
  const lastWithOld = d.bank.filter((b) => b.oldMoney).map((b) => b.date.slice(0, 7)).sort().at(-1) ?? null;
  // A later month already has more of it, so "has it all arrived?" is answered: not by this month.
  const oldMoneyLater = lastWithOld !== null && lastWithOld > month;
  const owes = cents(pos.stillToCome) !== 0;
  const previousMonths = d.months.filter((x) => x.month < month).map((x) => x.month).sort().filter((x) => cents(ownOf(d, s, x) ?? 0) !== 0);
  const todo = rows.filter((r) => TO_SORT.includes(r.type));
  const earlierOpen = d.months.map((x) => x.month).sort().find((x) => x < month && !d.months.find((y) => y.month === x)!.finishedAt);

  let problem: MonthView['problem'] = null;
  if (!m.finishedAt) {
    if (c.missing) problem = { text: `upload the ${c.missing} file first.`, row: null };
    else if (earlierOpen) problem = { text: `finish ${monthName(earlierOpen)} first.`, row: null };
    else if (short.length) problem = { text: `some ${short[0]} rows may be missing.`, row: null };
    else if (todo.length || cents(unexplained ?? 0) !== 0) {
      problem = { text: `${todo.length ? `${todo.length} ${todo.length === 1 ? 'row' : 'rows'} to sort out, ` : ''}${money(Math.abs(unexplained ?? 0))} unexplained.`, row: todo[0]?.key ?? null, canClose: true };
    } else if (i > 0 && oldOpen && owes && !m.oldMoneyMore && !oldMoneyLater) problem = { text: 'say whether all the money from the old account has arrived.', row: null, old: true };
  }

  return {
    month,
    name: monthName(month),
    through: c.through,
    partial: c.through < lastDayOf(month),
    missing: c.missing,
    accounts: c.accounts,
    short,
    bankRowCount: d.bank.filter((b) => b.date.startsWith(month)).length,
    heldBack: d.bank.filter((b) => b.date.startsWith(month) && b.date > c.through).length,
    note: m.note,
    finishedAt: m.finishedAt,
    closeReason: m.closeReason,
    changed: !!m.finishedAt && (changed.length > 0 || drifted !== null),
    drifted,
    sum: c.missing ? null : {
      ledger: pos.ledger, waiting: pos.waiting, waitingCount, early: pos.early,
      previous: before / 100, previousMonths,
      stillToCome: pos.stillToCome, remainder: pos.remainder, accepted,
      expected: (cents(pos.bank) - cents(unexplained ?? 0)) / 100, bank: pos.bank
    },
    unexplained,
    rows,
    fixes,
    old: {
      closed: closer?.month ?? null, more: m.oldMoneyMore, reason: closer?.oldMoneyReason ?? null, firstDay: d0,
      canClose: !m.finishedAt && oldOpen && (lastWithOld !== null || owes) && !oldMoneyLater,
      canReopen: closer?.month === month && !m.finishedAt
    },
    earlier: i === 0 ? (s.ledger as DataLedger[]).filter((l) => l.date < d0 && daysBetween(l.date, d0) <= 90 && !matchedIds.has(l.id) && !s.waiting.has(l.id)) : [],
    elsewhere: elsewhereOf(d, s, month, d0),
    matched: matchedNear(d, month),
    problem,
    previousMonth: prev,
    nextMonth: all[i + 1] ?? null
  };
}

/** Two months either way is as far as a check or a deposit is likely to wander. */
const NEARBY_DAYS = 62;
const isNear = (date: string, month: string) => daysBetween(date, `${month}-01`) <= NEARBY_DAYS && daysBetween(lastDayOf(month), date) <= NEARBY_DAYS;
function matchedNear(d: ReconData, month: string): Matched[] {
  const done = new Set(d.months.filter((m) => m.finishedAt).map((m) => m.month));
  const bankBy = new Map(d.bank.map((b) => [b.id, b]));
  const ledgerBy = new Map(d.ledger.map((l) => [l.id, l]));
  return d.links.flatMap((k): Matched[] => {
    const bank = k.bank.flatMap((id) => bankBy.get(id) ?? []);
    const ledger = k.ledger.flatMap((id) => ledgerBy.get(id) ?? []);
    if (!bank.length || bank.some((b) => done.has(b.date.slice(0, 7))) || ![...bank, ...ledger].some((x) => isNear(x.date, month))) return [];
    return [{ link: k.id, row: viewRow(k.move ? 'move' : 'match', bank, ledger) }];
  }).sort((a, b) => (a.row.bank[0].date < b.row.bank[0].date ? -1 : a.row.bank[0].date > b.row.bank[0].date ? 1 : a.link - b.link));
}
function elsewhereOf(d: ReconData, s: ReconState, month: string, d0: string): MonthView['elsewhere'] {
  const near = (date: string) => !date.startsWith(month) && isNear(date, month);
  const open = openRows(s, '9999-12-31');
  const done = new Set(d.months.filter((m) => m.finishedAt).map((m) => m.month));
  const linked = new Set(d.links.flatMap((k) => k.ledger));
  const early = (s.ledger as DataLedger[]).filter((l) => !linked.has(l.id) && (l.date < d0 || s.waiting.has(l.id)));
  return {
    bank: (open.bank as DataBank[]).filter((b) => near(b.date) && !done.has(b.date.slice(0, 7))),
    ledger: [...new Set([...(open.ledger as DataLedger[]), ...early])].filter((l) => near(l.date)).sort((a, b) => (a.date < b.date ? -1 : 1))
  };
}

function ownOf(d: ReconData, s: ReconState, month: string): number | null {
  const c = coverage(d, month);
  if (c.missing) return null;
  const prev = d.months.map((x) => x.month).filter((x) => x < month).sort().at(-1);
  const p = prev ? coverage(d, prev) : null;
  return (cents(at(s, c).unexplained) - (p ? cents(at(s, p).unexplained) : 0)) / 100;
}

/* -------------------------------------------------------------------- list */

export type MonthStatus = 'none' | 'missing' | 'todo' | 'unexplained' | 'ready' | 'done' | 'changed' | 'closed';
export interface ListRow {
  month: string;
  status: MonthStatus;
  label: string;
  bank: number | null;
  unexplained: number | null;
}

/** Every month from the first saved one to the last, newest first; one with no file at all says so. */
export function buildList(d: ReconData): ListRow[] {
  const have = d.months.map((m) => m.month).sort();
  const out: ListRow[] = [];
  for (let k = have[0]; k && k <= have[have.length - 1]; k = nextMonth(k)) {
    const v = buildMonth(d, k);
    if (!v) {
      out.unshift({ month: k, status: 'none', label: 'No statement uploaded', bank: null, unexplained: null });
      continue;
    }
    const n = v.rows.filter((r) => TO_SORT.includes(r.type)).length;
    const [status, label]: [MonthStatus, string] = v.missing ? ['missing', `${accountName(v.missing)} file missing`]
      : v.changed ? ['changed', 'Changed since reconciled']
      : v.finishedAt ? (v.closeReason ? ['closed', 'Closed with a difference'] : ['done', 'Reconciled'])
      : n ? ['todo', `${n} to sort out`]
      : cents(v.unexplained ?? 0) !== 0 || v.short.length ? ['unexplained', 'Not explained yet']
      : ['ready', 'Ready to finish'];
    out.unshift({ month: k, status, label, bank: v.sum?.bank ?? null, unexplained: v.unexplained });
  }
  return out;
}

/** What a finished month is later compared with. */
export function snapshotOf(d: ReconData, month: string): Snapshot {
  const v = buildMonth(d, month)!;
  const entry = (l: DataLedger): SnapshotEntry => ({ id: l.id, amount: l.amount, date: l.date, account: l.account });
  const inMonth = new Set(d.bank.filter((b) => b.date.startsWith(month) && b.date <= v.through).map((b) => b.id));
  return {
    matches: d.links.filter((k) => !k.move && k.bank.some((b) => inMonth.has(b))).map((k) => ({ bank: [...k.bank], ledger: k.ledger.map((id) => entry(d.ledger.find((l) => l.id === id)!)) })),
    waiting: v.rows.filter((r) => r.type === 'waiting').flatMap((r) => r.ledger.map((l) => l.id)),
    open: v.rows.filter((r) => ['amount', 'ledger', 'changed'].includes(r.type)).flatMap((r) => r.ledger.filter((l) => !l.voided).map(entry))
  };
}
