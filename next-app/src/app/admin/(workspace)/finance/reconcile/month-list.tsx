'use client';

import { useState } from 'react';
import Link from 'next/link';
import { money, monthName, type ListRow, type MonthStatus } from '@/lib/bank-recon-month';
import { Badge, type BadgeVariant } from '../../_components/badge';
import { Button } from '../../../_components/button';
import { StatementDialog } from './statement-dialog';
import { UploadButton } from './upload-dialog';
import styles from './reconcile.module.css';

const TONE: Record<MonthStatus, BadgeVariant> = {
  none: 'warning', missing: 'warning', todo: 'warning', unexplained: 'warning', ready: 'neutral', done: 'success', changed: 'danger', closed: 'warning'
};

export function MonthList({ rows, canManage }: { rows: ListRow[]; canManage: boolean }) {
  const [statement, setStatement] = useState<string | null>(null);
  if (rows.length === 0) {
    return (
      <div className={styles.empty}>
        <h2>No bank files yet</h2>
        <p>
          In Ally online banking, open each account, checking and savings, and use the download icon above Transactions History. Choose
          CSV. Upload both files together.
        </p>
        {canManage && <UploadButton />}
      </div>
    );
  }
  return (
    <>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Month</th>
              <th>Status</th>
              <th className={styles.num}>Bank balance</th>
              <th className={styles.num}>Unexplained</th>
              <th className={styles.num}><span className={styles.sr}>Statement</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.month}>
                <td className={styles.monthCell}>
                  {r.status === 'none' ? monthName(r.month) : <Link href={`/admin/finance/reconcile/${r.month}`}>{monthName(r.month)}</Link>}
                </td>
                <td><Badge variant={TONE[r.status]}>{r.label}</Badge></td>
                <td className={styles.num} data-label="Bank balance">{r.status === 'none' ? '' : r.bank === null ? 'Not yet' : money(r.bank)}</td>
                <td className={styles.num} data-label="Unexplained">
                  {r.status === 'none' ? '' : r.unexplained === null ? 'Not yet' : Math.round(r.unexplained * 100) === 0 ? 'None' : money(Math.abs(r.unexplained))}
                </td>
                <td className={styles.num}>
                  {r.status !== 'none' && (
                    <Button variant="quiet" size="sm" aria-label={`View ${monthName(r.month)} statement`} onClick={() => setStatement(r.month)}>View statement</Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {statement && <StatementDialog month={statement} onClose={() => setStatement(null)} />}
    </>
  );
}
