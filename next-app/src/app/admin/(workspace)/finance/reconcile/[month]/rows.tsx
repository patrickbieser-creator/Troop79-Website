'use client';

/** The pieces a bank-against-ledger row is drawn from: the big card's two halves, the side-by-side row, a folded run. */
import { Fragment, type ReactNode } from 'react';
import Link from 'next/link';
import { accountName, entryName, itemNames, money, type DataBank, type DataLedger, type ViewRow } from '@/lib/bank-recon-month';
import type { AllyAccount } from '@/lib/bank-ally';
import { ACCOUNT_LABEL, TRANSACTION_METHOD_LABEL } from '@/lib/finance';
import { fmtDate, fmtDateTime } from '@/lib/format-date';
import { Button } from '../../../../_components/button';
import styles from '../reconcile.module.css';

export const rowDate = (r: ViewRow) => (r.bank[0] ?? r.ledger[0]).date;
const day = (iso: string) => fmtDate(iso, { year: false });
const sum = (rows: readonly { amount: number }[]) => rows.reduce((n, r) => n + Math.round(r.amount * 100), 0) / 100;

/** The amount with the digits that differ from the other side marked. */
function Amount({ n, against }: { n: number; against?: number }) {
  const text = money(n);
  if (against === undefined) return <>{text}</>;
  const o = money(against);
  return <>{[...text].map((ch, i) => (ch === o[i] ? ch : <mark key={i}>{ch}</mark>))}</>;
}

/** That one entry in the Financial Ledger, where its memo, kind and bucket are edited. */
export const ledgerHref = (l: DataLedger) => {
  const a = Math.abs(l.amount).toFixed(2);
  return `/admin/finance?dateFrom=${l.date}&dateTo=${l.date}&amountMin=${a}&amountMax=${a}`;
};
function EntryLink({ l }: { l: DataLedger }) {
  return <Link href={ledgerHref(l)} aria-label={`Open ledger entry ${l.id}`}>#{l.id}</Link>;
}

