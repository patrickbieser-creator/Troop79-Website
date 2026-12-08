'use client';

/**
 * The leader's Secret Santa screen (Plans/Secret-Santa.md). One sticky bar: Save / Discard for the setup, then the
 * one next step for the exchange (Open joining → Draw → Reveal matches) and a More actions menu. Below it, numbered
 * sections: Setup, Who's in, Keep apart, Draw, Emails, Show matches.
 *
 * Nothing here holds a match except the Show matches dialog, and only while it is open.
 */
import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '../../_components/button';
import { FormSection } from '../../_components/form-panel';
import { ActionsMenu } from '../_components/actions-menu';
import { Badge } from '../_components/badge';
import { DatePickerField } from '../_components/date-picker-field';
import { Dialog, DialogActions, DialogBody, DialogHeader } from '../_components/dialog';
import { EditBar } from '../_components/edit-bar';
import { Notice } from '../_components/notice';
import { SaveProblem, useDraftSnapshot } from '../_components/save-state';
import type { AdminView, ShownMatch } from '@/lib/secret-santa';
import type { SantaSend } from '@/lib/secret-santa-email';
import { REASON_MIN, STATUS_LABEL, budgetLabel, type Exchange, type Party, type SantaEmailKind, type SantaWording } from '@/lib/secret-santa-shared';
import { BODY_MAX, SUBJECT_MAX, defaultWording, sameWording, santaMessage, wordingProblem } from '@/lib/secret-santa-wording';
import {
  addExclusionAction,
  addScoutAction,
  closeAction,
  drawAction,
  dropScoutAction,
  emailAction,
  openJoiningAction,
  removeExclusionAction,
  removeScoutAction,
  revealAction,
  saveSetupAction,
  showMatchesAction
} from './actions';
import styles from './secret-santa.module.css';

/** When each email last went out, and how many addresses that send didn't reach. */
export type LastSent = Record<'join' | 'ready', { at: string; missed: number } | null>;

export interface PostOption {
  id: number;
  label: string;
}

export interface SetupDraft {
  name: string;
  postId: string;
  budgetMin: string;
  budgetMax: string;
  joinDate: string;
  joinTime: string;
  revealDate: string;
  revealTime: string;
  /** The words of each email: the saved wording, or the default. */
  join: SantaWording;
  ready: SantaWording;
}

type Confirm =
  | { kind: 'reveal' }
  | { kind: 'close' }
  | { kind: 'remove'; personId: number; name: string }
  | { kind: 'drop'; personId: number; name: string }
  | { kind: 'send'; email: 'join' | 'ready'; count: number; to: 'all' | 'missed' };

const count = (n: number) => `${n} ${n === 1 ? 'address' : 'addresses'}`;
const money = (v: string) => /^\$?\d+(\.\d{1,2})?$/.test(v.trim());

type Problem = 'name' | 'budget' | 'join' | 'joinEmail' | 'readyEmail';

function problemsOf(d: SetupDraft): Partial<Record<Problem, string>> {
  const p: Partial<Record<Problem, string>> = {};
  if (!d.name.trim()) p.name = 'Give the exchange a name.';
  if (!money(d.budgetMin) || !money(d.budgetMax)) p.budget = 'The budget is two dollar amounts.';
  else if (Number(d.budgetMax.replace('$', '')) < Number(d.budgetMin.replace('$', ''))) p.budget = 'The top of the budget is below the bottom.';
  if (!d.joinDate || !d.joinTime) p.join = 'Say when joining closes: a day and a time.';
  const joinEmail = wordingProblem(d.join);
  if (joinEmail) p.joinEmail = `Join email: ${joinEmail}`;
  const readyEmail = wordingProblem(d.ready);
  if (readyEmail) p.readyEmail = `Match ready email: ${readyEmail}`;
  return p;
}

