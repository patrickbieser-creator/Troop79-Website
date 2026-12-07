'use client';

/**
 * One scout's Secret Santa card on /member/secret-santa: the match (once a leader reveals it), then the form.
 * Not joined: a create-once form ("Join Secret Santa"). Joined: an edit form on the house rules (dirty-gated Save
 * + Discard changes) and, while joining is open, a way out that says what it does. `readOnly` is the leader's
 * View-as mode: status only, no match, nothing to press.
 */
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Badge } from '@/app/_components/badge';
import { Button } from '@/app/_components/button';
import { Field, SaveProblem, TextArea, TextInput } from '@/app/_components/form';
import { useSaveToast } from '@/app/_components/save-toast';
import surface from '@/app/_components/card.module.css';
import { AVOID_MAX, WISHLIST_MAX } from '@/lib/secret-santa-shared';
import { saveSecretSantaAction, withdrawSecretSantaAction } from './actions';
import styles from './secret-santa.module.css';

export interface ScoutCardData {
  personId: number;
  name: string;
  /** 'none' = not taking part (never joined, or withdrew). */
  status: 'none' | 'active' | 'dropped';
  wishlist: string;
  avoid: string;
  canJoin: boolean;
  canEdit: boolean;
  canWithdraw: boolean;
  match: { recipientName: string; wishlist: string; avoid: string; recipientLeft: boolean } | null;
}

export interface CardCopy {
  budget: string;
  /** "Wed, Dec 9 at 9:00 pm" */
  joinBy: string;
  /** "Thu, Dec 10", or null when no day is set. */
  revealDay: string | null;
  /** "the Christmas Party on Sun, Dec 13" */
  party: string;
  joinClosed: boolean;
  revealed: boolean;
}

