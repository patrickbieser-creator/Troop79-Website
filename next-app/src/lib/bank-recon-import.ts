/**
 * Bank reconciliation: turning uploaded Ally files into what bank_import saves
 * (Plans/Bank-Reconciliation.md, "Upload"). Pure functions; the server action
 * runs them again on the files themselves when it saves, so nothing the browser
 * worked out is trusted.
 */
import { BankCsvError } from './bank-statement';
import { monthBalances, type AllyAccount, type AllyRow } from './bank-ally';
import { autoMatch, type ReconBank } from './bank-recon';
import { lastDayOf, nextMonth, reconState, type ReconData } from './bank-recon-month';
import { fmtDate } from './format-date';

const cents = (n: number) => Math.round(n * 100);

export interface ImportFile {
  account: AllyAccount;
  rows: readonly AllyRow[];
  runsThrough: string;
  endBalance: number;
  /** Before the account's first row. Only asked for on its first upload; nothing entered means zero. */
  startBalance: number | null;
}
export interface ImportPayload {
  account: AllyAccount;
  rows: { date: string; time: string; amount: number; description: string; type: string; check_number: string | null; fingerprint: string }[];
  months: { month: string; account: AllyAccount; start: number; end: number; through: string }[];
}

/** `saved` holds the account's rows already in the database, so balances are worked back over every row, old and new. */
export function planImport(d: ReconData, files: readonly ImportFile[], saved: Record<AllyAccount, readonly AllyRow[]>): ImportPayload[] {
  if (new Set(files.map((f) => f.account)).size !== files.length) throw new BankCsvError('Both files are set to the same account. Choose one of each.');
  const firsts = [...files.flatMap((f) => f.rows.map((r) => r.date.slice(0, 7))), ...d.months.map((m) => m.month)].sort();
  return files.map((f) => {
    const have = new Set(saved[f.account].map((r) => r.fingerprint));
    const union = [...saved[f.account], ...f.rows.filter((r) => !have.has(r.fingerprint))];
    const upTo = union.filter((r) => r.date <= f.runsThrough);
    if (f.rows.some((r) => r.date > f.runsThrough)) {
      throw new BankCsvError(`The ${f.account} file has transactions after ${fmtDate(f.runsThrough)}. Check the "File runs through" date.`);
    }
    const old = d.balances.filter((b) => b.account === f.account);
    const finished = (month: string) => !!d.months.find((m) => m.month === month)?.finishedAt;
    const fresh = new Set(f.rows.filter((r) => !have.has(r.fingerprint)).map((r) => r.date.slice(0, 7)));
    const kept = (month: string, through: string) => old.find((b) => b.month === month && (finished(month) || b.through > through || (b.through === through && !fresh.has(month))));
    /** A month already saved keeps its ending balance, but starts where the one before it now ends. */
    const restart = (b: (typeof old)[number], start: number) => (finished(b.month) || cents(b.start) === cents(start) ? [] : [{ ...b, start }]);
    let previous: number | null = null;
    const months: ImportPayload['months'] = monthBalances(upTo, { endBalance: f.endBalance, runsThrough: f.runsThrough }, firsts[0]).flatMap((m) => {
      const keep = kept(m.month, m.through);
      const start = previous ?? old.find((b) => b.month === m.month)?.start ?? f.startBalance ?? 0;
      previous = keep ? keep.end : m.end;
      return keep ? restart(keep, start) : [{ month: m.month, account: f.account, start, end: m.end, through: m.through }];
    });
    const last = f.runsThrough.slice(0, 7);
    const after = f.runsThrough === lastDayOf(last) ? old.find((b) => b.month === nextMonth(last)) : undefined;
    if (after && previous !== null) months.push(...restart(after, previous));
    return {
      account: f.account,
      months,
      rows: f.rows.map((r) => ({ date: r.date, time: r.time, amount: r.amount, description: r.description, type: r.type, check_number: r.checkNumber, fingerprint: r.fingerprint }))
    };
  });
}

/** Fewer than 1 in 5 matching the ledger means this is probably somebody else's account. */
const LOOKS_WRONG = 0.2;
const ENOUGH_ROWS = 10;

/** Why these files look like the wrong account, or null. Moves and interest say nothing either way, so they aren't counted. */
export function wrongAccount(d: ReconData, files: readonly { account: AllyAccount; rows: readonly AllyRow[] }[]): string | null {
  let id = -1;
  const added: (ReconBank & { fingerprint: string })[] = files.flatMap((f) =>
    f.rows.map((r) => ({ id: id--, account: f.account, date: r.date, time: r.time, amount: r.amount, description: r.description, checkNumber: r.checkNumber, oldMoney: false, fingerprint: r.fingerprint }))
  );
  const s = reconState(d);
  const links = autoMatch({ ...s, bank: added, links: [], waiting: new Set(), rejected: new Set() });
  const moved = new Set(links.filter((l) => l.move).flatMap((l) => l.bank));
  const matched = new Set(links.filter((l) => !l.move).flatMap((l) => l.bank));
  const counted = added.filter((r) => !moved.has(r.id) && !/^Internet transfer|\binterest\b/i.test(r.description));
  const hits = counted.filter((r) => matched.has(r.id)).length;
  if (counted.length < ENOUGH_ROWS || hits / counted.length >= LOOKS_WRONG) return null;
  return `Only ${hits} of ${counted.length} transactions match the ledger. Check that these files are from the troop’s accounts.`;
}

/** What the rows alone come to: the balance they imply when the account started at zero. */
export const rowsTotal = (rows: readonly { amount: number }[]) => rows.reduce((n, r) => n + cents(r.amount), 0) / 100;
