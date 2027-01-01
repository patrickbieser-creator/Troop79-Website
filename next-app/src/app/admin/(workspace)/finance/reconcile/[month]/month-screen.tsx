'use client';

/**
 * One month of bank reconciliation (approved design: prototypes/bank-reconciliation, version 6).
 *
 *   To sort out   one open row at a time, bank beside ledger, with the list of them on the left (default)
 *   All rows      the whole month side by side; a reconciled month opens on its differences, matching runs folded
 *   Find a match  the side-by-side view with ticks, and a bar that says whether the two sides agree. Rows that are already
 *                 matched can be ticked too: their match ends when the new one is made (change-match.html, version 7)
 *
 * What to show comes from lib/bank-recon-month; every button is one call to applyFixAction or finishMonthAction, after
 * which the server sends the month back and the next open row takes focus.
 */
import { startTransition, useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Bucket } from '@/lib/buckets';
import type { TransactionKindRow } from '@/lib/finance';
import { accountName, effectOf, entryName, inBank, money, monthName, searchText, signedMoney, TO_SORT, type DataFix, type MonthView, type ViewRow } from '@/lib/bank-recon-month';
import { fmtDate } from '@/lib/format-date';
import { ActionsMenu } from '../../../_components/actions-menu';
import { Badge } from '../../../_components/badge';
import { Notice } from '../../../_components/notice';
import { PageTitle } from '../../../_components/page-title';
import { SearchField } from '../../../_components/search-field';
import { SegmentedControl } from '../../../_components/segmented-control';
import { Button } from '../../../../_components/button';
import { applyFixAction, finishMonthAction, type Fix, type ReconResult } from '../actions';
import { StatementDialog } from '../statement-dialog';
import { UploadButton } from '../upload-dialog';
import { MonthDialog, type DialogState } from './month-dialogs';
import { DiffRow, Folded, rowDate, RowCell } from './rows';
import styles from '../reconcile.module.css';

const LOST = 'That didn’t save. Try again.';
const zero = (n: number | null) => n === null || Math.round(n * 100) === 0;
const cents = (rows: readonly { amount: number }[]) => rows.reduce((n, r) => n + Math.round(r.amount * 100), 0);
const nameOf = (r: ViewRow) => r.bank[0]?.description ?? (r.ledger[0] ? entryName(r.ledger[0]) : 'Ledger entry');
const PROBLEM_TYPE: Partial<Record<ViewRow['type'], string>> = { amount: 'Amounts differ', bank: 'Not in the ledger', ledger: 'Not at the bank', changed: 'Changed since reconciled' };

interface Props {
  view: MonthView;
  canManage: boolean;
  buckets: readonly Bucket[];
  kinds: readonly TransactionKindRow[];
}

