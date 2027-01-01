'use client';

/** The pieces a bank-against-ledger row is drawn from: the big card's two halves, the side-by-side row, a folded run. */
import type { ReactNode } from 'react';
import Link from 'next/link';
import { accountName, money, type DataBank, type DataLedger, type ViewRow } from '@/lib/bank-recon-month';
import type { AllyAccount } from '@/lib/bank-ally';
import { fmtDate } from '@/lib/format-date';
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
      {side === 'bank' ? b.description : `${l.memo ?? l.kindLabel}${row.ledger.length > 1 ? ` and ${row.ledger.length - 1} more` : ''}`}
    </div>
  );
}

const SIGN: Record<ViewRow['type'], [string, string]> = {
  match: ['=', 'matches'], move: ['⇄', 'moved between accounts'], old: ['=', 'from the old account'], amount: ['≠', 'differs from'], changed: ['≠', 'differs from'],
  half: ['…', 'waiting for the other file'], bank: ['+', 'missing from'], ledger: ['−', 'not at'], waiting: ['…', 'waiting for the bank'], void: ['×', 'voided']
};

interface Pick {
  bank: ReadonlySet<number>;
  ledger: ReadonlySet<number>;
  toggle: (side: 'bank' | 'ledger', id: number) => void;
  disabled: boolean;
}

function Lines({ list, side, against, pick, extra, monthFrom }: { list: (DataBank | DataLedger)[]; side: 'bank' | 'ledger'; against?: number; pick?: Pick; extra?: ReactNode; monthFrom?: string }) {
  return (
    <div className={styles.lines}>
      <span className={styles.sideName}>{side === 'bank' ? 'Bank' : 'Ledger'}</span>
      {list.map((x, i) => {
        const l = side === 'ledger' ? (x as DataLedger) : null;
        const text = l ? (l.memo ?? l.kindLabel) : (x as DataBank).description;
        const struck = l?.voided ? styles.struck : undefined;
        const Tag = pick ? 'label' : 'div';
        return (
          <Tag key={x.id} className={pick ? `${styles.line} ${styles.linePick}` : styles.line}>
            {pick && <input id={`pick-${side === 'bank' ? 'b' : 'l'}${x.id}`} type="checkbox" checked={pick[side].has(x.id)} disabled={pick.disabled} aria-label={`Select ${text}, ${day(x.date)}, ${money(x.amount)}`} onChange={() => pick.toggle(side, x.id)} />}
            <span className={styles.lineDay}>{day(x.date)}</span>
            <span className={styles.lineText}>
              <span className={struck}>{text}</span>
              <small>{l ? <>{pick ? `#${l.id}` : <EntryLink l={l} />} · {l.kindLabel}{monthFrom && l.date < monthFrom ? ' · carried from an earlier month' : ''}</> : accountName((x as DataBank).account)}{i === list.length - 1 && extra}</small>
            </span>
            <span className={`${styles.lineAmount} ${struck ?? ''}`}><Amount n={x.amount} against={list.length === 1 ? against : undefined} /></span>
          </Tag>
        );
      })}
      {list.length > 1 && <div className={`${styles.line} ${styles.lineTotal}`}><span /><span>{list.length} {side === 'bank' ? 'rows' : 'entries'} add up to</span><span className={styles.lineAmount}>{money(sum(list))}</span></div>}
    </div>
  );
}
const Blank = ({ side, children }: { side: 'Bank' | 'Ledger'; children: ReactNode }) => <div className={styles.hole}><span className={styles.sideName}>{side}</span><span>{children}</span></div>;

export function DiffRow({ row: r, pick, missing, finished = false, busy, onUnmatch, children }: {
  row: ViewRow; pick?: Pick; missing?: AllyAccount | null; finished?: boolean; busy?: boolean; onUnmatch?: () => void; children?: ReactNode;
}) {
  const [sign, words] = SIGN[r.type];
  const pairOff = r.type === 'amount' || r.type === 'changed';
  const both = r.bank.length > 0 && r.ledger.length > 0;
  const unmatch = onUnmatch && <>{' '}<span className={styles.tap}><Button variant="quiet" disabled={busy} aria-label={`Unmatch ${r.bank[0].description}, ${day(r.bank[0].date)}, ${money(r.bank[0].amount)}`} onClick={onUnmatch}>Unmatch</Button></span></>;
  const tone = pick ? '' : ['amount', 'changed', 'bank', 'ledger'].includes(r.type) ? styles.toneBad : ['half', 'waiting'].includes(r.type) ? styles.toneWait : r.fix && !finished ? styles.toneFixed : '';
  return (
    <section id={`row-${r.key}`} tabIndex={-1} className={`${styles.block} ${tone}`}>
      <div className={styles.pair}>
        {r.bank.length ? <Lines list={r.bank} side="bank" pick={pick} against={pairOff && r.ledger.length === 1 ? r.ledger[0].amount : undefined} />
          : <Blank side="Bank">{r.type === 'void' ? 'Voided' : r.type === 'waiting' ? 'Waiting for the bank' : r.type === 'match' ? 'Cancels out in the ledger' : 'Not at the bank'}</Blank>}
        <div className={both ? styles.mid : `${styles.mid} ${styles.midOne}`}><span aria-hidden="true">{sign}</span><span className={styles.midWords}>{words}</span></div>
        {r.ledger.length ? <Lines list={r.ledger} side="ledger" pick={pick} against={pairOff && r.bank.length ? sum(r.bank) : undefined} extra={r.type === 'match' ? unmatch : undefined} monthFrom={r.type === 'match' && r.bank.length ? `${r.bank[0].date.slice(0, 7)}-01` : undefined} />
          : <Blank side="Ledger">{r.type === 'move' ? <>{new Set(r.bank.map((b) => b.account)).size > 1 ? 'Moved between your accounts.' : 'They cancel out at the bank.'} Nothing to enter.{unmatch}</> : r.type === 'old' ? 'Money from the old account. Nothing to enter.' : r.type === 'half' ? `Waiting for the ${missing} file` : 'Not in the ledger'}</Blank>}
      </div>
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
