'use client';

/** Every pop-up on the month screen. Each asks one question, names what will happen, and closes when the save lands. */
import { useId, useState } from 'react';
import type { AllyAccount } from '@/lib/bank-ally';
import type { Bucket } from '@/lib/buckets';
import type { TransactionKindRow } from '@/lib/finance';
import { accountName, money, signedMoney, type MonthView, type ViewRow } from '@/lib/bank-recon-month';
import { fmtDate } from '@/lib/format-date';
import { BucketPicker } from '../../../_components/bucket-picker';
import { DialogActions, DialogBody } from '../../../_components/dialog';
import { Notice } from '../../../_components/notice';
import { SaveButton } from '../../../_components/save-state';
import { Button } from '../../../../_components/button';
import type { Fix } from '../actions';
import { Modal } from '../modal';
import { parseMoney } from '../parse-money';
import styles from '../reconcile.module.css';

export type DialogState = { kind: 'add' | 'void' | 'back'; row: ViewRow } | { kind: 'finish' | 'close' | 'reopen' | 'edit' | 'delete' | 'old' | 'earlier' };

interface Props {
  state: DialogState;
  view: MonthView;
  buckets: readonly Bucket[];
  kinds: readonly TransactionKindRow[];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onFix: (fix: Fix, say: string) => void;
  onFinish: (reason: string | null, coversMonth: boolean) => void;
}

export function MonthDialog(p: Props) {
  switch (p.state.kind) {
    case 'add': return <AddDialog {...p} row={p.state.row} />;
    case 'void': return <VoidDialog {...p} row={p.state.row} />;
    case 'back': return <BackDialog {...p} row={p.state.row} />;
    case 'finish': return <FinishDialog {...p} />;
    case 'close': return <CloseDialog {...p} />;
    case 'reopen': return <ReopenDialog {...p} />;
    case 'edit': return <EditDialog {...p} />;
    case 'delete': return <DeleteDialog {...p} />;
    case 'old': return <OldAccountDialog {...p} />;
    case 'earlier': return <EarlierDialog {...p} />;
  }
}

function Foot({ busy, onClose, children }: { busy: boolean; onClose: () => void; children?: React.ReactNode }) {
  return <DialogActions><Button disabled={busy} onClick={onClose}>{children ? 'Cancel' : 'Close'}</Button>{children}</DialogActions>;
}
const entryName = (r: ViewRow) => r.ledger[0].memo ?? r.ledger[0].kindLabel;

function AddDialog({ row, view, buckets, kinds, busy, error, onClose, onFix }: Props & { row: ViewRow }) {
  const id = useId();
  const b = row.bank[0];
  const interest = /\binterest\b/i.test(b.description);
  const [kind, setKind] = useState(interest && kinds.some((k) => k.code === 'interest') ? 'interest' : '');
  const [memo, setMemo] = useState(interest ? 'Interest' : b.description);
  const [bucketId, setBucketId] = useState<number | null>(null);
  const [tried, setTried] = useState(false);
  const bad = tried && !kind;
  function save() {
    if (!kind) {
      setTried(true);
      document.getElementById(id)?.focus();
      return;
    }
    onFix({ op: 'add_entry', bankRowId: b.id, kind, memo, bucketId }, 'Added to the ledger. Undo is under Sorted out.');
  }
  return (
    <Modal title="Add to ledger" sub={`${b.description}, ${accountName(b.account)}`} busy={busy} onClose={onClose}>
      <DialogBody>
        {error && <Notice>{error}</Notice>}
        <div className={styles.fields}>
          <label className="adminLabel">Date<input type="text" readOnly value={fmtDate(b.date)} /></label>
          <label className="adminLabel">Amount<input type="text" readOnly value={money(b.amount)} /></label>
          <div>
            <label className="adminLabel" htmlFor={id}>Kind</label>
            <select id={id} value={kind} aria-invalid={bad} aria-describedby={bad ? `${id}e` : undefined} onChange={(e) => setKind(e.target.value)}>
              <option value="">Choose a kind</option>
              {kinds.map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}
            </select>
            {bad && <span id={`${id}e`} className={styles.bad}>Choose a kind.</span>}
          </div>
          <BucketPicker id={`${id}b`} label="Bucket" buckets={buckets} value={bucketId} onChange={setBucketId} />
          <label className={`adminLabel ${styles.fullField}`}>Memo<input type="text" value={memo} maxLength={500} onChange={(e) => setMemo(e.target.value)} /></label>
        </div>
        <p>Date and amount come from the bank.{view.old.canClose && b.amount > 0 && row.canBeOldMoney ? ' If this deposit moved money over from the old account, cancel and mark it that way instead.' : ''}</p>
      </DialogBody>
      <Foot busy={busy} onClose={onClose}><Button variant="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Add to ledger'}</Button></Foot>
    </Modal>
  );
}

