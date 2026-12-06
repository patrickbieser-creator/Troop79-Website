'use client';

/**
 * Catch it at entry (Patrick, 2026-12-06): shown after a Fast Entry save that completed a merit badge for a scout with
 * no award yet. One click records every badge listed, dated and signed off as the save was, through the same
 * addLedgerEntries (so the award gate and the duplicate filter apply). "Not now" leaves them to the Merit Badges Ready
 * to Award audit. Badges come from the server (badge-complete.ts), never worked out here.
 */
import { useRef, useState, useTransition } from 'react';
import { fmtDate } from '@/lib/format-date';
import { Notice } from '../../_components/notice';
import { Button } from '../../../_components/button';
import { addLedgerEntries } from './actions';
import type { CompletedBadge } from './badge-complete';
import styles from './fast-entry.module.css';

/** "Climbing: Ben B, Eloise L" — one line per badge, scouts in the order the server gave them. */
function byBadge(badges: readonly CompletedBadge[]): { mbName: string; names: string[] }[] {
  const out = new Map<string, { mbName: string; names: string[] }>();
  for (const b of badges) {
    const row = out.get(b.mbId) ?? { mbName: b.mbName, names: [] };
    row.names.push(b.scoutName);
    out.set(b.mbId, row);
  }
  return [...out.values()];
}

export interface BadgeOffer {
  /** Bumped per save, so each save's offer starts open (the card renders `key={offer.n}`). */
  n: number;
  badges: CompletedBadge[];
  date: string;
  by: string;
}

export function BadgeCompleteOffer({
  badges,
  date,
  by,
  onRecorded
}: {
  badges: readonly CompletedBadge[];
  date: string;
  by: string;
  /** After the awards save: the card refreshes what it shows (the picker's ★, the modal's award row). */
  onRecorded?: () => void;
}) {
  const [state, setState] = useState<'open' | 'dismissed' | { done: number; inserted: number } | { error: string }>('open');
  const [isPending, startTransition] = useTransition();
  // A second click lands before isPending disables the button; the server's duplicate filter reads then inserts, so
  // two saves in flight could both write. One save at a time.
  const inFlight = useRef(false);
  if (!badges.length || state === 'dismissed') return null;
  if (typeof state === 'object' && 'done' in state) {
    return (
      <Notice variant="success" className={styles.badgeOffer}>
        {state.inserted === 0
          ? `${state.done === 1 ? `${badges[0].mbName} for ${badges[0].scoutName} was` : 'These were'} already recorded.`
          : `Recorded ${state.done === 1 ? `${badges[0].mbName} for ${badges[0].scoutName}` : `${state.inserted} merit badge${state.inserted === 1 ? '' : 's'}`}.`}
      </Notice>
    );
  }

  const one = badges.length === 1 ? badges[0] : null;
  const record = () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const fd = new FormData();
    fd.set('date', date);
    fd.set('by', by);
    fd.set('notes', '');
    fd.set('items', JSON.stringify(badges.map((b) => ({ scout_id: b.scoutId, kind: 'merit_badge_award', code: b.code, label: b.label, unit: 'award' }))));
    startTransition(async () => {
      const res = await addLedgerEntries(fd);
      inFlight.current = false;
      // inserted 0: someone recorded them meanwhile (the server skips an award already on the ledger).
      setState(res.ok ? { done: badges.length, inserted: res.inserted } : { error: res.error ?? 'That didn’t save. Try again.' });
      if (res.ok) onRecorded?.();
    });
  };

  return (
    <Notice variant="info" className={styles.badgeOffer}>
      {one ? (
        <p className={styles.badgeOfferLead}>
          That completes <strong>{one.mbName}</strong> for {one.scoutName}. Record the merit badge as earned?
        </p>
      ) : (
        <>
          <p className={styles.badgeOfferLead}>That completes a merit badge for {badges.length} scouts. Record them as earned?</p>
          <ul className={styles.badgeOfferList}>
            {byBadge(badges).map((b) => (
              <li key={b.mbName}>
                <strong>{b.mbName}:</strong> {b.names.join(', ')}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className={styles.badgeOfferMeta}>
        Dated {fmtDate(date)}, signed off by {by}, as this save was.
      </p>
      <div className={styles.badgeOfferActions}>
        <Button variant="primary" size="sm" onClick={record} disabled={isPending}>
          {isPending ? 'Recording…' : one ? `Record ${one.mbName}` : `Record all ${badges.length}`}
        </Button>
        <Button variant="quiet" size="sm" onClick={() => setState('dismissed')} disabled={isPending}>
          Not now
        </Button>
        {typeof state === 'object' && 'error' in state ? <span className={styles.statusErr}>{state.error}</span> : null}
      </div>
    </Notice>
  );
}
