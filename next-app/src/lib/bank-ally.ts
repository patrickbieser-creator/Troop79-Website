/**
 * Ally transaction exports, for bank reconciliation
 * (Plans/Bank-Reconciliation.md). The troop has two Ally accounts, checking
 * and savings, that the ledger treats as one checking account.
 *
 * Ally's CSV has no balance column and never says which account it is, so this
 * module also works out which file is which and rebuilds month balances from
 * the one balance the treasurer types in.
 *
 * Pure functions, no I/O. Cents arithmetic throughout.
 */

import { splitCsvLine } from './csv-line';
import { BankCsvError, type BankRow, type ParsedStatement } from './bank-statement';

export type AllyAccount = 'checking' | 'savings';

export interface AllyRow extends BankRow {
  /** HH:MM:SS as Ally prints it. Both halves of a move share it exactly. */
  time: string;
  /** Ally's own Deposit / Withdrawal. */
  type: string;
  /** Stable across downloads: the same transaction in a later file has the same one. */
  fingerprint: string;
}

export interface AllyStatement extends ParsedStatement {
  rows: AllyRow[];
}

const cents = (n: number) => Math.round(n * 100);
const COLUMNS = ['Date', 'Time', 'Amount', 'Type', 'Description'] as const;

function isRealDate(iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** Parse Ally's "transactions.csv". Throws BankCsvError for a wrong or unreadable file. */
export function parseAllyCsv(text: string): AllyStatement {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((value, i) => ({ value, no: i + 1 }))
    .filter((l) => l.value.trim() !== '');
  if (lines.length === 0) throw new BankCsvError('The file is empty.');
  const header = splitCsvLine(lines[0].value).map((h) => h.trim());
  const [iDate, iTime, iAmount, iType, iDesc] = COLUMNS.map((name) => header.indexOf(name));
  const missing = COLUMNS.filter((name) => !header.includes(name));
  if (missing.length) {
    throw new BankCsvError(`This doesn't look like an Ally transaction file. Missing: ${missing.join(', ')}.`);
  }

  const read = lines.slice(1).map(({ value, no }) => {
    const f = splitCsvLine(value).map((x) => x.trim());
    const [date, time, rawAmount] = [f[iDate] ?? '', f[iTime] ?? '', f[iAmount] ?? ''];
    if (!isRealDate(date) || !/^\d{2}:\d{2}:\d{2}$/.test(time) || !/^[+-]?\d+(\.\d{1,2})?$/.test(rawAmount)) {
      throw new BankCsvError(`Line ${no}: couldn't read the date, time or amount.`);
    }
    const description = f[iDesc] ?? '';
    return {
      date,
      time,
      amount: cents(Number(rawAmount)) / 100,
      balance: null,
      description,
      type: f[iType] ?? '',
      checkNumber: /^Check Paid #(\d+)/i.exec(description)?.[1] ?? null,
      memo: null
    };
  });
  // A $0.00 row moves no money, so there is nothing to compare.
  const parsed = read.filter((r) => r.amount !== 0);
  if (parsed.length === 0) throw new BankCsvError('The file has no transactions. Download a longer date range, back to one you’ve uploaded before.');

  // Ally lists newest first; reversing before a stable sort keeps ties in posting order.
  parsed.reverse().sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : a.date + a.time > b.date + b.time ? 1 : 0));
  const seen = new Map<string, number>();
  const rows: AllyRow[] = parsed.map((r) => {
    const key = `${r.date}T${r.time}|${cents(r.amount)}|${r.description}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return { ...r, fingerprint: `${key}|${n}` };
  });

  return {
    rows,
    pendingCount: 0,
    firstDate: rows[0].date,
    lastDate: rows[rows.length - 1].date,
    openingBalance: null,
    closingBalance: null,
    chainConsistent: false
  };
}

/** The kind of account a transfer row says is on the OTHER end; Ally calls checking "Spending". */
function otherEnd(r: AllyRow): AllyAccount | null {
  const m = /^Internet transfer (?:to|from) (Savings|Spending) account\b/i.exec(r.description);
  return m ? (m[1].toLowerCase() === 'savings' ? 'savings' : 'checking') : null;
}

export interface MovePair<T extends AllyRow = AllyRow> {
  a: T;
  b: T;
}

/**
 * Money moved between the two accounts: same second, opposite amounts, both
 * worded as transfers. A transfer to anyone else's Ally account reads the same
 * but has no partner here, so it stays an ordinary bank row.
 */
export function pairMoves<T extends AllyRow>(a: readonly T[], b: readonly T[], allowed: (x: T, y: T) => boolean = () => true): MovePair<T>[] {
  const used = new Set<number>();
  const out: MovePair<T>[] = [];
  for (const x of a) {
    if (!otherEnd(x)) continue;
    const i = b.findIndex(
      (y, k) => !used.has(k) && otherEnd(y) && y.date === x.date && y.time === x.time && cents(y.amount) === -cents(x.amount) && allowed(x, y)
    );
    if (i === -1) continue;
    used.add(i);
    out.push({ a: x, b: b[i] });
  }
  return out;
}

const OTHER: Record<AllyAccount, AllyAccount> = { checking: 'savings', savings: 'checking' };

/**
 * Which account each uploaded file is, or null where nothing settles it (the
 * treasurer is then asked). Evidence: rows already saved, or a move the two
 * files share. One known file says nothing about the other on its own: both
 * could be downloads of the same account.
 */
export function identifyAccounts(
  files: readonly (readonly AllyRow[])[],
  saved?: Record<AllyAccount, ReadonlySet<string>>
): (AllyAccount | null)[] {
  const out: (AllyAccount | null)[] = files.map((rows) => {
    if (!saved) return null;
    const hits = (account: AllyAccount) => rows.filter((r) => saved[account].has(r.fingerprint)).length;
    const [c, s] = [hits('checking'), hits('savings')];
    return c === s ? null : c > s ? 'checking' : 'savings';
  });
  if (files.length !== 2) return out;
  const pair = pairMoves(files[0], files[1])[0];
  if (!out[0] && !out[1]) {
    // Each half names the other account, so the first file is the one the second names.
    const [first, second] = pair ? [otherEnd(pair.b), otherEnd(pair.a)] : [null, null];
    return first && second && first !== second ? [first, second] : out;
  }
  if (!out[0] && pair) out[0] = OTHER[out[1]!];
  if (!out[1] && pair) out[1] = OTHER[out[0]!];
  return out[0] && out[0] === out[1] ? [null, null] : out;
}

export interface MonthBalance {
  /** YYYY-MM */
  month: string;
  start: number;
  end: number;
  /** Last day this account's rows are known to cover. */
  through: string;
}

const nextMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};
const lastDay = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

/**
 * One account's balance for each month it covers, worked back from the balance
 * on the day the file runs through. If rows are missing or the balance was
 * mistyped, the first `start` won't be the balance the account really had.
 */
export function monthBalances(
  rows: readonly AllyRow[],
  { endBalance, runsThrough }: { endBalance: number; runsThrough: string },
  /** Start here when that's earlier than the first row: a quiet account still has a balance in the other one's months. */
  firstMonth?: string
): MonthBalance[] {
  const dates = rows.map((r) => r.date).sort();
  if (dates.length === 0 && !firstMonth) return [];
  if (dates.length && dates[dates.length - 1] > runsThrough) {
    throw new BankCsvError('The file has transactions after the date you gave. Check the "File runs through" date.');
  }
  const months: string[] = [];
  const from = [dates[0]?.slice(0, 7), firstMonth].filter((x): x is string => !!x).sort()[0];
  for (let m = from; m <= runsThrough.slice(0, 7); m = nextMonth(m)) months.push(m);
  let end = cents(endBalance);
  return months
    .reverse()
    .map((month) => {
      const moved = rows.filter((r) => r.date.startsWith(month)).reduce((n, r) => n + cents(r.amount), 0);
      const start = end - moved;
      const full = lastDay(month);
      const out = { month, start: start / 100, end: end / 100, through: runsThrough < full ? runsThrough : full };
      end = start;
      return out;
    })
    .reverse();
}
