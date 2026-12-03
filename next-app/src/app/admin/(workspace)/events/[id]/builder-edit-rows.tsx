'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { updateQuestion, updateGroupSet } from '../actions';
import { SaveButton, SaveProblem } from '../../_components/save-state';
import styles from '../events-admin.module.css';
import marks from '../../_components/save-state.module.css';

/**
 * Inline edit rows for a signup's questions and assignment sets (Plans/Completed/Posts.md decision 20: both could only be
 * removed, never edited). Same shape as the price and job rows: the row swaps for its fields, Save is dirty-gated
 * and stays enabled while incomplete ("Can't save yet"), Cancel discards, and a refusal shows in the row.
 */

type InputType = 'text' | 'number' | 'choice';
type Who = 'scouts' | 'adults' | 'both';

export interface QuestionRowData {
  id: number;
  prompt: string;
  input_type: InputType;
  choices: string[];
  applies_to: Who;
  required: boolean;
  leader_only: boolean;
}

export function QuestionEditRow({
  question,
  signupId,
  calendarEntryId,
  colSpan,
  onClose
}: {
  question: QuestionRowData;
  signupId: number;
  calendarEntryId: number;
  colSpan: number;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const initial = {
    prompt: question.prompt,
    input_type: question.input_type,
    choices: question.choices.join(', '),
    applies_to: question.applies_to,
    required: question.required,
    leader_only: question.leader_only
  };
  const [draft, setDraft] = useState(initial);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const choiceList = draft.choices.split(',').map((c) => c.trim()).filter(Boolean);
  const promptBlank = !draft.prompt.trim();
  const choicesMissing = draft.input_type === 'choice' && choiceList.length === 0;
  const problem = promptBlank ? 'a question needs a prompt' : choicesMissing ? 'a pick-one question needs options' : null;

  return (
    <tr className={styles.editRow}>
      <td colSpan={colSpan}>
        <div className={styles.addRow}>
          <input
            aria-label="Question"
            value={draft.prompt}
            aria-invalid={tried && promptBlank ? true : undefined}
            className={tried && promptBlank ? marks.bad : undefined}
            onChange={(e) => setDraft((d) => ({ ...d, prompt: e.target.value }))}
          />
          <select
            aria-label="Kind of answer"
            value={draft.input_type}
            onChange={(e) => setDraft((d) => ({ ...d, input_type: e.target.value as InputType }))}
          >
            <option value="text">Short text</option>
            <option value="number">Number</option>
            <option value="choice">Pick one</option>
          </select>
          {draft.input_type === 'choice' && (
            <input
              aria-label="Options, comma separated"
              placeholder="Options, comma separated"
              value={draft.choices}
              aria-invalid={tried && choicesMissing ? true : undefined}
              className={tried && choicesMissing ? marks.bad : undefined}
              onChange={(e) => setDraft((d) => ({ ...d, choices: e.target.value }))}
            />
          )}
          <select
            aria-label="Who is asked"
            value={draft.applies_to}
            onChange={(e) => setDraft((d) => ({ ...d, applies_to: e.target.value as Who }))}
          >
            <option value="both">Everyone</option>
            <option value="scouts">Scouts</option>
            <option value="adults">Adults</option>
          </select>
          <label className={styles.inlineChk}>
            <input
              type="checkbox"
              checked={draft.required && !draft.leader_only}
              disabled={draft.leader_only}
              onChange={(e) => setDraft((d) => ({ ...d, required: e.target.checked }))}
            />
            required
          </label>
          <label className={styles.inlineChk}>
            <input
              type="checkbox"
              checked={draft.leader_only}
              onChange={(e) => setDraft((d) => ({ ...d, leader_only: e.target.checked }))}
            />
            leader only
          </label>
          <SaveButton
            dirty={dirty}
            pending={pending}
            blocked={problem !== null}
            onBlocked={() => setTried(true)}
            onClick={() =>
              start(async () => {
                setError(null);
                const res = await updateQuestion(question.id, signupId, calendarEntryId, {
                  prompt: draft.prompt,
                  input_type: draft.input_type,
                  choices: choiceList,
                  applies_to: draft.applies_to,
                  required: draft.required,
                  leader_only: draft.leader_only
                });
                if (!res.ok) {
                  setError(res.error ?? 'Could not save the question.');
                  return;
                }
                onClose();
                router.refresh();
              })
            }
          />
          {tried && problem && <SaveProblem reason={problem} />}
          <button type="button" className={styles.rowDel} onClick={onClose}>
            Cancel
          </button>
        </div>
        {error && (
          <p className={styles.err} role="alert">
            {error}
          </p>
        )}
      </td>
    </tr>
  );
}

export interface SetRowData {
  id: number;
  label: string;
  default_capacity: number | null;
}

export function SetEditRow({
  set,
  signupId,
  calendarEntryId,
  colSpan,
  onClose
}: {
  set: SetRowData;
  signupId: number;
  calendarEntryId: number;
  colSpan: number;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const initial = { label: set.label, capacity: set.default_capacity != null ? String(set.default_capacity) : '' };
  const [draft, setDraft] = useState(initial);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = draft.label !== initial.label || draft.capacity !== initial.capacity;
  const labelBlank = !draft.label.trim();

  return (
    <tr className={styles.editRow}>
      <td colSpan={colSpan}>
        <div className={styles.addRow}>
          <input
            aria-label="Set label"
            value={draft.label}
            aria-invalid={tried && labelBlank ? true : undefined}
            className={tried && labelBlank ? marks.bad : undefined}
            onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
          />
          <input
            type="number"
            min={1}
            aria-label="Capacity per group"
            placeholder="Capacity (optional)"
            value={draft.capacity}
            onChange={(e) => setDraft((d) => ({ ...d, capacity: e.target.value }))}
          />
          <SaveButton
            dirty={dirty}
            pending={pending}
            blocked={labelBlank}
            onBlocked={() => setTried(true)}
            onClick={() =>
              start(async () => {
                setError(null);
                const res = await updateGroupSet(set.id, signupId, calendarEntryId, {
                  label: draft.label,
                  defaultCapacity: draft.capacity ? Number(draft.capacity) : null
                });
                if (!res.ok) {
                  setError(res.error ?? 'Could not save the set.');
                  return;
                }
                onClose();
                router.refresh();
              })
            }
          />
          {tried && labelBlank && <SaveProblem reason="a set needs a label" />}
          <button type="button" className={styles.rowDel} onClick={onClose}>
            Cancel
          </button>
        </div>
        {error && (
          <p className={styles.err} role="alert">
            {error}
          </p>
        )}
      </td>
    </tr>
  );
}
