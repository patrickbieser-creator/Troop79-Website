'use client';

/**
 * Admin › Wreath Sale › Scout credits (Patrick, 2026-11-28): each scout's share on PAID orders, less what this sale has
 * already credited, proposed for the treasurer to approve or edit, then posted to the scouts' accounts in one go.
 * Re-runnable: after a late payment the scout's row proposes the top-up. A changed amount asks why (the reason goes
 * in the ledger memo). Posting opens a confirm naming the count and total. To undo a credit, void it in the Financial
 * Ledger; its amount then comes back here. The math is lib/wreaths/scout-credits; the write is credits-actions.ts.
 */
import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '../../../_components/button';
import { AdminNumberBox } from '../../../_components/admin-number-box';
import { Dialog, DialogActions, DialogBody, DialogHeader } from '../../_components/dialog';
import { Badge } from '../../_components/badge';
import { Notice } from '../../_components/notice';
import { fmtMoney2, fromCents, toCents } from '@/lib/wreaths/rules';
import type { ScoutCredits } from '@/lib/wreaths/scout-credits';
import { postScoutCredits } from './credits-actions';
import styles from './wreaths.module.css';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function CreditsPanel({ saleId, year, credits }: { saleId: number; year: number; credits: ScoutCredits }) {
  const router = useRouter();
  const confirmRef = useRef<HTMLDialogElement>(null);
  const proposals = () => Object.fromEntries(credits.rows.map((r) => [r.personId, r.proposed]));
  const [amounts, setAmounts] = useState<Record<number, number>>(proposals);
  const [reasons, setReasons] = useState<Record<number, string>>({});
  // After a posting the page reloads with new figures: start again from them (the done message stays).
  const signature = credits.rows.map((r) => `${r.personId}:${r.proposed}:${r.credited}`).join('|');
  const [seen, setSeen] = useState(signature);
  if (seen !== signature) {
    setSeen(signature);
    setAmounts(proposals());
    setReasons({});
  }
  const [problems, setProblems] = useState<{ error: string; ids: Set<number> } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const edited = (id: number, proposed: number) => toCents(amounts[id] ?? proposed) !== toCents(proposed);
  const toPost = credits.rows.filter((r) => toCents(amounts[r.personId] ?? r.proposed) !== 0);
  const totalC = toPost.reduce((n, r) => n + toCents(amounts[r.personId]), 0);
  const anyEdited = credits.rows.some((r) => edited(r.personId, r.proposed));

  function post() {
    setProblems(null);
    start(async () => {
      const res = await postScoutCredits(
        saleId,
        toPost.map((r) => ({ personId: r.personId, amount: amounts[r.personId], reason: (reasons[r.personId] ?? '').trim(), seenProposed: r.proposed, seenCredited: r.credited }))
      );
      confirmRef.current?.close();
      if (!res.ok) {
        setProblems({ error: res.error, ids: new Set((res.problems ?? []).map((p) => p.personId).filter((id): id is number => id != null)) });
        return;
      }
      setDone(`Posted ${fmtMoney2(res.total)} to ${plural(res.posted, 'scout account')}.`);
      router.refresh();
    });
  }

  if (credits.rows.length === 0) {
    return <p className={styles.muted}>No scout has a paid order yet. Credits appear here as payments come in.</p>;
  }

  return (
    <>
      <p className={styles.note}>
        Each scout&rsquo;s share of {year}&rsquo;s paid orders, less what this sale has already credited to their account. Change an amount if you need to; posting again later
        credits only what&rsquo;s new.
      </p>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Scout</th>
              <th className={styles.numCell}>Paid orders</th>
              <th className={styles.numCell}>Earned</th>
              <th className={styles.numCell}>Already credited</th>
              <th className={styles.numCell}>To credit now</th>
            </tr>
          </thead>
          <tbody>
            {credits.rows.map((r) => {
              const changed = edited(r.personId, r.proposed);
              const bad = problems?.ids.has(r.personId) ?? false;
              return (
                <tr key={r.personId}>
                  <td>
                    {r.name} {r.chip && <Badge variant="muted">{r.chip}</Badge>}
                    {r.unpaidOrders > 0 && (
                      <span className={styles.creditUnpaid}>
                        {r.unpaidOrders} unpaid · {fmtMoney2(r.unpaidAmount)}
                      </span>
                    )}
                  </td>
                  <td className={styles.numCell}>{r.paidOrders || '—'}</td>
                  <td className={styles.numCell}>{fmtMoney2(r.earned)}</td>
                  <td className={styles.numCell}>{r.credited ? fmtMoney2(r.credited) : '—'}</td>
                  <td className={`${styles.numCell} ${styles.creditCell}`}>
                    <AdminNumberBox
                      id={`credit-${r.personId}`}
                      value={amounts[r.personId] ?? r.proposed}
                      min={-r.credited}
                      max={10000}
                      step={0.01}
                      ariaLabel={`Credit for ${r.name}`}
                      invalid={bad}
                      onCommit={(n) => {
                        setDone(null);
                        setAmounts((a) => ({ ...a, [r.personId]: n }));
                      }}
                    />
                    {r.delta < 0 && <span className={styles.creditOver}>Credited {fmtMoney2(-r.delta)} more than earned</span>}
                    {changed && (
                      <input
                        className={`${styles.creditReason} ${bad ? styles.creditReasonBad : ''}`}
                        aria-label={`Why ${r.name}’s credit changed`}
                        aria-invalid={bad || undefined}
                        placeholder="Why it differs"
                        maxLength={300}
                        value={reasons[r.personId] ?? ''}
                        onChange={(e) => setReasons((x) => ({ ...x, [r.personId]: e.target.value }))}
                      />
                    )}
                  </td>
                </tr>
              );
            })}
            <tr className={styles.totalRow}>
              <td>All scouts</td>
              <td />
              <td className={styles.numCell}>{fmtMoney2(credits.totals.earned)}</td>
              <td className={styles.numCell}>{fmtMoney2(credits.totals.credited)}</td>
              <td className={styles.numCell}>{fmtMoney2(fromCents(totalC))}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {done && <Notice variant="success" className={styles.creditNotice}>{done}</Notice>}
      {problems && <Notice variant="error" className={styles.creditNotice}>{problems.error}</Notice>}
      <div className={styles.creditActions}>
        <Button
          variant="primary"
          disabled={toPost.length === 0 || pending}
          title={toPost.length === 0 ? 'Nothing to post: every scout is credited' : undefined}
          onClick={() => {
            setDone(null);
            confirmRef.current?.showModal();
          }}
        >
          Post credits…
        </Button>
        {anyEdited && (
          <Button
            variant="quiet"
            onClick={() => {
              setAmounts(proposals());
              setReasons({});
              setProblems(null);
            }}
          >
            Reset amounts
          </Button>
        )}
      </div>
      <Dialog ref={confirmRef}>
        <DialogHeader title={`Post ${fmtMoney2(fromCents(totalC))} to ${plural(toPost.length, 'scout account')}?`} />
        <DialogBody>
          <p>
            Each scout gets one Fundraiser credit dated today, in the Wreaths &rsquo;{String(year).slice(-2)} bucket. To undo one, void it in the Financial Ledger.
          </p>
        </DialogBody>
        <DialogActions>
          <Button onClick={() => confirmRef.current?.close()} disabled={pending}>
            Cancel
          </Button>
          <Button variant="primary" onClick={post} disabled={pending}>
            {pending ? 'Posting…' : 'Post credits'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
