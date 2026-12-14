'use client';

/**
 * Error boundary for the Leader Workspace
 * (Plans/Unified-Identity-And-Capabilities.md Phase B2).
 *
 * WHY THIS EXISTS
 * Guards throw. `requireCapability()` and `requireRole()` both signal refusal
 * by throwing, which without a boundary renders as a raw 500 — found in
 * browser verification 2026-08-16, reaching /admin/access with a
 * partially-granted identity session.
 *
 * A refusal is a foreseeable, ordinary event: a bookmarked URL, a stale link,
 * a capability revoked since the tab was opened. It should read as "you can't
 * open this one", not as a crash. The nav already hides what an actor cannot
 * reach, so anyone landing here arrived by URL.
 *
 * This is NOT the access-control boundary — the guards are. It only decides
 * how a refusal is presented.
 *
 * A refusal is recognised by its digest, not its message (lib/admin-refusal): in
 * production Next replaces the message before it reaches the browser, so the
 * old message check showed every refusal as "Something went wrong" (found
 * 2026-12-14). The refusal text names a capability, not a record, so showing it
 * leaks no data. Anything that is NOT a guard refusal gets the generic branch,
 * so an unexpected bug is never dressed up as a permissions problem.
 */

import Link from 'next/link';
import { useEffect } from 'react';
import styles from './admin.module.css';
import { Button } from '../_components/button';
import { refusalMessage } from '@/lib/admin-refusal';

export default function WorkspaceError({
  error,
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const refusal = refusalMessage(error);
  const refused = refusal !== null;

  useEffect(() => {
    // Refusals are expected; real failures are not, and still deserve a trace.
    if (!refused) console.error('[admin] unhandled error', error);
  }, [error, refused]);

  return (
    <div className={styles.errorWrap}>
      <h1 className={styles.plainHeading}>{refused ? 'You can’t open this page' : 'Something went wrong'}</h1>
      <p className={styles.errorBody}>
        {refused
          ? refusal
          : 'That page failed to load. If it keeps happening, the details are in the server log.'}
      </p>
      {refused ? (
        <p className={styles.errorHint}>
          If you should have access to this, ask a troop leader to grant it on the Access &amp;
          Permissions screen.
        </p>
      ) : null}
      <p className={styles.errorActions}>
        <Link href="/admin">← Back to Home</Link>
        {!refused ? (
          <Button variant="secondary" onClick={reset}>
            Try again
          </Button>
        ) : null}
      </p>
    </div>
  );
}