function VoidDialog({ row, view, busy, error, onClose, onFix }: Props & { row: ViewRow }) {
  const l = row.ledger[0];
  const whole = l.transferInBank;
  return (
    <Modal title={whole ? 'Void this transfer?' : 'Void this ledger entry?'} danger busy={busy} onClose={onClose}>
      <DialogBody>
        {error && <Notice>{error}</Notice>}
        <p><strong>{entryName(row)}, {money(l.amount)}</strong> (#{l.id})</p>
        <p>{whole ? 'Both halves of the transfer stay in the ledger, crossed out, and stop counting toward the balances.' : 'It stays in the ledger, crossed out, and stops counting toward the balance.'}</p>
      </DialogBody>
      <Foot busy={busy} onClose={onClose}>
        <Button variant="dangerSolid" disabled={busy} onClick={() => onFix({ op: 'void_entry', month: view.month, transactionId: l.id }, 'Voided. Undo is under Sorted out.')}>{busy ? 'Saving…' : whole ? 'Void transfer' : 'Void entry'}</Button>
      </Foot>
    </Modal>
  );
}

function BackDialog({ row, view, busy, error, onClose, onFix }: Props & { row: ViewRow }) {
  const l = row.ledger[0]; // The entry that changed; any others in the same match follow it.
  const [title, words, button] =
    row.back === 'amount' ? ['Change the ledger back?', `goes from ${money(l.amount)} to ${money(row.backTo!)}.`, 'Change it back']
    : row.back === 'restore' ? ['Restore this entry?', `counts toward the balance again, at ${money(row.backTo ?? l.amount)}.`, 'Restore entry']
    : row.back === 'void' ? ['Void this entry?', 'stays in the ledger, crossed out, and stops counting toward the balance.', 'Void entry']
    : row.back === 'wait' ? ['Wait for the bank again?', 'goes back to waiting for the bank, as it was when this month was reconciled.', 'Wait for the bank']
    : ['Change the ledger back?', 'goes back to the date and account it had when this month was reconciled.', 'Change it back'];
  return (
    <Modal title={title} danger={row.back === 'void'} busy={busy} onClose={onClose}>
      <DialogBody>
        {error && <Notice>{error}</Notice>}
        <p><strong>{l.memo ?? l.kindLabel}</strong> (#{l.id}) {words}</p>
      </DialogBody>
      <Foot busy={busy} onClose={onClose}>
        <Button variant={row.back === 'void' ? 'dangerSolid' : 'primary'} disabled={busy} onClick={() => onFix({ op: 'change_back', month: view.month, transactionId: l.id }, 'Changed back.')}>{busy ? 'Saving…' : button}</Button>
      </Foot>
    </Modal>
  );
}

/** Only asked when the files stop before the month does. */
function Covers({ view, checked, bad, onChange, id }: { view: MonthView; checked: boolean; bad: boolean; onChange: (v: boolean) => void; id: string }) {
  if (!view.partial) return null;
  return (
    <>
      <label className={styles.check}>
        <input id={id} type="checkbox" checked={checked} aria-invalid={bad} aria-describedby={bad ? `${id}x` : undefined} onChange={(e) => onChange(e.target.checked)} />
        Both files include everything through the end of the month
      </label>
      {bad && <span id={`${id}x`} className={styles.bad} role="alert">Confirm this, or upload a later file first.</span>}
    </>
  );
}

function FinishDialog({ view, busy, error, onClose, onFinish }: Props) {
  const id = useId();
  const [covers, setCovers] = useState(false);
  const [tried, setTried] = useState(false);
  const n = view.sum?.waitingCount ?? 0;
  function save() {
    if (view.partial && !covers) {
      setTried(true);
      document.getElementById(id)?.focus();
      return;
    }
    onFinish(null, covers);
  }
  return (
    <Modal title={`Mark ${view.name} reconciled?`} busy={busy} onClose={onClose}>
      <DialogBody>
        {error && <Notice>{error}</Notice>}
        <p>The bank and the ledger agree at <strong>{money(view.sum?.bank ?? 0)}</strong>.</p>
        {n > 0 && <p>{n} {n === 1 ? 'entry is' : 'entries are'} waiting for the bank and {n === 1 ? 'carries' : 'carry'} into next month.</p>}
        <p>If a ledger entry in this month changes later, the month will be flagged.</p>
        <Covers view={view} id={id} checked={covers} bad={tried && !covers} onChange={setCovers} />
      </DialogBody>
      <Foot busy={busy} onClose={onClose}><Button variant="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Mark reconciled'}</Button></Foot>
    </Modal>
  );
}

function CloseDialog({ view, busy, error, onClose, onFinish }: Props) {
  const id = useId();
  const [reason, setReason] = useState('');
  const [covers, setCovers] = useState(false);
  const [tried, setTried] = useState(false);
  const badReason = tried && !reason.trim();
  function save() {
    if (!reason.trim() || (view.partial && !covers)) {
      setTried(true);
      document.getElementById(reason.trim() ? `${id}c` : id)?.focus();
      return;
    }
    onFinish(reason.trim(), covers);
  }
  return (
    <Modal title="Close with a difference?" busy={busy} onClose={onClose}>
      <DialogBody>
        {error && <Notice>{error}</Notice>}
        <p><strong>{money(Math.abs(view.unexplained ?? 0))}</strong> will stay unexplained. No balancing entry is added to the ledger.</p>
        <label className="adminLabel">
          Why are you closing it?
          <textarea id={id} rows={3} maxLength={1000} value={reason} aria-invalid={badReason} aria-describedby={badReason ? `${id}x` : undefined} onChange={(e) => setReason(e.target.value)} />
        </label>
        {badReason && <span id={`${id}x`} className={styles.bad} role="alert">Say why, so the next treasurer knows.</span>}
        <Covers view={view} id={`${id}c`} checked={covers} bad={tried && !covers} onChange={setCovers} />
      </DialogBody>
      <Foot busy={busy} onClose={onClose}><Button variant="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Close month'}</Button></Foot>
    </Modal>
  );
}

function ReopenDialog({ view, busy, error, onClose, onFix }: Props) {
  return (
    <Modal title={`Reopen ${view.name}?`} busy={busy} onClose={onClose}>
      <DialogBody>
        {error && <Notice>{error}</Notice>}
        <p>You can change its matches again. It will show as not reconciled until you finish it.</p>
      </DialogBody>
      <Foot busy={busy} onClose={onClose}><Button variant="primary" disabled={busy} onClick={() => onFix({ op: 'reopen', month: view.month }, `${view.name} is open again.`)}>{busy ? 'Saving…' : 'Reopen month'}</Button></Foot>
    </Modal>
  );
}

function DeleteDialog({ view, busy, error, onClose, onFix }: Props) {
  return (
    <Modal title={`Delete ${view.name} statement?`} danger busy={busy} onClose={onClose}>
      <DialogBody>
        {error && <Notice>{error}</Notice>}
        <p>This removes the month’s bank rows and matches. Your ledger doesn’t change: entries you added, fixed or voided here stay that way.</p>
      </DialogBody>
      <Foot busy={busy} onClose={onClose}><Button variant="dangerSolid" disabled={busy} onClick={() => onFix({ op: 'delete_month', month: view.month }, `${view.name} statement deleted.`)}>{busy ? 'Saving…' : 'Delete statement'}</Button></Foot>
    </Modal>
  );
}

function EditDialog({ view, busy, error, onClose, onFix }: Props) {
  const id = useId();
  const open = view.finishedAt === null;
  const first = view.previousMonth === null;
  const saved = { note: view.note ?? '', ends: view.accounts.map((a) => a.end.toFixed(2)), starts: view.accounts.map((a) => a.start.toFixed(2)) };
  const [note, setNote] = useState(saved.note);
  const [ends, setEnds] = useState(saved.ends);
  const [starts, setStarts] = useState(saved.starts);
  const [tried, setTried] = useState(false);
  const moved = open && (ends.some((x, i) => x !== saved.ends[i]) || starts.some((x, i) => x !== saved.starts[i]));
  const dirty = moved || note !== saved.note;
  const bad = (list: string[], i: number) => tried && parseMoney(list[i]) === null;
  function save() {
    const at = [...ends.map((x, i) => [x, `${id}e${i}`]), ...starts.map((x, i) => [x, `${id}s${i}`])].find(([x]) => parseMoney(x) === null);
    if (at) {
      setTried(true);
      document.getElementById(at[1])?.focus();
      return;
    }
    const balances: { account: AllyAccount; start: number; end: number }[] = view.accounts.map((a, i) => ({ account: a.account, start: parseMoney(starts[i])!, end: parseMoney(ends[i])! }));
    onFix({ op: 'edit_month', month: view.month, note, ...(moved ? { balances } : {}) }, 'Saved.');
  }
  const box = (label: string, key: string, list: string[], set: (v: string[]) => void, i: number) => (
    <div key={key}>
      <label className="adminLabel" htmlFor={key}>{label}</label>
      <input id={key} type="text" inputMode="decimal" autoComplete="off" value={list[i]} aria-invalid={bad(list, i)} aria-describedby={bad(list, i) ? `${key}x` : undefined} onChange={(e) => set(list.map((x, k) => (k === i ? e.target.value : x)))} />
      {bad(list, i) && <span id={`${key}x`} className={styles.bad}>Enter a dollar amount.</span>}
    </div>
  );
  return (
    <Modal title={`Edit ${view.name}`} busy={busy} onClose={onClose}>
      <DialogBody>
        {error && <Notice>{error}</Notice>}
        <div className={styles.fields}>
          {open && first && view.accounts.map((a, i) => box(`${accountName(a.account)} starting balance`, `${id}s${i}`, starts, setStarts, i))}
          {open && view.accounts.map((a, i) => box(`${accountName(a.account)} ending balance`, `${id}e${i}`, ends, setEnds, i))}
          <label className={`adminLabel ${styles.fullField}`}>Note<textarea rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        </div>
      </DialogBody>
      <Foot busy={busy} onClose={onClose}><SaveButton dirty={dirty} pending={busy} onClick={save} /></Foot>
    </Modal>
  );
}

function OldAccountDialog({ view, busy, error, onClose, onFix }: Props) {
  const [reason, setReason] = useState('');
  // The remainder as an unexplained amount: negative when the bank got less than the ledger had.
  const gap = Math.round(-(view.sum?.stillToCome ?? 0) * 100) / 100;
  const accept = reason.trim() !== '';
  return (
    <Modal title="Is that all the money from the old account?" busy={busy} onClose={onClose}>
      <DialogBody>
        {error && <Notice>{error}</Notice>}
        {gap === 0 ? <p>What arrived matches what the ledger had before {fmtDate(view.old.firstDay)}, to the cent.</p> : (
          <>
            <p><strong>{money(Math.abs(gap))}</strong> {gap < 0 ? `of what the ledger had before ${fmtDate(view.old.firstDay)} never arrived.` : 'more arrived than the ledger had.'} It will show in {view.name} as {signedMoney(gap)} unexplained, unless you accept it here.</p>
            <label className="adminLabel">
              Why the difference is all right
              <textarea rows={3} maxLength={1000} value={reason} placeholder="Leave blank to keep it as a difference to look into" onChange={(e) => setReason(e.target.value)} />
            </label>
            <p>Nothing is added to the ledger either way.</p>
          </>
        )}
      </DialogBody>
      <Foot busy={busy} onClose={onClose}>
        <Button variant="primary" disabled={busy} onClick={() => onFix({ op: 'old_money_done', month: view.month, state: 'closed', accepted: accept ? gap : 0, reason }, 'The old account is settled.')}>
          {busy ? 'Saving…' : gap !== 0 && accept ? 'Accept and finish' : 'That’s all of it'}
        </Button>
      </Foot>
    </Modal>
  );
}

function EarlierDialog({ view, busy, error, onClose, onFix }: Props) {
  const name = fmtDate(view.old.firstDay);
  return (
    <Modal title={`Entries from before ${name}`} sub="Mark a check that hadn’t been cashed, or a deposit that hadn’t landed, when the Ally accounts opened." busy={busy} onClose={onClose}>
      <DialogBody>
        {error && <Notice>{error}</Notice>}
        <ul className={styles.earlier}>
          {[...view.earlier].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).map((l) => (
            <li key={l.id}>
              <span>{fmtDate(l.date)}</span>
              <span>{l.memo ?? l.kindLabel} <small>#{l.id} · {l.kindLabel}</small></span>
              <strong>{money(l.amount)}</strong>
              <Button disabled={busy} aria-label={`Still on its way: ${l.memo ?? l.kindLabel}`} onClick={() => onFix({ op: 'wait', month: view.month, transactionId: l.id }, 'Waiting for the bank.')}>Still on its way</Button>
            </li>
          ))}
        </ul>
      </DialogBody>
      <Foot busy={busy} onClose={onClose} />
    </Modal>
  );
}
