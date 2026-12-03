'use client';

/**
 * The editor's growth strip (Plans/Completed/Posts-Admin-UX.md, design §1): Story · Dated · Signups open · Happened · Recap,
 * done steps green with a ✓, the current one navy, the rest outlined; one sentence and one button for the next step.
 * Every button does what it says without leaving the post: "+ Add a date" opens the date fields in the Post tab's
 * form (saved with Save), the others open a tab or the recap dialog. Rules: lib/post-growth.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ADD_DATE_EVENT, postGrowth, type GrowthInput } from '@/lib/post-growth';
import { Button } from '../../_components/button';
import { RecapDialog } from './recap-dialog';
import { adminPostHref } from '@/lib/post-paths';
import styles from './growth-strip.module.css';

export function GrowthStrip({
  postId,
  title,
  input,
  onEnableSignup
}: {
  postId: number;
  title: string;
  input: GrowthInput;
  /** Enables the signup in place (the workbench's own action), then the page shows the Signup tab. */
  onEnableSignup?: () => void;
}) {
  const router = useRouter();
  const [recapOpen, setRecapOpen] = useState(false);
  const g = postGrowth(input);
  const base = adminPostHref(postId);

  function act() {
    switch (g.action) {
      case 'add-date':
        // A story only has the Post tab, so the form is on the page: it opens its date fields.
        window.dispatchEvent(new CustomEvent(ADD_DATE_EVENT));
        return;
      case 'enable-signup':
        if (onEnableSignup) onEnableSignup();
        else router.push(`${base}?tab=signup`);
        return;
      case 'open-signup':
        return router.push(`${base}?tab=signup`);
      case 'open-agenda':
        return router.push(`${base}?tab=agenda`);
      case 'open-roster':
        return router.push(`${base}?tab=signup&view=roster`);
      case 'open-roll-call':
        return router.push(`${base}?tab=roll-call`);
      case 'write-recap':
        return setRecapOpen(true);
      case 'open-recap':
        return router.push(adminPostHref(input.recapId!));
    }
  }

  return (
    <div className={styles.strip} role="region" aria-label="Where this post is">
      <ol className={styles.steps}>
        {g.steps.map((label, i) => (
          <li
            key={label}
            className={i < g.current ? styles.done : i === g.current ? styles.current : styles.todo}
            aria-current={i === g.current ? 'step' : undefined}
          >
            {i < g.current && <span aria-hidden="true">✓ </span>}
            {label}
          </li>
        ))}
      </ol>
      <p className={styles.sentence}>{g.sentence}</p>
      {g.action && (
        <Button size="sm" variant="secondary" className={styles.next} onClick={act}>
          {g.actionLabel}
        </Button>
      )}
      {recapOpen && (
        <RecapDialog
          post={{ id: postId, title }}
          onClose={() => setRecapOpen(false)}
          onDone={(recapId) => {
            setRecapOpen(false);
            if (recapId) router.push(adminPostHref(recapId));
            else router.refresh();
          }}
        />
      )}
    </div>
  );
}
