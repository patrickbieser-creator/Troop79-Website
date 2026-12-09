'use client';

/**
 * Meeting Plan IV's way in (Plans/Meeting-Plan-IV.md): on a meeting still on the group plan, the planning team can
 * move it to the card plan. Nothing on the group plan is deleted: switching back shows it again. A real button, not
 * a text link (2026-12-08): on a meeting made before launch it is the only way to the Board.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/app/_components/button';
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
    <div className={styles.switchIn}>
      <p className={styles.switchText}>
        <strong>New: the card plan.</strong> Plan this meeting one requirement at a time, on the card board.
        {state !== 'idle' && state !== 'saving' ? (
          <span className={styles.switchProblem} role="alert">
            {' '}
            {state}
          </span>
        ) : null}
      </p>
      <Button size="sm" onClick={go} disabled={state === 'saving'}>
        {state === 'saving' ? 'Switching…' : 'Use the card plan'}
      </Button>
    </div>
  );
}
