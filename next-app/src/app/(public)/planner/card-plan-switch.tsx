'use client';

/**
 * Meeting Plan IV's way in (Plans/Meeting-Plan-IV.md): on a meeting still on the group plan, the planning team can
 * move it to the card plan. Nothing on the group plan is deleted: switching back shows it again.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { planOpAction } from './plan-iv-actions';
import styles from './plan-board.module.css';

export function CardPlanSwitch({ entryId }: { entryId: number }) {
  const router = useRouter();
  const [state, setState] = useState<'idle' | 'saving' | string>('idle');
  const go = async () => {
    setState('saving');
    const res = await planOpAction({ entryId, op: { op: 'set_model', model: 'cards' } }).catch(() => ({ ok: false as const, error: 'That didn’t save. Try again.' }));
    if (!res.ok) return setState(res.error);
    router.refresh();
  };
  return (
    <p className={styles.switchIn}>
      <span>New: plan this meeting one requirement at a time, on the card board.</span>{' '}
      <button type="button" className={styles.linkBtn} onClick={go} disabled={state === 'saving'}>
        {state === 'saving' ? 'Switching…' : 'Use the card plan'}
      </button>
      {state !== 'idle' && state !== 'saving' ? (
        <span className={styles.switchProblem} role="alert">
          {' '}
          {state}
        </span>
      ) : null}
    </p>
  );
}