export function SantaWorkspace({
  view,
  posts,
  setup,
  lastSent,
  pageUrl
}: {
  view: AdminView | null;
  posts: PostOption[];
  setup: SetupDraft;
  lastSent: LastSent;
  /** Where both emails send families: the preview shows the real link. */
  pageUrl: string;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState(setup);
  const snap = useDraftSnapshot(draft);
  const [tried, setTried] = useState(false);
  // Save has its own flag so the bar's Save button only says "Saving…" for a save.
  const [saving, startSave] = useTransition();
  const [busy, start] = useTransition();
  const pending = saving || busy;
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [addId, setAddId] = useState('');
  const [apartA, setApartA] = useState('');
  const [apartB, setApartB] = useState('');
  const [preview, setPreview] = useState<SantaSend | null>(null);
  // Whether the open preview is for everyone, or only the addresses the last send missed.
  const [previewTo, setPreviewTo] = useState<'all' | 'missed'>('all');
  // A send's progress and result, shown under that email's own button (the page-top notice is out of sight there).
  const [mailMsg, setMailMsg] = useState<{ kind: 'join' | 'ready'; tone: 'info' | 'success' | 'error'; text: string } | null>(null);
  const [reason, setReason] = useState('');
  const [matches, setMatches] = useState<ShownMatch[] | null>(null);

  const exchange = view?.exchange ?? null;
  const status = exchange?.status ?? null;
  const problems = problemsOf(draft);
  const blocked = Object.keys(problems).length > 0;
  const firstProblem = Object.values(problems)[0];
  const set = (patch: Partial<SetupDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const beforeReveal = status === 'draft' || status === 'open' || status === 'drawn';
  const taking = view?.rows.filter((r) => r.status === 'active') ?? [];

  /** Run one action: clear the last message, show a refusal as an error, refresh the page's data. */
  function run<T extends { ok: boolean; error?: string }>(work: () => Promise<T>, done?: (r: T & { ok: true }) => void, begin: typeof start = start) {
    setError(null);
    setNote(null);
    begin(async () => {
      const r = await work();
      if (!r.ok) return setError(r.error ?? 'That didn’t work.');
      done?.(r as T & { ok: true });
      router.refresh();
    });
  }

  function save() {
    run(
      () => {
        const { join, ready, ...rest } = draft;
        return saveSetupAction({ ...rest, postId: draft.postId ? Number(draft.postId) : null, wording: exchange ? { join, ready } : undefined });
      },
      () => {
        snap.markSaved();
        setTried(false);
        setNote(exchange ? 'Setup saved.' : 'Exchange created. Open joining when you’re ready for families to see it.');
      },
      startSave
    );
  }

  function draw() {
    run(drawAction, (r) => {
      const o = r.outcome;
      if (o.ok) setNote(`Drawn: ${o.participants} scouts in one loop, ${o.exclusions} ${o.exclusions === 1 ? 'pair' : 'pairs'} kept apart. Nobody has been shown anything yet.`);
      else if (o.reason === 'too_few') setError(`A draw needs at least 3 scouts. ${o.participants} ${o.participants === 1 ? 'has' : 'have'} joined.`);
      else setError(`No loop works with these exclusions. Most boxed in: ${o.stuck.slice(0, 3).join(', ')}. Remove a Keep apart pair and draw again.`);
    });
  }

  function confirmed() {
    const c = confirm;
    setConfirm(null);
    if (!c) return;
    if (c.kind === 'reveal') run(revealAction, () => setNote('Matches are revealed. Each scout taking part now sees who they are buying for.'));
    if (c.kind === 'close') run(closeAction, () => setNote('Exchange closed.'));
    if (c.kind === 'remove') run(() => removeScoutAction(c.personId), () => setNote(`${c.name} is off the list.${status === 'drawn' ? ' The draw was cleared: draw again.' : ''}`));
    if (c.kind === 'drop') run(() => dropScoutAction(c.personId), () => setNote(`${c.name} is marked as dropped out.`));
    if (c.kind === 'send') {
      run(
        async () => {
          setMailMsg({ kind: c.email, tone: 'info', text: `Sending to ${count(c.count)}… keep this page open until it says it’s done.` });
          const r = await emailAction(c.email, true, c.to);
          if (!r.ok) setMailMsg({ kind: c.email, tone: 'error', text: r.error ?? 'That didn’t work.' });
          return r;
        },
        (r) => {
          setPreview(null);
          const missed = r.send.failed.length;
          const kind = c.email;
          if (r.send.status === 'sent' && !missed) setMailMsg({ kind, tone: 'success', text: `Done: sent to ${count(r.send.to.length)}.` });
          else if (missed) setMailMsg({ kind, tone: 'error', text: `Sent to ${r.send.to.length - missed} of ${count(r.send.to.length)}. The mail service refused ${missed}: use “Send to the ${missed} it missed”.` });
          else setMailMsg({ kind, tone: 'error', text: `The email did not go out (${r.send.status}${r.send.detail ? `: ${r.send.detail}` : ''}).` });
        }
      );
    }
  }


  /** Under each email's buttons: its open preview, and a send's progress or result. */
  const mailBox = (kind: 'join' | 'ready') => (
    <>
      {preview?.kind === kind && (
        <Notice variant="info">
          <strong>{preview.subject}</strong> would go to {count(preview.to.length)}.{preview.redirectedTo ? ` On this machine every email is redirected to ${preview.redirectedTo}.` : ''}{' '}
          <Button variant="secondary" size="sm" disabled={pending || preview.to.length === 0} onClick={() => setConfirm({ kind: 'send', email: preview.kind, count: preview.to.length, to: previewTo })}>
            Send…
          </Button>{' '}
          <Button variant="quiet" size="sm" onClick={() => setPreview(null)}>
            Cancel
          </Button>
          <p className={styles.addresses}>{preview.to.join(', ')}</p>
        </Notice>
      )}
      {mailMsg?.kind === kind && <Notice variant={mailMsg.tone}>{mailMsg.text}</Notice>}
    </>
  );

  const next =
    status === 'draft' ? { label: 'Open joining', go: () => run(openJoiningAction, () => setNote('Joining is open. Families see Secret Santa on the Members page now.')) }
    : status === 'open' ? { label: 'Draw', go: draw }
    : status === 'drawn' ? { label: 'Reveal matches…', go: () => setConfirm({ kind: 'reveal' }) }
    : null;

  const right = exchange && (
    <>
      <Badge variant={status === 'revealed' ? 'success' : status === 'draft' ? 'muted' : 'info'}>{STATUS_LABEL[exchange.status]}</Badge>
      {next && (
        <Button variant={snap.dirty ? 'secondary' : 'primary'} disabled={snap.dirty || pending} title={snap.dirty ? 'Save the setup first' : undefined} onClick={next.go}>
          {next.label}
        </Button>
      )}
      <ActionsMenu ariaLabel="More actions" placeholder="More actions…" disabled={pending} options={[{ value: 'close', label: 'Close the exchange…' }]} onAction={() => setConfirm({ kind: 'close' })} />
    </>
  );

  return (
    <>
      <EditBar
        dirty={snap.dirty}
        pending={saving}
        onSave={save}
        onDiscard={() => {
          setDraft(snap.saved);
          setTried(false);
        }}
        blocked={blocked}
        onBlocked={() => setTried(true)}
        saveLabel={exchange ? 'Save changes' : 'Create exchange'}
        savedLabel={exchange ? 'Saved' : 'Create exchange'}
        cleanStatus={exchange ? 'All changes saved' : 'Not created yet'}
        status={tried && blocked ? <SaveProblem reason={firstProblem!} more={Object.keys(problems).length - 1} /> : undefined}
        right={right}
      />

      {error && <Notice variant="error" className={styles.gap}>{error}</Notice>}
      {note && <Notice variant="success" className={styles.gap}>{note}</Notice>}

      <FormSection num={1} title="Setup">
        <div className={styles.fields}>
          <label className={`${styles.field} ${tried && problems.name ? styles.bad : ''}`}>
            <span className={styles.label}>Name</span>
            <input type="text" value={draft.name} maxLength={80} aria-invalid={tried && problems.name ? true : undefined} onChange={(e) => set({ name: e.target.value })} />
            {tried && problems.name && <span className={styles.problem}>{problems.name}</span>}
          </label>
          <label className={styles.field}>
            <span className={styles.label}>Party</span>
            <select value={draft.postId} onChange={(e) => set({ postId: e.target.value })}>
              <option value="">No post linked</option>
              {posts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
            <span className={styles.hint}>Families are told the gift goes to this event.</span>
          </label>
          <div className={`${styles.field} ${tried && problems.budget ? styles.bad : ''}`}>
            <span className={styles.label}>Gift budget, dollars</span>
            <span className={styles.pair}>
              <input type="text" inputMode="decimal" className={styles.money} aria-label="Budget from" aria-invalid={tried && problems.budget ? true : undefined} value={draft.budgetMin} onChange={(e) => set({ budgetMin: e.target.value })} />
              to
              <input type="text" inputMode="decimal" className={styles.money} aria-label="Budget to" aria-invalid={tried && problems.budget ? true : undefined} value={draft.budgetMax} onChange={(e) => set({ budgetMax: e.target.value })} />
            </span>
            {tried && problems.budget && <span className={styles.problem}>{problems.budget}</span>}
          </div>
          <div className={`${styles.field} ${tried && problems.join ? styles.bad : ''}`}>
            <span className={styles.label}>Joining closes</span>
            <span className={styles.pair}>
              <DatePickerField value={draft.joinDate} onChange={(v) => set({ joinDate: v })} aria-label="Joining closes, day" />
              <input type="time" className={styles.time} aria-label="Joining closes, time" value={draft.joinTime} onChange={(e) => set({ joinTime: e.target.value })} />
            </span>
            {tried && problems.join ? <span className={styles.problem}>{problems.join}</span> : <span className={styles.hint}>Central time. After this, only a leader adds or removes a scout.</span>}
          </div>
          <div className={styles.field}>
            <span className={styles.label}>Matches come out</span>
            <span className={styles.pair}>
              <DatePickerField value={draft.revealDate} onChange={(v) => set({ revealDate: v })} aria-label="Matches come out, day" />
            </span>
            <span className={styles.hint}>The day families are told to expect. Nothing happens by itself: you press Reveal matches.</span>
          </div>
        </div>
      </FormSection>

      {view && exchange && (
        <>
          <FormSection num={2} title="Who’s in">
            <p className={styles.lede}>
              <strong>
                {view.counts.joined} of {view.counts.pool}
              </strong>{' '}
              scouts have joined, {view.counts.wishlists} with a wishlist.{view.counts.needBackup > 0 && ` ${view.counts.needBackup} need a backup gift.`} Gift budget {budgetLabel(exchange)}.
            </p>
            {view.rows.length > 0 && (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th>Scout</th>
                      <th>Joined by</th>
                      <th>Wishlist</th>
                      <th>Please avoid</th>
                      <th className="actionsCell" />
                    </tr>
                  </thead>
                  <tbody>
                    {view.rows.map((r) => (
                      <tr key={r.scout.personId} className={r.status === 'active' ? undefined : styles.out}>
                        <td>
                          {r.scout.name} {r.status === 'withdrawn' && <Badge variant="muted">Withdrew</Badge>}
                          {r.status === 'dropped' && <Badge variant="muted">Dropped out</Badge>}
                          {r.needsBackupGift && r.status === 'active' && <Badge variant="warning">Needs a backup gift</Badge>}
                        </td>
                        <td>{r.joinedBy ?? ''}</td>
                        <td className={styles.wish}>{r.wishlist}</td>
                        <td className={styles.wish}>{r.avoid}</td>
                        <td className="actionsCell">
                          {r.status === 'active' && beforeReveal && (
                            <Button variant="quiet" size="sm" disabled={pending} onClick={() => setConfirm({ kind: 'remove', personId: r.scout.personId, name: r.scout.name })}>
                              Remove
                            </Button>
                          )}
                          {r.status === 'active' && status === 'revealed' && (
                            <Button variant="quiet" size="sm" disabled={pending} onClick={() => setConfirm({ kind: 'drop', personId: r.scout.personId, name: r.scout.name })}>
                              Dropped out…
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {beforeReveal && view.notJoined.length > 0 && (
              <div className={styles.row}>
                <select aria-label="Scout to add" value={addId} onChange={(e) => setAddId(e.target.value)}>
                  <option value="">Add a scout…</option>
                  {view.notJoined.map((s) => (
                    <option key={s.personId} value={s.personId}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <Button
                  variant="quiet"
                  size="sm"
                  disabled={!addId || pending}
                  onClick={() =>
                    run(
                      () => addScoutAction(Number(addId)),
                      () => {
                        setAddId('');
                        setNote(status === 'drawn' ? 'Added. The draw was cleared: draw again.' : 'Added.');
                      }
                    )
                  }
                >
                  + Add scout
                </Button>
              </div>
            )}
          </FormSection>

          <FormSection num={3} title="Keep apart">
            <p className={styles.lede}>
              Brothers and sisters are never matched ({view.familyPairs} family {view.familyPairs === 1 ? 'pair' : 'pairs'} among those taking part). Add any other two scouts who shouldn’t draw each other.
            </p>
            {view.manualExclusions.length > 0 && (
              <ul className={styles.plainList}>
                {view.manualExclusions.map((x) => (
                  <li key={`${x.a.personId}-${x.b.personId}`}>
                    <span>
                      {x.a.name} and {x.b.name}
                    </span>
                    {beforeReveal && (
                      <Button variant="quiet" size="sm" disabled={pending} onClick={() => run(() => removeExclusionAction(x.a.personId, x.b.personId))}>
                        Remove
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {beforeReveal && taking.length >= 2 && (
              <div className={styles.row}>
                <select aria-label="First scout" value={apartA} onChange={(e) => setApartA(e.target.value)}>
                  <option value="">Scout…</option>
                  {taking.map((r) => (
                    <option key={r.scout.personId} value={r.scout.personId}>
                      {r.scout.name}
                    </option>
                  ))}
                </select>
                <span className={styles.hint}>and</span>
                <select aria-label="Second scout" value={apartB} onChange={(e) => setApartB(e.target.value)}>
                  <option value="">Scout…</option>
                  {taking
                    .filter((r) => String(r.scout.personId) !== apartA)
                    .map((r) => (
                      <option key={r.scout.personId} value={r.scout.personId}>
                        {r.scout.name}
                      </option>
                    ))}
                </select>
                <Button
                  variant="quiet"
                  size="sm"
                  disabled={!apartA || !apartB || pending}
                  onClick={() =>
                    run(
                      () => addExclusionAction(Number(apartA), Number(apartB)),
                      () => {
                        setApartA('');
                        setApartB('');
                        setNote(status === 'drawn' ? 'Kept apart. The draw was cleared: draw again.' : 'Kept apart.');
                      }
                    )
                  }
                >
                  + Keep apart
                </Button>
              </div>
            )}
          </FormSection>

          <FormSection num={4} title="Draw and reveal">
            <p className={styles.lede}>
              {status === 'draft' && 'Open joining first. Families can’t see Secret Santa until you do.'}
              {status === 'open' && 'When joining has closed, press Draw. The site makes one loop of everyone taking part and tells you only the counts. You can draw again as often as you like before revealing.'}
              {status === 'drawn' && 'Drawn, and nobody has been shown anything. Adding or removing a scout clears the draw. Reveal matches when you’re ready: after that there is no drawing again.'}
              {status === 'revealed' && 'Matches are out. If a scout drops out now, use Dropped out… in Who’s in: nobody is re-drawn, and the scout they were buying for is marked for a backup gift.'}
            </p>
            {status === 'drawn' && (
              <Button disabled={pending || snap.dirty} onClick={draw}>
                Draw again
              </Button>
            )}
          </FormSection>

          <FormSection num={5} title="Emails">
            <p className={styles.lede}>Neither email names a match: keep scouts’ names out of the wording too. Preview shows who it would go to; nothing is sent until you confirm. Wording changes are kept when you save.</p>
            <div className={styles.row}>
              <Button disabled={pending || status !== 'open'} title={status === 'open' ? undefined : 'Sent while joining is open'} onClick={() => run(() => emailAction('join', false), (r) => (setPreview(r.send), setPreviewTo('all'), setMailMsg(null)))}>
                Preview the Join email
              </Button>
              <span className={styles.hint}>
                To every scout family. {lastSent.join ? `Last sent ${lastSent.join.at}.` : 'Not sent yet.'}
                {lastSent.join && lastSent.join.missed > 0 && ` ${count(lastSent.join.missed)} didn’t get it.`}
              </span>
              {lastSent.join && lastSent.join.missed > 0 && (
                <Button variant="quiet" size="sm" disabled={pending || status !== 'open'} onClick={() => run(() => emailAction('join', false, 'missed'), (r) => (setPreview(r.send), setPreviewTo('missed'), setMailMsg(null)))}>
                  Send to the {lastSent.join.missed} it missed…
                </Button>
              )}
            </div>
            {mailBox('join')}
            <EmailWording
              kind="join"
              title="Join email"
              wording={draft.join}
              problem={tried ? problems.joinEmail : undefined}
              onChange={(w) => set({ join: w })}
              exchange={exchange}
              party={view.party}
              pageUrl={pageUrl}
            />
            <div className={styles.row}>
              <Button disabled={pending || status !== 'revealed'} title={status === 'revealed' ? undefined : 'Sent after you reveal the matches'} onClick={() => run(() => emailAction('ready', false), (r) => (setPreview(r.send), setPreviewTo('all'), setMailMsg(null)))}>
                Preview the Match ready email
              </Button>
              <span className={styles.hint}>
                To the families taking part. {lastSent.ready ? `Last sent ${lastSent.ready.at}.` : 'Not sent yet.'}
                {lastSent.ready && lastSent.ready.missed > 0 && ` ${count(lastSent.ready.missed)} didn’t get it.`}
              </span>
              {lastSent.ready && lastSent.ready.missed > 0 && (
                <Button variant="quiet" size="sm" disabled={pending || status !== 'revealed'} onClick={() => run(() => emailAction('ready', false, 'missed'), (r) => (setPreview(r.send), setPreviewTo('missed'), setMailMsg(null)))}>
                  Send to the {lastSent.ready.missed} it missed…
                </Button>
              )}
            </div>
            {mailBox('ready')}
            <EmailWording
              kind="ready"
              title="Match ready email"
              wording={draft.ready}
              problem={tried ? problems.readyEmail : undefined}
              onChange={(w) => set({ ready: w })}
              exchange={exchange}
              party={view.party}
              pageUrl={pageUrl}
            />
          </FormSection>

          {(status === 'drawn' || status === 'revealed') && (
            <FormSection num={6} title="Show matches">
              <p className={styles.lede}>For when something has gone wrong: a lost match, a gift with no name on it. Showing the list is recorded in the audit trail with your name and the reason.</p>
              <div className={styles.row}>
                <input type="text" className={styles.reason} aria-label="Reason" placeholder="Why you need the list" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
                <Button
                  variant="danger"
                  disabled={pending || reason.trim().length < REASON_MIN}
                  title={reason.trim().length < REASON_MIN ? 'Write the reason first' : undefined}
                  onClick={() =>
                    run(
                      () => showMatchesAction(reason),
                      (r) => {
                        setMatches(r.matches);
                        setReason('');
                      }
                    )
                  }
                >
                  Show matches
                </Button>
              </div>
            </FormSection>
          )}
        </>
      )}

      {confirm && (
        <ConfirmDialog
          danger={confirm.kind !== 'send'}
          title={
            confirm.kind === 'reveal' ? 'Reveal the matches?'
            : confirm.kind === 'close' ? 'Close the exchange?'
            : confirm.kind === 'remove' ? `Remove ${confirm.name}?`
            : confirm.kind === 'drop' ? `${confirm.name} dropped out?`
            : `Send to ${count(confirm.count)}?`
          }
          sub={
            confirm.kind === 'reveal' ? `Each of the ${view?.counts.joined ?? 0} scouts taking part will see who they are buying for. After this there is no drawing again, and nobody can be added or removed.`
            : confirm.kind === 'close' ? 'Families stop seeing Secret Santa on the Members page, their match included. Nothing is deleted, but this screen starts over with a new exchange and a closed one can’t be reopened here.'
            : confirm.kind === 'remove' ? `They won’t be matched.${status === 'drawn' ? ' The draw is cleared and you draw again.' : ''} You can add them back before the reveal.`
            : confirm.kind === 'drop' ? 'Nobody is re-drawn. The scout they were buying for is marked for a backup gift, and the scout buying for them is told to bring the gift anyway. This can’t be undone here.'
            : 'The email goes out now.'
          }
          confirmLabel={confirm.kind === 'reveal' ? 'Reveal matches' : confirm.kind === 'close' ? 'Close exchange' : confirm.kind === 'remove' ? 'Remove' : confirm.kind === 'drop' ? 'Mark dropped out' : 'Send'}
          onConfirm={confirmed}
          onCancel={() => setConfirm(null)}
        />
      )}

      {matches && (
        <ConfirmDialog title="Who has whom" sub="Logged. Close this when you’re done: it isn’t kept on the screen." confirmLabel="Close" onConfirm={() => setMatches(null)} onCancel={() => setMatches(null)} single>
          <ul className={styles.matches}>
            {matches.map((m) => (
              <li key={m.giver}>
                {m.giver} → {m.recipient}
              </li>
            ))}
          </ul>
        </ConfirmDialog>
      )}
    </>
  );
}

/** A confirm that names the consequence (D-332). Mounted only while open; Esc and the backdrop cancel. */
function ConfirmDialog({
  title,
  sub,
  confirmLabel,
  danger = false,
  single = false,
  onConfirm,
  onCancel,
  children
}: {
  title: string;
  sub: string;
  confirmLabel: string;
  danger?: boolean;
  /** One button only (a list to read, not a choice). */
  single?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <Dialog ref={ref} danger={danger} aria-label={title} onClose={onCancel}>
      <DialogHeader title={title} sub={sub} />
      <DialogBody>{children ?? null}</DialogBody>
      <DialogActions>
        {!single && (
          <Button variant="secondary" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button variant={danger ? 'dangerSolid' : single ? 'secondary' : 'primary'} size="sm" onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * One email: what families read, and (behind Edit wording) the subject and message a leader can change. Changes
 * are part of the screen's one draft: the bar's Save keeps them, Discard changes throws them away.
 */
function EmailWording({
  kind,
  title,
  wording,
  problem,
  onChange,
  exchange,
  party,
  pageUrl
}: {
  kind: SantaEmailKind;
  title: string;
  wording: SantaWording;
  /** Shown after a Save was tried. */
  problem: string | undefined;
  onChange: (w: SantaWording) => void;
  exchange: Exchange;
  party: Party | null;
  pageUrl: string;
}) {
  const [editing, setEditing] = useState(false);
  const open = editing || problem != null;
  const fallback = defaultWording(kind, exchange.revealAt != null);
  const isDefault = sameWording(wording, fallback);
  // A wording with a problem can't be built: show the last thing that could be.
  const email = santaMessage(kind, wordingProblem(wording) ? null : wording, exchange, party, pageUrl);
  return (
    <figure className={styles.emailText}>
      <figcaption className={styles.emailHead}>
        <span className={styles.emailTitle}>{title}</span>
        <span className={styles.hint}>{isDefault ? 'The site’s wording' : 'Your wording'}</span>
        <Button variant="quiet" size="sm" aria-expanded={open} onClick={() => setEditing(!open)} disabled={problem != null}>
          {open ? 'Done editing' : 'Edit wording'}
        </Button>
      </figcaption>
      {open && (
        <div className={`${styles.wording} ${problem ? styles.bad : ''}`}>
          <label className={styles.field}>
            <span className={styles.label}>Subject</span>
            <input type="text" value={wording.subject} maxLength={SUBJECT_MAX} aria-invalid={problem ? true : undefined} onChange={(e) => onChange({ ...wording, subject: e.target.value })} />
          </label>
          <label className={styles.field}>
            <span className={styles.label}>Message</span>
            <textarea rows={12} value={wording.body} maxLength={BODY_MAX} aria-invalid={problem ? true : undefined} onChange={(e) => onChange({ ...wording, body: e.target.value })} />
          </label>
          {problem && <span className={styles.problem}>{problem}</span>}
          <p className={styles.hint}>
            A blank line starts a new paragraph; lines starting “- ” make a list; {'{button}'} on its own line places the button. These fill in from the setup: {'{party}'}, {'{budget}'}, {'{join_by}'}, {'{join_day}'}, {'{reveal_day}'}.
          </p>
          <div>
            <Button variant="quiet" size="sm" disabled={isDefault} onClick={() => onChange(fallback)}>
              Use the site’s wording
            </Button>
          </div>
        </div>
      )}
      <p className={styles.emailSubject}>
        <span className={styles.hint}>Subject</span> {email.subject}
      </p>
      <p className={styles.emailBody}>{email.text}</p>
    </figure>
  );
}
