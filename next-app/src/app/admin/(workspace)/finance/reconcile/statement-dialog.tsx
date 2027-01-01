'use client';

/** One month as the bank reported it: every row with its running balance, per account. Steps to the months either side. */
import { useEffect, useRef, useState } from 'react';
import { accountName, lastDayOf, money, monthName } from '@/lib/bank-recon-month';
import type { AllyAccount } from '@/lib/bank-ally';
import { fmtDate } from '@/lib/format-date';
import { DialogActions, DialogBody } from '../../_components/dialog';
import { Notice } from '../../_components/notice';
import { SegmentedControl } from '../../_components/segmented-control';
import { Button } from '../../../_components/button';
import { getStatementAction, type Statement } from './actions';
import { Modal } from './modal';
import styles from './reconcile.module.css';

export function StatementDialog({ month: first, onClose }: { month: string; onClose: () => void }) {
  const [month, setMonth] = useState(first);
  const [data, setData] = useState<Statement | null>(null);
  const [failed, setFailed] = useState(false);
  const [account, setAccount] = useState<AllyAccount>('checking');
  const heading = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    let live = true;
    getStatementAction(month).then(
      (s) => { if (live) { setData(s); setFailed(s === null); } },
      () => { if (live) setFailed(true); }
    );
    return () => { live = false; };
  }, [month]);

  const go = (m: string) => { setFailed(false); setMonth(m); heading.current?.focus(); };
  const shown = data?.month === month ? data : null;
  const acct = shown?.accounts.find((a) => a.account === account) ?? shown?.accounts[0];
  const missing = shown && shown.accounts.length === 1 ? (shown.accounts[0].account === 'checking' ? 'savings' : 'checking') : null;
  const rows = (acct?.rows ?? []).reduce<(Statement['accounts'][number]['rows'][number] & { balance: number })[]>((out, r) => {
    const before = out.length ? out[out.length - 1].balance : acct!.start;
    return [...out, { ...r, balance: Math.round((before + r.amount) * 100) / 100 }];
  }, []);

  return (
    <Modal title={`${monthName(month)} statement`} wide onClose={onClose}>
      <DialogBody>
        <p ref={heading} tabIndex={-1} className={styles.sr} aria-live="polite">{monthName(month)}</p>
        <div className={styles.paperNav}>
          {shown?.previous ? <Button onClick={() => go(shown.previous!)}>← {monthName(shown.previous)}</Button> : <span />}
          {shown?.next && <Button onClick={() => go(shown.next!)}>{monthName(shown.next)} →</Button>}
        </div>
        {failed ? <Notice>That statement didn’t load. Close this and try again.</Notice> : !acct ? <p>Loading…</p> : (
          <>
            <div className={styles.paperPick}>
              {shown!.accounts.length > 1 && (
                <SegmentedControl name="statement-account" label="Account" value={acct.account} onChange={setAccount} options={shown!.accounts.map((a) => ({ value: a.account, label: accountName(a.account) }))} />
              )}
              {missing && <span>{accountName(missing)} not uploaded</span>}
            </div>
            <div className={styles.paper}>
              <header>
                <div>
                  <strong>Ally {acct.account}</strong>
                  <br />
                  {monthName(month)}{acct.through < lastDayOf(month) ? `, through ${fmtDate(acct.through)}` : ''}
                </div>
                <div>
                  Starting balance <strong>{money(acct.start)}</strong>
                  <br />
                  Ending balance <strong>{money(acct.end)}</strong>
                </div>
              </header>
              {rows.length === 0 ? <p>No transactions this month.</p> : (
                <table className={styles.table}>
                  <thead>
                    <tr><th>Date</th><th>Description</th><th className={styles.num}>Amount</th><th className={`${styles.num} ${styles.balanceCell}`}>Balance</th></tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td className={styles.nowrap}>{fmtDate(r.date, { year: false })}</td>
                        <td>{r.description}</td>
                        <td className={styles.num}>{money(r.amount)}<span className={styles.phoneBalance}>Balance {money(r.balance)}</span></td>
                        <td className={`${styles.num} ${styles.balanceCell}`}>{money(r.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </DialogBody>
      <div className={styles.stickyFoot}><DialogActions><Button onClick={onClose}>Close</Button></DialogActions></div>
    </Modal>
  );
}