/** Everything the ledger has on an entry that isn't already beside it. Empty fields are left out. */
function EntryDetails({ l, id, named }: { l: DataLedger; id?: string; named?: boolean }) {
  const d = l.detail;
  const labelled = (labels: Record<string, string>, key: string) => labels[key] ?? key;
  const facts: [string, string | false | null | undefined][] = [
    ['Entry', named && `#${l.id}, ${money(l.amount)}`],
    ['Person', d?.who],
    ['Event', d?.event],
    ['Memo', l.memo],
    ['Kind', l.kindLabel],
    ['Method', l.method && labelled(TRANSACTION_METHOD_LABEL, l.method)],
    ['Bucket', d?.bucket],
    ['Account', labelled(ACCOUNT_LABEL, l.account)],
    ['Part of', !d?.event && l.owner],
    ['Dated', fmtDate(l.date)],
    ['Entered', d && `${fmtDateTime(d.enteredAt)}${d.enteredBy ? ` by ${d.enteredBy}` : ''}`],
    ['Voided', d?.voidedAt && `${fmtDateTime(d.voidedAt)}${d.voidReason ? `, ${d.voidReason}` : ''}`]
  ];
  return <dl id={id} className={styles.facts}>{facts.map(([name, value]) => value && <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

/** One half of the one-at-a-time card. */
export function RowCell({ row, side }: { row: ViewRow; side: 'bank' | 'ledger' }) {
  const b = row.bank[0];
  const l = row.ledger[0];
  const x = side === 'bank' ? b : l;
  const y = side === 'bank' ? l : b;
  if (!x) {
    return <div className={`${styles.slab} ${styles.slabNone}`}><small>{side === 'bank' ? 'Bank' : 'Ledger'}</small><strong>Nothing</strong>{side === 'bank' ? 'Not at the bank' : 'Not in the ledger'}</div>;
  }
  const list = side === 'bank' ? row.bank : row.ledger;
  const total = sum(list);
  return (
    <div className={styles.slab}>
      <small>{side === 'bank' ? `Bank, ${accountName(b.account)}, ${day(x.date)}` : <>Ledger, {day(x.date)} · <EntryLink l={l} /></>}</small>
      <strong className={side === 'ledger' && l.voided ? styles.struck : undefined}><Amount n={total} against={y ? sum(side === 'bank' ? row.ledger : row.bank) : undefined} /></strong>
      {side === 'bank' ? b.description : `${entryName(l)}${row.ledger.length > 1 ? ` and ${row.ledger.length - 1} more` : ''}`}
      {side === 'ledger' && row.ledger.map((e) => <EntryDetails key={e.id} l={e} named={row.ledger.length > 1} />)}
    </div>
  );
}

const SIGN: Record<ViewRow['type'], [string, string]> = {
  match: ['=', 'matches'], move: ['⇄', 'moved between accounts'], old: ['=', 'from the old account'], amount: ['≠', 'differs from'], changed: ['≠', 'differs from'],
  half: ['…', 'waiting for the other file'], bank: ['+', 'missing from'], ledger: ['−', 'not at'], waiting: ['…', 'waiting for the bank'], void: ['×', 'voided']
};

interface Details {
  open: ReadonlySet<number>;
  toggle: (id: number) => void;
}
interface Pick {
  bank: ReadonlySet<number>;
  ledger: ReadonlySet<number>;
  toggle: (side: 'bank' | 'ledger', id: number) => void;
  disabled: boolean;
}

function Lines({ list, side, mates = [], against, pick, details, extra, monthFrom }: { list: (DataBank | DataLedger)[]; side: 'bank' | 'ledger'; mates?: (DataBank | DataLedger)[]; against?: number; pick?: Pick; details?: Details; extra?: ReactNode; monthFrom?: string }) {
  return (
    <div className={styles.lines}>
      <span className={styles.sideName}>{side === 'bank' ? 'Bank' : 'Ledger'}</span>
      {list.map((x, i) => {
        const l = side === 'ledger' ? (x as DataLedger) : null;
        const text = l ? entryName(l) : (x as DataBank).description;
        const struck = l?.voided ? styles.struck : undefined;
        const shown = !!l && !!details?.open.has(l.id);
        const Tag = pick ? 'label' : 'div';
        return (
          <Fragment key={x.id}>
          <Tag className={pick ? `${styles.line} ${styles.linePick}` : styles.line}>
            {pick && <input id={`pick-${side === 'bank' ? 'b' : 'l'}${x.id}`} type="checkbox" checked={pick[side].has(x.id)} disabled={pick.disabled} aria-label={`Select ${text}, ${day(x.date)}, ${money(x.amount)}${mates.some((m) => m !== x) ? `, matched to ${itemNames(mates.filter((m) => m !== x))}` : ''}`} onChange={() => pick.toggle(side, x.id)} />}
            <span className={styles.lineDay}>{day(x.date)}</span>
            <span className={styles.lineText}>
              <span className={struck}>{text}</span>
              <small>{l ? <>{pick ? `#${l.id}` : <EntryLink l={l} />}{[entryName(l) !== l.kindLabel && l.kindLabel, l.memo && l.detail?.who, (l.memo || !l.detail?.who) && l.detail?.event, monthFrom && l.date < monthFrom && 'carried from an earlier month'].filter(Boolean).map((t) => ` · ${t}`).join('')}</> : accountName((x as DataBank).account)}{' '}<span className={styles.lineActions}>{l && details && <span className={styles.tap}><Button variant="quiet" aria-expanded={shown} aria-controls={shown ? `entry-${l.id}` : undefined} aria-label={`${shown ? 'Hide details' : 'Details'} of ledger entry ${l.id}`} onClick={() => details.toggle(l.id)}>{shown ? 'Hide details' : 'Details'}</Button></span>}{i === list.length - 1 && extra}</span></small>
            </span>
            <span className={`${styles.lineAmount} ${struck ?? ''}`}><Amount n={x.amount} against={list.length === 1 ? against : undefined} /></span>
          </Tag>
          {l && shown && <EntryDetails l={l} id={`entry-${l.id}`} />}
          </Fragment>
        );
      })}
      {list.length > 1 && <div className={`${styles.line} ${styles.lineTotal}`}><span /><span>{list.length} {side === 'bank' ? 'rows' : 'entries'} add up to</span><span className={styles.lineAmount}>{money(sum(list))}</span></div>}
    </div>
  );
}
const Blank = ({ side, children }: { side: 'Bank' | 'Ledger'; children: ReactNode }) => <div className={styles.hole}><span className={styles.sideName}>{side}</span><span>{children}</span></div>;

export function DiffRow({ row: r, pick, details, missing, finished = false, busy, ends = false, onChange, children }: {
  row: ViewRow; pick?: Pick; details?: Details; missing?: AllyAccount | null; finished?: boolean; busy?: boolean;
  /** While ticking: matching the ticked rows would end this match. */
  ends?: boolean; onChange?: () => void; children?: ReactNode;
}) {
  const [sign, words] = SIGN[r.type];
  const pairOff = r.type === 'amount' || r.type === 'changed';
  const both = r.bank.length > 0 && r.ledger.length > 0;
  const change = onChange && <>{' '}<span className={styles.tap}><Button variant="quiet" disabled={busy} aria-label={`Change match of ${r.bank[0].description}, ${day(r.bank[0].date)}, ${money(r.bank[0].amount)}`} onClick={onChange}>Change match</Button></span></>;
  const taken = !!pick && (r.type === 'match' || r.type === 'move');
  const tone = ends ? styles.toneWait : pick ? '' : ['amount', 'changed', 'bank', 'ledger'].includes(r.type) ? styles.toneBad : ['half', 'waiting'].includes(r.type) ? styles.toneWait : r.fix && !finished ? styles.toneFixed : '';
  return (
    <section id={`row-${r.key}`} tabIndex={-1} className={`${styles.block} ${tone}`}>
      <div className={styles.pair}>
        {r.bank.length ? <Lines list={r.bank} side="bank" mates={taken ? (r.type === 'move' ? r.bank : r.ledger) : undefined} pick={pick} against={pairOff && r.ledger.length === 1 ? r.ledger[0].amount : undefined} />
          : <Blank side="Bank">{r.type === 'void' ? 'Voided' : r.type === 'waiting' ? 'Waiting for the bank' : r.type === 'match' ? 'Cancels out in the ledger' : 'Not at the bank'}</Blank>}
        <div className={both ? styles.mid : `${styles.mid} ${styles.midOne}`}><span aria-hidden="true">{sign}</span><span className={styles.midWords}>{words}</span></div>
        {r.ledger.length ? <Lines list={r.ledger} side="ledger" mates={taken ? r.bank : undefined} pick={pick} details={details} against={pairOff && r.bank.length ? sum(r.bank) : undefined} extra={r.type === 'match' ? change : undefined} monthFrom={r.type === 'match' && r.bank.length ? `${r.bank[0].date.slice(0, 7)}-01` : undefined} />
          : <Blank side="Ledger">{r.type === 'move' ? <>{new Set(r.bank.map((b) => b.account)).size > 1 ? 'Moved between your accounts.' : 'They cancel out at the bank.'} Nothing to enter.{change}</> : r.type === 'old' ? 'Money from the old account. Nothing to enter.' : r.type === 'half' ? `Waiting for the ${missing} file` : 'Not in the ledger'}</Blank>}
      </div>
      {ends && <p className={styles.endNote}>This match will end.</p>}
      {children}
    </section>
  );
}

export function Folded({ rows, open, onToggle, children }: { rows: ViewRow[]; open: boolean; onToggle: () => void; children: ReactNode }) {
  const [a, b] = [rowDate(rows[0]), rowDate(rows[rows.length - 1])];
  return (
    <>
      <button type="button" className={styles.fold} aria-expanded={open} onClick={onToggle}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> {rows.length} matching {rows.length === 1 ? 'row' : 'rows'}, {day(a)}{a === b ? '' : ` to ${day(b)}`}
      </button>
      {open && children}
    </>
  );
}
