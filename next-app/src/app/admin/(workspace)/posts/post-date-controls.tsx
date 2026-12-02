'use client';

/**
 * Add a date / Remove the date (Plans/Posts.md, Phase 4b). A story grows into a dated post — onto the calendar, with
 * the Signup and Agenda tabs — and a dated post with nothing hanging off its date can go back to being a story. Each
 * opens a dialog that says what will happen; the server re-checks every rule and says why when it refuses.
 */
import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '../../_components/button';
import { Dialog, DialogActions, DialogBody, DialogHeader } from '../_components/dialog';
import { DatePickerField } from '../_components/date-picker-field';
import { addPostDate, removePostDate } from './actions';
import styles from './post-date-controls.module.css';

export function AddDateButton({ postId, unsaved }: { postId: number; unsaved: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [date, setDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [onCalendar, setOnCalendar] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const submit = () =>
    start(async () => {
      const res = await addPostDate(postId, { date, endDate, startTime, endTime, onCalendar });
      if (!res.ok) return setError(res.error ?? 'Could not add the date.');
      ref.current?.close();
      // Dated posts open in the workbench, where the Signup and Agenda tabs are.
      router.push(`/admin/calendar/${postId}`);
    });

  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => (setError(null), ref.current?.showModal())}>
        Add a date…
      </Button>
      <Dialog ref={ref} onClose={() => setError(null)}>
        <DialogHeader
          title="Add a date"
          sub="The story stays as it is and keeps its address. With a date it can go on the troop calendar and take a signup or an agenda."
        />
        <DialogBody>
          {unsaved && <p className={styles.warn}>Save your changes to the story first: adding a date opens the post in its event editor.</p>}
          <div className={styles.grid}>
            <label className={styles.field}>
              <span className="adminLabel">Date</span>
              <DatePickerField value={date} onChange={setDate} />
            </label>
            <label className={styles.field}>
              <span className="adminLabel">Last day (optional)</span>
              <DatePickerField value={endDate} onChange={setEndDate} />
            </label>
            <label className={styles.field}>
              <span className="adminLabel">Starts (optional)</span>
              <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            </label>
            <label className={styles.field}>
              <span className="adminLabel">Ends (optional)</span>
              <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
            </label>
          </div>
          <label className={styles.check}>
            <input type="checkbox" checked={onCalendar} onChange={(e) => setOnCalendar(e.target.checked)} />
            Show it on the troop calendar
          </label>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
        </DialogBody>
        <DialogActions>
          <Button variant="quiet" onClick={() => ref.current?.close()} disabled={pending}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} disabled={pending || unsaved}>
            {pending ? 'Adding…' : 'Add the date'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

export function RemoveDateButton({ postId }: { postId: number }) {
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const submit = () =>
    start(async () => {
      const res = await removePostDate(postId);
      if (!res.ok) return setError(res.error ?? 'Could not remove the date.');
      ref.current?.close();
      // Without a date it is a story again, edited in the story editor.
      router.push(`/admin/news/articles/${postId}`);
    });

  return (
    <>
      <Button size="sm" variant="quiet" onClick={() => (setError(null), ref.current?.showModal())}>
        Remove the date…
      </Button>
      <Dialog ref={ref} danger onClose={() => setError(null)}>
        <DialogHeader
          title="Remove the date?"
          sub="It comes off the troop calendar and goes back to being a news story, at the same address. Allowed only while nothing depends on the date: no signup, agenda, attendance, money or menu."
        />
        <DialogBody>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
        </DialogBody>
        <DialogActions>
          <Button variant="quiet" onClick={() => ref.current?.close()} disabled={pending}>
            Keep the date
          </Button>
          <Button variant="dangerSolid" onClick={submit} disabled={pending}>
            {pending ? 'Removing…' : 'Remove the date'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