export function MonthScreen({ view: v, canManage, buckets, kinds }: Props) {
  const router = useRouter();
  const done = v.finishedAt !== null;
  const todo = v.rows.filter((r) => TO_SORT.includes(r.type));
  const [mode, setMode] = useState<'todo' | 'all'>('todo');
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  // Ledger entries whose details are open beside their bank rows.
  const [detailed, setDetailed] = useState<ReadonlySet<number>>(new Set());
  const [pick, setPick] = useState<{ from: string; change: number | null; bank: ReadonlySet<number>; ledger: ReadonlySet<number> } | null>(null);
  const [search, setSearch] = useState('');
  const [why, setWhy] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ key: string; text: string } | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  // The same words on screen, until the next thing is pressed.
  const [shown, setShown] = useState('');
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [statement, setStatement] = useState(false);
  const [, start] = useTransition();
  const busy = saving !== null;

  // Focus moves once the new rows are on the page, not when the button was pressed.
  const [wanted, setWanted] = useState<Wanted | null>(null);
  const handled = useRef<Wanted | null>(null);
  const focus = (id: string) => setWanted({ id });
  useEffect(() => {
    if (!wanted || busy) return;
    // Once per request, and again only if the refreshed rows took the focused element away.
    if (handled.current === wanted && document.activeElement !== document.body) return;
    handled.current = wanted;
    (wanted.el?.isConnected ? wanted.el : document.getElementById(wanted.id) ?? document.getElementById('sort-card') ?? document.getElementById('month-status') ?? document.getElementById('month-bar'))?.focus();
  }, [wanted, busy, v]);

  const queue = !done && mode === 'todo' && !pick;
  const index = Math.min(at, Math.max(0, todo.length - 1));
  const row = todo[index];
  const go = (i: number) => {
    setAt(i);
    setRowError(null);
    setShown('');
    setSaid(`${i + 1} of ${todo.length}, ${nameOf(todo[i])}`);
  };

  /** One change. `key` names the row (or bar) that shows Saving… and any error. */
  function run(key: string, call: () => Promise<ReconResult>, after: { say: string; focus?: string; then?: () => void }) {
    const pressed = document.activeElement as HTMLElement | null;
    setSaving(key);
    setShown('');
    setRowError(null);
    setWhy(null);
    start(async () => {
      let res: ReconResult;
      try {
        res = await call();
      } catch {
        res = { ok: false, error: LOST };
      }
      // In the transition, so the buttons stay off until the new rows are on the page and nothing can be pressed twice.
      startTransition(() => {
        setSaving(null);
        if (!res.ok) {
          setRowError({ key, text: res.error });
          // The pressed button was off while saving, which drops focus.
          setWanted({ id: `row-${key}`, el: pressed });
          if (/Reload the page|Someone else/.test(res.error)) router.refresh();
          return;
        }
        setSaid(after.say);
        setShown(after.say);
        setDialog(null);
        after.then?.();
        focus(after.focus ?? 'sort-card');
      });
    });
  }
  const fix = (key: string, f: Fix, say: string, focusOn = queue ? 'sort-card' : `row-${key}`, then?: () => void) => run(key, () => applyFixAction(f), { say, focus: focusOn, then });
  const undo = (key: string, f: DataFix) => {
    const back = [...f.bank.map((id) => `b${id}`), ...f.ledger.map((id) => `l${id}`), ...(f.transaction ? [`l${f.transaction}`] : [])];
    run(key, () => applyFixAction({ op: 'undo', fixId: f.id }), { say: 'Undone.', then: () => setBringBack(back) });
  };
  // Undo brings its row back as the current one, wherever it lands in the list.
  const [bringBack, setBringBack] = useState<string[] | null>(null);
  if (bringBack) {
    const i = todo.findIndex((r) => bringBack.includes(r.key) || r.ledger.some((l) => bringBack.includes(`l${l.id}`)));
    if (i >= 0 || !busy) {
      if (i >= 0) setAt(i);
      setBringBack(null);
    }
  }

  /* ---------------------------------------------------------- finishing */
  function finish() {
    if (v.problem) {
      setWhy(`Can’t finish yet: ${v.problem.text}`);
      if (v.problem.row) {
        setAt(0);
        focus(mode === 'todo' ? 'sort-card' : `row-${v.problem.row}`);
      }
      return;
    }
    setWhy(null);
    setDialog({ kind: 'finish' });
  }
  function menu(action: string) {
    setWhy(null);
    setRowError(null);
    if (action === 'edit') setDialog({ kind: 'edit' });
    if (action === 'earlier') setDialog({ kind: 'earlier' });
    if (action === 'delete') setDialog({ kind: 'delete' });
    if (action === 'close') {
      if (v.problem && !v.problem.canClose) setWhy(`Can’t close yet: ${v.problem.text}`);
      else if (!v.problem) setWhy('There’s no difference to close with. Use Mark reconciled.');
      else setDialog({ kind: 'close' });
    }
  }

  /* --------------------------------------------------------- find a match */
  /** `change`: the match being changed, whose rows start ticked. */
  const startPick = (r: ViewRow, change: number | null = null) => {
    setSearch('');
    setShown('');
    setRowError(null);
    setWhy(null);
    setPick({ from: r.key, change, bank: new Set(r.bank.map((b) => b.id)), ledger: new Set(r.ledger.map((l) => l.id)) });
    focus(`pick-${r.bank[0] ? `b${r.bank[0].id}` : `l${r.ledger[0].id}`}`);
  };
  const stopPick = () => {
    const from = pick?.from;
    setPick(null);
    setWhy(null);
    setRowError(null);
    focus(mode === 'todo' ? 'sort-card' : `row-${from}`);
  };
  const toggle = (side: 'bank' | 'ledger', id: number) => {
    if (!pick) return;
    const next = new Set(pick[side]);
    if (!next.delete(id)) next.add(id);
    const p = { ...pick, [side]: next };
    setPick(p);
    setWhy(null);
    setRowError(null);
    setSaid(effectOf(v.matched, p.bank, p.ledger).says);
  };
  const inMatch = { bank: new Set(v.matched.flatMap((m) => m.row.bank.map((b) => b.id))), ledger: new Set(v.matched.flatMap((m) => m.row.ledger.map((l) => l.id))) };
  const pickable = v.rows.filter((r) => ['amount', 'bank', 'ledger', 'changed'].includes(r.type) || (r.type === 'waiting' && !r.rest.startsWith('It reached')))
    // A changed entry's bank row may have been matched to something else since. It's listed with that match, so only the entry is free.
    .flatMap((r) => (r.bank.some((b) => inMatch.bank.has(b.id)) ? r.ledger.filter((l) => !l.voided && !inMatch.ledger.has(l.id)).map((l) => loose({ ledger: l })) : [r]));
  const pickBank = [...pickable.flatMap((r) => r.bank), ...v.elsewhere.bank, ...v.matched.flatMap((m) => m.row.bank)].filter((b) => pick?.bank.has(b.id));
  const pickLedger = [...new Map([...pickable.flatMap((r) => r.ledger), ...v.elsewhere.ledger, ...v.matched.flatMap((m) => m.row.ledger)].map((l) => [l.id, l])).values()].filter((l) => pick?.ledger.has(l.id));
  const effect = effectOf(v.matched, new Set(pickBank.map((b) => b.id)), new Set(pickLedger.map((l) => l.id)));
  const cancels = pickBank.length > 1 && pickLedger.length === 0 && cents(pickBank) === 0;
  const isTransfer = cancels && new Set(pickBank.map((b) => b.account)).size > 1;
  function match() {
    const gap = Math.abs(cents(pickBank) - cents(pickLedger)) / 100;
    if (!cancels && (!pickBank.length || !pickLedger.length)) return setWhy('Can’t match yet: choose rows on each side, or bank rows that add up to $0.00.');
    if (gap !== 0) return setWhy(`Can’t match yet: the two sides differ by ${money(gap)}.`);
    const f: Fix = { op: 'link', bank: pickBank.map((b) => b.id), ledger: pickLedger.map((l) => l.id), ...(effect.ended.length && { replace: effect.ended.map((m) => m.link) }) };
    fix('pick', f, effect.ended.length ? 'Match changed.' : isTransfer ? 'Matched as a transfer.' : cancels ? 'Matched. They cancel out.' : 'Matched by hand.', savedRow(), () => setPick(null));
  }
  // In All rows the new match is there to land on, under its first bank row.
  const savedRow = () => (mode === 'todo' ? 'sort-card' : `row-b${Math.min(...pickBank.map((b) => b.id))}`);
  const unmatch = () => fix('pick', { op: 'unlink', bankRowId: pickBank[0].id }, 'Unmatched. Undo is under Sorted out.', savedRow(), () => setPick(null));

  /* -------------------------------------------------------------- buttons */
  /** The ways to sort a row out, the likeliest first. */
  function actionsFor(r: ViewRow): RowAction[] {
    if (!canManage) return [];
    const b = r.bank[0];
    const l = r.ledger[0];
    const out: RowAction[] = [];
    const btn = (key: string, text: string, on: () => void) => out.push({ key, text, on });
    const next = (say: string) => (queue ? `${say} Undo is under Sorted out.` : `${say} You can undo it on the row.`);

    if (r.type === 'changed') {
      const text = r.back === 'wait' ? 'Wait for the bank again…' : r.back === 'amount' ? `Change it back to ${money(r.backTo!)}…` : r.back === 'restore' ? 'Restore entry…' : r.back === 'void' ? 'Void it…' : 'Change it back…';
      if (!r.owner || r.back === 'wait') btn('back', text, () => setDialog({ kind: 'back', row: r }));
      // Reopened: the change may be the right one, so the row can be sorted out the usual ways too.
      if (!done && !l.voided && inBank(l.account)) btn('split', 'These are two different payments', () => fix(r.key, { op: 'reject', bankRowId: b.id, transactionId: l.id }, 'Now two separate rows. Undo is under Sorted out.'));
      else if (!done && r.bank.length === 1) btn('add', 'Add to ledger…', () => setDialog({ kind: 'add', row: r }));
    } else if (r.type === 'amount') {
      if (!r.owner) btn('use', `Change ledger to ${money(b.amount)}`, () => fix(r.key, { op: 'use_bank_amount', bankRowId: b.id, transactionId: l.id }, next(`Ledger changed from ${money(l.amount)} to ${money(b.amount)}.`)));
      btn('split', 'These are two different payments', () => fix(r.key, { op: 'reject', bankRowId: b.id, transactionId: l.id }, 'Now two separate rows. Undo is under Sorted out.'));
      if (r.owner) btn('find', 'Find a match', () => startPick(r));
    } else if (r.type === 'bank') {
      if (r.pairWith !== null) btn('pair', 'Match as a transfer', () => fix(r.key, { op: 'link', bank: [b.id, r.pairWith!], ledger: [] }, next('Matched as a transfer.')));
      else if (r.lead.startsWith('Half')) {
        btn('find', 'Find a match', () => startPick(r));
        btn('add', 'Add to ledger…', () => setDialog({ kind: 'add', row: r }));
      } else {
        btn('add', 'Add to ledger…', () => setDialog({ kind: 'add', row: r }));
        btn('find', 'Find a match', () => startPick(r));
      }
      if (r.canBeOldMoney) btn('old', 'Mark as from the old account', () => fix(r.key, { op: 'old_money', bankRowId: b.id }, next('Marked as money from the old account.')));
    } else if (r.type === 'ledger') {
      const wait = () => btn('wait', 'Wait for the bank', () => fix(r.key, { op: 'wait', month: v.month, transactionId: l.id }, next('Waiting for the bank.')));
      const drop = (t: string) => btn('void', t, () => setDialog({ kind: 'void', row: r }));
      if (r.duplicate) { drop('Void the duplicate…'); wait(); } else { wait(); if (!r.owner) drop('Void…'); }
      btn('find', 'Find a match', () => startPick(r));
    } else if (r.type === 'waiting' && !r.fix && !r.rest.startsWith('It reached')) {
      btn('find', 'Find a match', () => startPick(r));
      if (!r.owner) btn('void', 'Void…', () => setDialog({ kind: 'void', row: r }));
    }
    return out;
  }
  const errorFor = (key: string) => rowError?.key === key && !dialog && <p className={styles.rowError} role="alert">{rowError.text}</p>;
  const say = (r: ViewRow) => <><strong>{r.lead}</strong> {r.rest}{r.owner && r.type !== 'waiting' && r.back !== 'wait' ? ` This entry belongs to ${r.owner}. Change it there.` : ''}</>;

  /* ----------------------------------------------------------------- rows */
  const isPlain = (r: ViewRow) => ['match', 'move', 'old'].includes(r.type) && !(r.fix && !done);
  const details = {
    open: detailed,
    toggle: (id: number) => setDetailed((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; })
  };
  const everyEntry = [...v.rows.flatMap((r) => r.ledger), ...v.elsewhere.ledger, ...v.matched.flatMap((m) => m.row.ledger)].map((l) => l.id);
  const allDetailed = everyEntry.every((id) => detailed.has(id));
  function diff() {
    if (pick) {
      const near = [...v.elsewhere.bank, ...v.elsewhere.ledger.filter((l) => !pickable.some((r) => r.ledger.some((x) => x.id === l.id)))];
      const ticks = { bank: pick.bank, ledger: pick.ledger, toggle, disabled: busy };
      const q = search.trim().toLowerCase();
      const ticked = (r: ViewRow) => r.bank.some((b) => pick.bank.has(b.id)) || r.ledger.some((l) => pick.ledger.has(l.id));
      const found = (r: ViewRow) => !q || searchText(r).includes(q);
      const keep = (r: ViewRow) => found(r) || ticked(r);
      const free = pickable.filter(keep);
      const others = near.map((x) => ('kind' in x ? loose({ ledger: x }) : loose({ bank: x }))).filter(keep);
      const mine = v.matched.filter((m) => m.link === pick.change);
      const taken = v.matched.filter((m) => m.link !== pick.change && keep(m.row));
      const more = [...free, ...others, ...taken.map((m) => m.row)].some((r) => !ticked(r));
      const block = (r: ViewRow, link?: number) => <DiffRow key={r.key} row={r} pick={ticks} details={details} ends={!effect.whole && effect.ended.some((m) => m.link === link)} />;
      return (
        <>
          {mine.length > 0 && <h2 className={styles.otherMonths}>The match you’re changing</h2>}
          {mine.map((m) => block(m.row, m.link))}
          {free.length > 0 && <h2 className={styles.otherMonths}>Not matched yet</h2>}
          {free.map((r) => block(r))}
          {others.length > 0 && <h2 className={styles.otherMonths}>From other months</h2>}
          {others.map((r) => block(r))}
          {taken.length > 0 && <h2 className={styles.otherMonths}>Already matched</h2>}
          {taken.map((m) => block(m.row, m.link))}
          {q && !more && <p className={styles.noHits}>No other rows match that search. Reconciled months aren’t listed.</p>}
        </>
      );
    }
    const out: React.ReactNode[] = [];
    for (let i = 0; i < v.rows.length; i += 1) {
      const r = v.rows[i];
      if (isPlain(r) && mode === 'todo') {
        let j = i;
        while (j < v.rows.length && isPlain(v.rows[j])) j += 1;
        const run_ = v.rows.slice(i, j);
        const id = `fold-${r.key}`;
        out.push(
          <Folded key={id} rows={run_} open={open.has(id)} onToggle={() => setOpen((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; })}>
            {run_.map(full)}
          </Folded>
        );
        i = j - 1;
      } else out.push(full(r));
    }
    return out;
  }
  function full(r: ViewRow) {
    const match = canManage && !done && (r.type === 'match' || r.type === 'move') ? v.matched.find((m) => m.row.bank.some((b) => b.id === r.bank[0]?.id)) : undefined;
    return (
      <DiffRow
        key={r.key} row={r} missing={v.missing} finished={done} details={details}
        onChange={match && (() => startPick(match.row, match.link))}
        busy={busy}
      >
        {(TO_SORT.includes(r.type) || r.type === 'waiting' || (r.fix && !done)) && (
          <div className={styles.act}>
            <p>{r.fix && r.type !== 'waiting' ? `${r.fix.summary}.` : say(r)}</p>
            {(!done || r.type === 'changed') && <RowButtons list={actionsFor(r)} busy={busy} saving={saving === r.key} lead={r.type === 'waiting' ? 'quiet' : 'secondary'} />}
            {r.fix && canManage && !done && <Button variant="quiet" disabled={busy} onClick={() => undo(r.key, r.fix!)}>{saving === r.key ? 'Saving…' : 'Undo'}</Button>}
            {errorFor(r.key)}
          </div>
        )}
      </DiffRow>
    );
  }

  // Someone else sorted the row out first, so there's no row left to show the message on.
  const orphan = rowError && !dialog && !['pick', 'old', 'dialog'].includes(rowError.key) && !v.rows.some((r) => r.key === rowError.key) && !v.fixes.some((f) => `f${f.id}` === rowError.key);

  const s = v.sum;
  const n = todo.length;
  const ready = !n && !v.missing && zero(v.unexplained);
  const sorted = v.fixes.length > 0 && !done && !pick && (
    <section className={styles.sorted} aria-label="Sorted out">
      <h2>Sorted out</h2>
      {v.fixes.map((f) => (
        <div key={f.id} className={styles.act}>
          <p><strong>{f.what ? f.summary : f.title}.</strong> {f.what ?? f.summary}.</p>
          {canManage && <Button variant="quiet" disabled={busy} aria-label={`Undo: ${f.what ? `${f.summary}, ${f.what}` : f.title}`} onClick={() => undo(`f${f.id}`, f)}>{saving === `f${f.id}` ? 'Saving…' : 'Undo'}</Button>}
          {errorFor(`f${f.id}`)}
        </div>
      ))}
    </section>
  );

  return (
    <>
      <PageTitle
        back={{ label: 'Bank reconciliation', href: '/admin/finance/reconcile' }}
        title={v.name}
        sub={
          <>
            Ally {v.missing ? `${v.accounts[0].account} only` : 'checking and savings'}{v.partial ? `, through ${fmtDate(v.through)}` : ''} · {v.bankRowCount} bank {v.bankRowCount === 1 ? 'row' : 'rows'}
            {done && <>{' '}· <Badge variant={v.closeReason ? 'warning' : 'success'}>{v.closeReason ? 'Closed with a difference' : 'Reconciled'} {fmtDate(v.finishedAt!)}</Badge></>}
          </>
        }
      >
        <span className={styles.tap}><Button onClick={() => setStatement(true)}>View statement</Button></span>
      </PageTitle>
      <p className={styles.sr} role="status" aria-live="polite">{said}</p>

      {orphan && <Notice>{rowError!.text}</Notice>}
      {v.changed && (
        <Notice>
          <strong>The ledger changed after this month was reconciled.</strong>{' '}
          {v.drifted ? `It came to ${money(Math.abs(v.drifted.from))} unexplained then, and ${money(Math.abs(v.drifted.to))} now. Nothing in this month changed, so look at entries from before ${fmtDate(v.old.firstDay)}.` : 'The entry is marked below.'}
        </Notice>
      )}
      {v.missing && (
        <Notice variant="warning">
          <strong>The {v.missing} file is missing.</strong> The balances can’t be compared until both accounts are in. You can sort out rows meanwhile.
          {canManage && <>{' '}<span className={styles.tap}><UploadButton variant="quiet" label={`Upload the ${v.missing} file`} /></span></>}
        </Notice>
      )}
      {v.short.map((a) => {
        const x = v.accounts.find((y) => y.account === a)!;
        return <Notice key={a} variant="warning"><strong>Some {a} rows may be missing.</strong> The rows add up to {money(x.addsUpTo)}, but the ending balance is {money(x.end)}. Upload the full month, or correct the balance.</Notice>;
      })}
      {v.heldBack > 0 && <Notice variant="info">{v.heldBack} {v.heldBack === 1 ? 'row' : 'rows'} after {fmtDate(v.through)} won’t count until you upload a newer file for the other account.</Notice>}
      {v.closeReason && <Notice variant="info"><strong>Why it was closed:</strong> {v.closeReason}</Notice>}
      {v.note && <Notice variant="info"><strong>Note:</strong> {v.note}</Notice>}
      <OldAccount v={v} canManage={canManage} busy={busy} saving={saving} error={errorFor('old')}
        onDone={() => setDialog({ kind: 'old' })}
        onMore={() => fix('old', { op: 'old_money_done', month: v.month, state: 'more', accepted: 0, reason: '' }, 'Noted. More is still coming from the old account.', 'month-status')}
        onOpen={() => fix('old', { op: 'old_money_done', month: v.month, state: 'open', accepted: 0, reason: '' }, 'Undone.', 'month-status')} />

      {s && (
        <div className={styles.band}>
          <dl>
            <dt>Ledger balance</dt><dd>{money(s.ledger)}</dd>
            {!zero(s.waiting) && <><dt>Waiting for the bank{s.waitingCount ? ` (${s.waitingCount})` : ''}</dt><dd>{signedMoney(-s.waiting)}</dd></>}
            {!zero(s.early) && <><dt>At the bank now, entered in the ledger under a later date</dt><dd>{signedMoney(s.early)}</dd></>}
            {!zero(s.stillToCome) && <><dt>Still to come from the old account</dt><dd>{signedMoney(-s.stillToCome)}</dd></>}
            {!zero(s.accepted) && <><dt>Old account difference you accepted</dt><dd>{signedMoney(s.accepted)}</dd></>}
            {!zero(s.previous) && (
              <><dt>Left over from earlier months {s.previousMonths.map((m) => <Link key={m} href={`/admin/finance/reconcile/${m}`}>{monthName(m)}</Link>)}</dt><dd>{signedMoney(s.previous)}</dd></>
            )}
            <dt className={styles.total}>The bank should have</dt><dd className={styles.total}>{money(s.expected)}</dd>
            <dt>The bank has<small>{v.accounts.map((a) => `${accountName(a.account)} ${money(a.asOf)}`).join(' + ')}</small></dt><dd>{money(s.bank)}</dd>
          </dl>
          <div className={zero(v.unexplained) ? `${styles.result} ${styles.resultZero}` : styles.result}>
            <span>{zero(v.unexplained) ? 'Nothing unexplained' : 'Unexplained difference'}</span>
            <strong>{money(Math.abs(v.unexplained ?? 0))}</strong>
            {!zero(v.unexplained) && <span>The bank has {v.unexplained! > 0 ? 'more' : 'less'} than expected</span>}
          </div>
        </div>
      )}

      <div id="month-bar" tabIndex={-1} className={styles.bar}>
        {pick && <strong>Tick the rows that belong together.</strong>}
        {canManage && !pick && (done
          ? <Button disabled={busy} onClick={() => setDialog({ kind: 'reopen' })}>Reopen month…</Button>
          : <Button variant={ready && !v.problem ? 'primary' : 'secondary'} disabled={busy} onClick={finish}>Mark reconciled</Button>)}
        {!done && !pick && <span id="month-status" tabIndex={-1}>{n ? <><strong>{n}</strong> to sort out</> : ready ? 'Everything is explained' : 'No rows to sort out'}</span>}
        {shown && <span className={styles.said} aria-hidden="true">{shown}</span>}
        <span className={styles.spacer} />
        {(mode === 'all' || pick) && everyEntry.length > 0 && <Button variant="quiet" onClick={() => setDetailed(new Set(allDetailed ? [] : everyEntry))}>{allDetailed ? 'Hide all ledger details' : 'Show all ledger details'}</Button>}
        {!pick && (
          <SegmentedControl name="rows-shown" label="Rows to show" value={mode} onChange={setMode}
            options={[{ value: 'todo', label: done ? 'Differences' : 'To sort out' }, { value: 'all', label: 'All rows' }]} />
        )}
        {pick && <SearchField value={search} onChange={setSearch} label="Search rows" placeholder="Search by name, amount or date…" />}
        {canManage && !pick && (
          <ActionsMenu ariaLabel="More actions" placeholder="More actions…" disabled={busy} onAction={menu}
            options={done ? [{ value: 'edit', label: 'Edit note…' }] : [
              { value: 'edit', label: 'Edit balances and note…' },
              ...(v.earlier.length ? [{ value: 'earlier', label: `Entries from before ${fmtDate(v.old.firstDay)}…` }] : []),
              { value: 'close', label: 'Close with a difference…' },
              { value: 'delete', label: 'Delete statement…' }
            ]} />
        )}
        {why && !pick && <span className={styles.why} role="alert">{why}</span>}
      </div>

      {queue ? (
        n === 0 ? (
          <div id="sort-card" tabIndex={-1} className={styles.empty}>
            <h2>{ready ? 'Every difference is explained' : 'No rows to sort out'}</h2>
            {ready ? <p>{canManage ? `Mark ${v.name} reconciled when you’re ready.` : `${v.name} is ready to be marked reconciled.`}</p>
              : v.missing ? <p>Upload the {v.missing} file to compare the balances.</p>
              : <><p>{money(Math.abs(v.unexplained ?? 0))} is still unexplained.</p><Button onClick={() => setMode('all')}>Show all rows</Button></>}
          </div>
        ) : (
          <div className={styles.queue}>
            <div className={styles.queueList} role="group" aria-label="Rows to sort out">
              {todo.map((r, i) => (
                <button key={r.key} type="button" aria-current={i === index} onClick={() => go(i)}>
                  <span><strong>{nameOf(r)}</strong>{!v.missing && <strong className={styles.nowrap}>{signedMoney(r.share)}</strong>}</span>
                  <small>{fmtDate(rowDate(r), { year: false })} · {PROBLEM_TYPE[r.type]}</small>
                </button>
              ))}
              {!v.missing && <p><span>Unexplained</span><strong>{signedMoney(v.unexplained ?? 0)}</strong></p>}
            </div>
            <section id="sort-card" tabIndex={-1} className={styles.sortCard} aria-label={`Row ${index + 1} of ${n} to sort out`}>
              <div className={styles.sortHead}>
                <span>{index + 1} of {n} to sort out</span>
                {n > 1 && (
                  <span>
                    <Button onClick={() => go((index + n - 1) % n)}>Previous</Button>{' '}
                    <Button onClick={() => go((index + 1) % n)}>Next</Button>
                  </span>
                )}
              </div>
              <div className={styles.two}><RowCell row={row} side="bank" /><RowCell row={row} side="ledger" /></div>
              <p>{say(row)}{!v.missing && <span className={styles.quiet}> Accounts for {signedMoney(row.share)} of the difference.</span>}</p>
              <div className={styles.buttons}><RowButtons list={actionsFor(row)} busy={busy} saving={saving === row.key} lead="primary" /></div>
              {errorFor(row.key)}
            </section>
          </div>
        )
      ) : (
        <>
          <div className={styles.diff}>
            <div className={styles.cols} aria-hidden="true"><span>Bank</span><span /><span>Ledger</span></div>
            {diff()}
          </div>
          {pick && (
            <div className={styles.tray} role="group" aria-label="Rows you ticked">
              {cancels ? <span>{pickBank.map((b) => `${accountName(b.account)} ${signedMoney(b.amount)}`).join(', ')}. They cancel out, so no ledger entry is needed.</span> : (
                <>
                  <span>Bank <strong>{money(cents(pickBank) / 100)}</strong></span>
                  <span>Ledger <strong>{money(cents(pickLedger) / 100)}</strong></span>
                  <span>Difference <strong>{money(Math.abs(cents(pickBank) - cents(pickLedger)) / 100)}</strong></span>
                </>
              )}
              <span className={styles.spacer} />
              {effect.whole
                ? <Button disabled={busy} onClick={unmatch}>{saving === 'pick' ? 'Saving…' : 'Unmatch'}</Button>
                : <Button variant="primary" disabled={busy} onClick={match}>{saving === 'pick' ? 'Saving…' : 'Match these'}</Button>}
              <Button disabled={busy} onClick={stopPick}>Cancel</Button>
              {effect.says && <p>{effect.says}</p>}
              {(why || rowError?.key === 'pick') && <span className={styles.why} role="alert">{why ?? rowError!.text}</span>}
            </div>
          )}
        </>
      )}
      {sorted}

      {dialog && (
        <MonthDialog
          state={dialog} view={v} buckets={buckets} kinds={kinds} busy={busy} error={rowError?.key === 'dialog' ? rowError.text : null}
          onClose={() => { setDialog(null); setRowError(null); }}
          onFix={(f, words) => run('dialog', () => applyFixAction(f), {
            say: words,
            focus: ['reopen', 'edit_month'].includes(f.op) || done ? 'month-status' : 'sort-card',
            then: f.op === 'delete_month' ? () => router.push('/admin/finance/reconcile') : undefined
          })}
          onFinish={(reason, coversMonth) => run('dialog', () => finishMonthAction({ month: v.month, reason, coversMonth }), { say: `${v.name} is reconciled.`, focus: 'month-status' })}
        />
      )}
      {statement && <StatementDialog month={v.month} onClose={() => setStatement(false)} />}
    </>
  );
}

