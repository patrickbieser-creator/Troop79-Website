'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { Dialog, DialogHeader, DialogBody, DialogActions } from '../_components/dialog';
import { Notice } from '../_components/notice';
import { Button } from '../../_components/button';
import { writeRecap } from './actions';
import styles from './posts.module.css';

/**
 * "Write the recap…" (Plans/Completed/Posts.md decision 8). Nothing changes until the leader picks and confirms:
 *   (a) recommended: archive this promo and start a recap from a copy (a new draft, linked back);
 *   (b) archive only, and write a new post yourself.
 * The archived promo keeps its date, signups, money, attendance and address either way. Used by the Posts list and,
 * from Phase 4e, the editor's growth strip.
 */
export function RecapDialog({
  post,
  onClose,
  onDone
}: {
  /** null = closed. */
  post: { id: number; title: string } | null;
  onClose: () => void;
  /** recapId is the new draft for (a), undefined for (b). */
  onDone: (recapId?: number) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<'copy' | 'archive'>('copy');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (post && !dlg.open) dlg.showModal();
    if (!post && dlg.open) dlg.close();
  }, [post]);

  function close() {
    setError(null);
    setMode('copy');
    onClose();
  }

  return (
    <Dialog ref={ref} onClose={close}>
      {post && (
        <>
          <DialogHeader
            title={`Write the recap of “${post.title}”`}
            sub="The promo is archived as the record of the event and next year’s template. It keeps its date, sign-ups, money, attendance and address."
          />
          <DialogBody>
            <fieldset className={styles.choiceList}>
              <legend className={styles.choiceLegend}>How do you want to write it?</legend>
              <label className={styles.choice}>
                <input type="radio" name="recap-mode" checked={mode === 'copy'} onChange={() => setMode('copy')} />
                <span>
                  <strong>Archive this promo and start a recap from a copy</strong> (recommended)
                  <span className={styles.choiceHint}>
                    A new draft with the story, picture and category, linked to this post both ways. Edit it, then publish.
                  </span>
                </span>
              </label>
              <label className={styles.choice}>
                <input type="radio" name="recap-mode" checked={mode === 'archive'} onChange={() => setMode('archive')} />
                <span>
                  <strong>Archive only</strong>
                  <span className={styles.choiceHint}>Write a new post yourself, or none.</span>
                </span>
              </label>
            </fieldset>
            {error && <Notice>{error}</Notice>}
          </DialogBody>
          <DialogActions>
            <Button size="sm" onClick={close} disabled={pending}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setError(null);
                  const res = await writeRecap(post.id, mode);
                  if (!res.ok) {
                    setError(res.error ?? 'That didn’t work.');
                    return;
                  }
                  onDone(res.id);
                })
              }
            >
              {pending ? 'Working…' : mode === 'copy' ? 'Archive and start the recap' : 'Archive it'}
            </Button>
          </DialogActions>
        </>
      )}
    </Dialog>
  );
}
