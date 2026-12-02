'use client';

/**
 * The calendar list's two row flows that need more than a click — Clone (a
 * dialog asking for the new date) and Merge (an inline panel: pick a target,
 * preview, confirm). Moved out of calendar-editor.tsx (Posts Phase 4a) so the
 * Posts list runs the same flows on its dated rows instead of a second copy.
 */

import { useState, useTransition } from 'react';
import { DatePickerField } from '../_components/date-picker-field';
import { Notice } from '../_components/notice';
import { DialogHeader, DialogBody, DialogActions } from '../_components/dialog';
import { Button } from '../../_components/button';
import type { CalendarEntryMergePlan } from '@/lib/calendar-admin';
import { fmtDate } from '@/lib/format-date';
import { suggestCloneTitle } from '@/lib/post-recap';
import styles from './calendar.module.css';

type ActionResult = { ok: boolean; error?: string };
export type CloneResult = { ok: boolean; error?: string; id?: number };
export type MergeResult = ActionResult & { needsConfirm?: boolean; plan?: CalendarEntryMergePlan };

/** The least an entry needs to be cloned or merged from a list. */
export interface EntryRef {
  id: number;
  title: string;
}

export interface MergeTarget extends EntryRef {
  entry_date: string;
}

/**
 * Clone dialog — the title (a suggestion: next year when it has one, Posts decision 18) and the date, because
 * everything else comes along.
 *
 * Cloning is the primary way entries get created now (Patrick, 2026-08-14):
 * find the campout or meeting that most resembles what you want, copy it whole,
 * then clean it up. So the dialog does not ask WHAT to copy — it copies
 * everything structural and drops every person — it only asks WHEN.
 */
export function CloneForm({
  source,
  onClone,
  onClose,
  onDone
}: {
  source: EntryRef;
  onClone: (fd: FormData) => Promise<CloneResult>;
  onClose: () => void;
  onDone: (id: number) => void;
}) {
  const [date, setDate] = useState('');
  const [title, setTitle] = useState(() => suggestCloneTitle(source.title));
  const [err, setErr] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function submit() {
    setErr(null);
    const fd = new FormData();
    fd.set('source_id', String(source.id));
    fd.set('entry_date', date);
    fd.set('title', title);
    startTransition(async () => {
      const res = await onClone(fd);
      if (!res.ok || !res.id) {
        setErr(res.error ?? 'Could not copy that entry.');
        return;
      }
      // A partial copy still opens — the leader can see and fix what is
      // missing, which beats being told nothing happened.
      onDone(res.id);
    });
  }

  return (
    <>
      <DialogHeader
        title={`Clone: ${source.title}`}
        sub="The write-up, agenda shape and signup structure come along. People never do — no
          claims, no payments, no assigned scouts or leaders. A copied signup starts closed until
          you open it."
      />

      <DialogBody>
      <div className={styles.fieldGrid}>
        <label className={styles.editField}>
          <span className={styles.editLabel}>Title for the copy</span>
          <input className={styles.editInput} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className={styles.editField}>
          <span className={styles.editLabel}>Date for the copy</span>
          <DatePickerField value={date} onChange={setDate} />
        </label>
      </div>

      <p className={`${styles.muted} ${styles.mutedFootnote}`}>
        Dates that hang off the event move with it: a multi-day span keeps its length, and a signup
        deadline set ten days before stays ten days before.
      </p>

      {err && <Notice>{err}</Notice>}
      </DialogBody>

      <DialogActions>
        <Button size="sm" onClick={onClose} disabled={isPending}>
          Cancel
        </Button>
        <Button
          variant="primary"
          onClick={submit}
          disabled={isPending || !date.trim()}
        >
          {isPending ? 'Copying…' : 'Clone and open'}
        </Button>
      </DialogActions>
    </>
  );
}

/**
 * Merge — the alternative to Delete for genuine duplicates. The source is
 * always the entry that goes away (loseId); the target is the one it merges
 * into (keepId). Two stages, like the delete confirm: a preview (plan=null →
 * plan set) reports exactly what would move before anything happens, then a
 * second click actually executes it. `targets` null = still loading.
 */
export function MergePanel({
  source,
  targets,
  onMerge,
  onCancel,
  onDone
}: {
  source: EntryRef;
  targets: MergeTarget[] | null;
  onMerge: (keepId: number, loseId: number, confirm?: boolean) => Promise<MergeResult>;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [target, setTarget] = useState<number | ''>('');
  const [preview, setPreview] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [, startTransition] = useTransition();

  /** First click previews (dry run); once a plan is showing, the same
   *  button becomes the real confirm — mirrors the delete flow's two
   *  stages, laid out inline since the target picker needs its own row. */
  function submit() {
    if (target === '') return;
    const keepId = target;
    setBusy(true);
    setErr(null);
    startTransition(async () => {
      const res = await onMerge(keepId, source.id, preview !== null);
      setBusy(false);
      if (res.ok) {
        onDone();
        return;
      }
      if (res.needsConfirm) {
        setPreview(res.error ?? 'Ready to merge.');
        return;
      }
      // A real conflict (e.g. both sides have their own signup) — blocking,
      // no confirm step to offer.
      setPreview(null);
      setErr(res.error ?? 'Could not merge.');
    });
  }

  return (
    <>
      <p>
        Merge <strong>&ldquo;{source.title}&rdquo;</strong> into another entry. Its
        attendance and ledger credit move onto the entry you pick below (duplicates are
        dropped/superseded, not doubled); &ldquo;{source.title}&rdquo; is then removed.
      </p>
      <div className={styles.addRow}>
        <select
          value={target}
          aria-label={`Merge ${source.title} into`}
          disabled={busy || preview !== null || targets === null}
          onChange={(e) => {
            setTarget(e.target.value ? Number(e.target.value) : '');
            setPreview(null);
            setErr(null);
          }}
        >
          <option value="">{targets === null ? 'Loading entries…' : 'Merge into…'}</option>
          {(targets ?? [])
            .filter((r) => r.id !== source.id)
            .sort((a, b) => (a.entry_date < b.entry_date ? 1 : -1))
            .map((r) => (
              <option key={r.id} value={r.id}>
                {r.title} — {fmtDate(r.entry_date)}
              </option>
            ))}
        </select>
        <Button size="sm" onClick={submit} disabled={target === '' || busy}>
          {busy ? '…' : preview !== null ? 'Confirm merge' : 'Preview merge'}
        </Button>
        <Button size="sm" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
      {preview !== null && <p className={styles.panelHint}>{preview}</p>}
      {err && <p className={styles.err}>{err}</p>}
    </>
  );
}