/** Where focus goes next: this element if it's still on the page, otherwise the one with this id. */
interface Wanted {
  id: string;
  el?: HTMLElement | null;
}
interface RowAction {
  key: string;
  text: string;
  on: () => void;
}
function RowButtons({ list, busy, saving, lead }: { list: RowAction[]; busy: boolean; saving: boolean; lead: 'primary' | 'secondary' | 'quiet' }) {
  return list.map((a, i) => (
    <Button key={a.key} variant={i === 0 ? lead : 'quiet'} disabled={busy} onClick={a.on}>{i === 0 && saving ? 'Saving…' : a.text}</Button>
  ));
}

const loose = ({ bank, ledger }: { bank?: ViewRow['bank'][number]; ledger?: ViewRow['ledger'][number] }): ViewRow => ({
  key: bank ? `b${bank.id}` : `l${ledger!.id}`, type: bank ? 'bank' : 'ledger', bank: bank ? [bank] : [], ledger: ledger ? [ledger] : [], lead: '', rest: '', share: 0,
  fix: null, pairWith: null, duplicate: false, owner: null, canBeOldMoney: false, back: null, backTo: null
});

function OldAccount({ v, canManage, busy, saving, error, onDone, onMore, onOpen }: {
  v: MonthView; canManage: boolean; busy: boolean; saving: string | null; error: React.ReactNode; onDone: () => void; onMore: () => void; onOpen: () => void;
}) {
  const label = (t: string) => (saving === 'old' ? 'Saving…' : t);
  if (v.old.canReopen) {
    return (
      <Notice variant="info">
        <strong>All the money from the old account is in.</strong>{v.old.reason ? ` ${v.old.reason}` : ''}
        {canManage && <>{' '}<span className={styles.tap}><Button variant="quiet" disabled={busy} onClick={onOpen}>{label('Undo')}</Button></span></>}
        {error}
      </Notice>
    );
  }
  if (!v.old.canClose || !v.sum || !canManage) return null;
  const left = v.sum.stillToCome;
  return (
    <Notice variant="info">
      <strong>Money from the old account.</strong>{' '}
      {zero(left) ? 'All of it has arrived.' : left > 0 ? `${money(left)} the ledger had before ${fmtDate(v.old.firstDay)} hasn’t shown up at Ally yet. On each deposit that moved it over, choose Mark as from the old account.` : `${money(-left)} more has arrived than the ledger had.`}
      {v.old.more && ' You said more is still coming.'}{' '}
      <span className={styles.tap}>
        <Button variant="quiet" disabled={busy} onClick={onDone}>That’s all the money from the old account…</Button>
        {!v.old.more && v.previousMonth && !zero(left) && <Button variant="quiet" disabled={busy} onClick={onMore}>{label('More is still coming')}</Button>}
      </span>
      {error}
    </Notice>
  );
}