export function ScoutCard({ scout, copy, readOnly, self }: { scout: ScoutCardData; copy: CardCopy; readOnly: boolean; self: boolean }) {
  const [saved, setSaved] = useState({ wishlist: scout.wishlist, avoid: scout.avoid });
  const [draft, setDraft] = useState(saved);
  const [problem, setProblem] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [pending, start] = useTransition();
  const { track, toast } = useSaveToast();
  const router = useRouter();
  const joined = scout.status === 'active';
  const dirty = draft.wishlist !== saved.wishlist || draft.avoid !== saved.avoid;
  const who = self ? 'You' : scout.name;
  const their = self ? 'your' : 'their';

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (joined && !dirty) return;
    setProblem(null);
    start(async () => {
      const res = await track(saveSecretSantaAction({ scoutPersonId: scout.personId, wishlist: draft.wishlist, avoid: draft.avoid }), (r) => r.ok);
      if (!res.ok) return setProblem(res.error);
      const clean = { wishlist: draft.wishlist.trim(), avoid: draft.avoid.trim() };
      setSaved(clean);
      setDraft(clean);
      router.refresh();
    });
  }

  function leave() {
    setProblem(null);
    start(async () => {
      const res = await track(withdrawSecretSantaAction({ scoutPersonId: scout.personId }), (r) => r.ok);
      setLeaving(false);
      if (!res.ok) return setProblem(res.error);
      router.refresh();
    });
  }

  const fields = (
    <>
      <Field label="Wishlist" hint={`A few ideas around ${copy.budget}. The scout who draws ${self ? 'you' : scout.name} and troop leaders can read this, so leave out addresses and phone numbers.`}>
        <TextArea rows={4} maxLength={WISHLIST_MAX} value={draft.wishlist} onChange={(e) => setDraft((d) => ({ ...d, wishlist: e.target.value }))} />
      </Field>
      <Field label="Please avoid" hint="Allergies, or things already owned.">
        <TextInput maxLength={AVOID_MAX} value={draft.avoid} onChange={(e) => setDraft((d) => ({ ...d, avoid: e.target.value }))} />
      </Field>
    </>
  );

  return (
    <div className={`${surface.card} ${styles.scout}`}>
      <p className={`${styles.name} ${styles.screenOnly}`}>
        {scout.name}
        {joined && <Badge tone="success">Joined</Badge>}
        {scout.status === 'none' && <Badge tone="neutral">Not joined</Badge>}
        {scout.status === 'dropped' && <Badge tone="neutral">Left</Badge>}
      </p>

      {readOnly && <p className={styles.quiet}>{joined && copy.revealed ? 'The match is hidden in leader view.' : joined ? 'Wishlist and match are hidden in leader view.' : 'Nothing to show.'}</p>}

      {!readOnly && scout.match && (
        <>
          <div className={`${styles.match} ${styles.screenOnly}`}>
            <p className={styles.matchWho}>
              {who} {self ? 'are' : 'is'} buying for <strong>{scout.match.recipientName}</strong>
            </p>
            {scout.match.recipientLeft ? (
              <p className={styles.matchText}>
                {scout.match.recipientName} can&rsquo;t take part after all. Please still bring {their} gift: a leader will make sure it goes to a scout.
              </p>
            ) : (
              <>
                <p className={styles.matchLabel}>Wishlist</p>
                <p className={styles.matchText}>{scout.match.wishlist || 'Nothing written yet. Check back, or pick something fun.'}</p>
                {scout.match.avoid && (
                  <>
                    <p className={styles.matchLabel}>Please avoid</p>
                    <p className={styles.matchText}>{scout.match.avoid}</p>
                  </>
                )}
              </>
            )}
            <p className={styles.matchFoot}>
              <span>
                {copy.budget}, wrapped, at {copy.party}. Keep it a secret.
              </span>
              <Button variant="secondary" size="sm" onClick={() => window.print()}>
                Print gift tag
              </Button>
            </p>
          </div>
          <div className={styles.tag} aria-hidden="true">
            <p className={styles.tagTo}>To: {scout.match.recipientName}</p>
            <p className={styles.tagFrom}>From: your Secret Santa</p>
            <p className={styles.tagWhere}>Troop 79 &middot; {copy.budget}</p>
          </div>
        </>
      )}

      {!readOnly && joined && !scout.match && copy.joinClosed && (
        <p className={`${styles.line} ${styles.screenOnly}`}>
          {who} {self ? 'are' : 'is'} in. {copy.revealDay ? `Matches come out ${copy.revealDay}, right here.` : 'Matches come out here soon.'}
        </p>
      )}
      {!readOnly && scout.status === 'none' && !scout.canJoin && (
        <p className={`${styles.line} ${styles.screenOnly}`}>Joining closed {copy.joinBy}. Ask a leader if {self ? 'you' : scout.name} would still like in.</p>
      )}
      {!readOnly && scout.status === 'dropped' && <p className={`${styles.line} ${styles.screenOnly}`}>{who} left the exchange.</p>}

      {!readOnly && scout.status === 'none' && scout.canJoin && (
        <form onSubmit={save} noValidate aria-label={`Join Secret Santa: ${scout.name}`} className={styles.screenOnly}>
          {fields}
          <div className={styles.foot}>
            <Button type="submit" disabled={pending}>
              {pending ? 'Joining…' : 'Join Secret Santa'}
            </Button>
            <span className={styles.status}>The wishlist can change later.</span>
            {problem && <SaveProblem reason={problem} action="join" />}
          </div>
        </form>
      )}

      {!readOnly && joined && scout.canEdit && (
        <form onSubmit={save} noValidate aria-label={`Wishlist: ${scout.name}`} className={styles.screenOnly}>
          {fields}
          <div className={styles.foot}>
            <Button type="submit" disabled={!dirty || pending} title={dirty ? undefined : 'No changes to save yet'}>
              {pending ? 'Saving changes…' : dirty ? 'Save changes' : 'Saved'}
            </Button>
            <Button variant="secondary" disabled={!dirty || pending} onClick={() => setDraft(saved)}>
              Discard changes
            </Button>
            <span role="status" aria-live="polite" className={styles.status}>
              {dirty ? 'Unsaved changes' : ''}
            </span>
            {problem && <SaveProblem reason={problem} />}
            <span className={styles.spacer} />
            {scout.canWithdraw && !leaving && (
              <Button variant="dangerGhost" disabled={pending} onClick={() => setLeaving(true)}>
                Leave Secret Santa
              </Button>
            )}
          </div>
          {leaving && (
            <div className={styles.confirm} role="group" aria-label="Leave Secret Santa">
              <span>
                {who} won&rsquo;t be matched and won&rsquo;t get a gift. {self ? 'You' : 'They'} can join again until {copy.joinBy}.
              </span>
              <Button variant="danger" size="sm" disabled={pending} onClick={leave}>
                Leave
              </Button>
              <Button variant="secondary" size="sm" disabled={pending} onClick={() => setLeaving(false)}>
                Stay in
              </Button>
            </div>
          )}
        </form>
      )}
      {toast}
    </div>
  );
}
