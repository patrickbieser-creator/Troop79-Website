'use client';

/**
 * Upload bank files (Plans/Bank-Reconciliation.md, "Upload"): choose Ally's CSVs, check what was read, say what each
 * balance was, save. Nothing is written before Save and compare, and the server reads the files again when it saves.
 */
import { startTransition, useEffect, useId, useRef, useState, useTransition, type DragEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { AllyAccount } from '@/lib/bank-ally';
import { accountName, BANK_ACCOUNTS, lastDayOf, money, monthName } from '@/lib/bank-recon-month';
import { fmtDate } from '@/lib/format-date';
import { DatePickerField } from '../../_components/date-picker-field';
import { DialogActions, DialogBody } from '../../_components/dialog';
import { Notice } from '../../_components/notice';
import { Button } from '../../../_components/button';
import { previewUploadAction, saveUploadAction, type FilePreview, type UploadChoice } from './actions';
import { Modal } from './modal';
import { parseMoney } from './parse-money';
import styles from './reconcile.module.css';

export function UploadButton({ label = 'Upload bank files', variant = 'primary' }: { label?: string; variant?: 'primary' | 'quiet' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>{label}</Button>
      {open && <UploadDialog onClose={() => setOpen(false)} />}
    </>
  );
}

interface Draft {
  account: AllyAccount | null;
  through: string;
  balance: string;
  start: string;
}
type Preview = { today: string; files: FilePreview[]; hasBalance: Record<AllyAccount, boolean> };
const LOST = 'The files didn’t get through. Check your connection and try again.';

function UploadDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const uid = useId();
  const input = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [over, setOver] = useState(false);
  const [busy, startBusy] = useTransition();
  // A button that goes off while saving loses focus; after an error it gets it back.
  const pressed = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (busy || !error) return;
    pressed.current?.focus();
    pressed.current = null;
  }, [busy, error]);

  const form = (list: File[]) => {
    const f = new FormData();
    list.forEach((x) => f.append('files', x));
    return f;
  };
  function choose(list: File[]) {
    if (list.length === 0 || busy) return;
    setError(null);
    pressed.current = document.activeElement as HTMLElement | null;
    startBusy(async () => {
      try {
        const res = await previewUploadAction(form(list));
        if (!res.ok) return setError(res.error);
        // In the transition, so the next step doesn't open with its buttons still off.
        startTransition(() => {
          setFiles(list);
          setPreview(res);
          setDrafts(res.files.map((f) => ({ account: f.account, through: res.today, balance: '', start: '' })));
          setTried(false);
        });
        requestAnimationFrame(() => body.current?.focus());
      } catch {
        setError(LOST);
      }
    });
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    choose([...e.dataTransfer.files]);
  };
  const set = (i: number, d: Partial<Draft>) => setDrafts((all) => all.map((x, k) => (k === i ? { ...x, ...d } : x)));

  /** One message per field, by element id. */
  const problems: Record<string, string> = {};
  if (preview) {
    drafts.forEach((d, i) => {
      if (!d.account) problems[`${uid}a${i}`] = 'Choose which account this file is.';
      else if (drafts.some((o, k) => k !== i && o.account === d.account)) problems[`${uid}a${i}`] = 'Both files are set to the same account.';
      if (!d.through) problems[`${uid}t${i}`] = 'Choose a date.';
      else if (d.through < preview.files[i].last) problems[`${uid}t${i}`] = `The file has transactions through ${fmtDate(preview.files[i].last)}.`;
      if (parseMoney(d.balance) === null) problems[`${uid}b${i}`] = 'Enter the balance Ally shows, in dollars.';
      if (d.start.trim() && parseMoney(d.start) === null) problems[`${uid}s${i}`] = 'Enter a dollar amount.';
    });
  }
  const problem = (id: string) => (tried ? problems[id] : undefined);

  function save() {
    const bad = Object.keys(problems)[0];
    if (bad) {
      setTried(true);
      document.getElementById(bad)?.focus();
      return;
    }
    const f = form(files);
    const choices: UploadChoice[] = drafts.map((d) => ({ account: d.account!, runsThrough: d.through, endBalance: parseMoney(d.balance)!, startBalance: d.start.trim() ? parseMoney(d.start) : null }));
    f.append('choices', JSON.stringify(choices));
    setError(null);
    pressed.current = document.activeElement as HTMLElement | null;
    startBusy(async () => {
      try {
        const res = await saveUploadAction(f);
        if (!res.ok) return setError(res.error);
        router.push(`/admin/finance/reconcile/${res.month}`);
        onClose();
      } catch {
        setError(LOST);
      }
    });
  }

  if (!preview) {
    return (
      <Modal title="Upload bank files" busy={busy} onClose={onClose}>
        <DialogBody>
          {error && <Notice>{error}</Notice>}
          <div className={over ? `${styles.drop} ${styles.dropOver}` : styles.drop} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
            <strong>Drop both Ally CSVs here, checking and savings</strong>
            <span>The site works out which is which. Each file can cover several months. Rows you already have are skipped.</span>
            <Button variant="primary" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Reading…' : 'Choose files'}</Button>
            <input ref={input} type="file" accept=".csv,text/csv" multiple hidden aria-label="Ally CSV files" onChange={(e) => { choose([...(e.target.files ?? [])]); e.target.value = ''; }} />
          </div>
        </DialogBody>
        <DialogActions><Button disabled={busy} onClick={onClose}>Cancel</Button></DialogActions>
      </Modal>
    );
  }

  const only = drafts.length === 1 ? drafts[0].account : null;
  const absent = only && BANK_ACCOUNTS.find((a) => a.key !== only)!.key;
  return (
    <Modal title="Check before saving" busy={busy} onClose={onClose}>
      <DialogBody>
        <div ref={body} tabIndex={-1} className={styles.stack}>
          {error && <Notice>{error}</Notice>}
          {preview.files.map((f, i) => {
            const d = drafts[i];
            const name = d.account ? accountName(d.account) : 'Account';
            const [aId, tId, bId, sId] = ['a', 't', 'b', 's'].map((k) => `${uid}${k}${i}`);
            const end = parseMoney(d.balance);
            const adds = d.account ? f.adds[d.account] : 0;
            // Only a first upload can tell a real starting balance from missing rows; later ones start where the last ended.
            const askStart = !!d.account && !preview.hasBalance[d.account] && end !== null && Math.round((end - adds) * 100) !== 0;
            return (
              <section key={f.name + i} className={styles.upFile} aria-label={d.account ? name : f.name}>
                <div className={styles.fields}>
                  <div>
                    {f.account ? <strong>{name}</strong> : (
                      <label className="adminLabel">
                        Which account is this?
                        <select id={aId} value={d.account ?? ''} aria-invalid={!!problem(aId)} aria-describedby={problem(aId) ? `${aId}x` : undefined} onChange={(e) => set(i, { account: (e.target.value || null) as AllyAccount | null })}>
                          <option value="">Choose an account</option>
                          {BANK_ACCOUNTS.map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
                        </select>
                      </label>
                    )}
                    {problem(aId) && <span id={`${aId}x`} className={styles.bad}>{problem(aId)}</span>}
                    <div>{f.name}</div>
                    <div>{fmtDate(f.first)} to {fmtDate(f.last)}</div>
                  </div>
                  <div>
                    <label className="adminLabel" htmlFor={tId}>File runs through</label>
                    <DatePickerField id={tId} value={d.through} max={preview.today} aria-invalid={!!problem(tId)} aria-describedby={problem(tId) ? `${tId}x` : undefined} onChange={(v) => set(i, { through: v })} />
                    {problem(tId) && <span id={`${tId}x`} className={styles.bad}>{problem(tId)}</span>}
                  </div>
                </div>
                <p>
                  {f.months.map((m) => (
                    <span key={m.month} className={styles.monthCount}>
                      {monthName(m.month)}{d.through && m.month === d.through.slice(0, 7) && d.through < lastDayOf(m.month) ? `, through ${fmtDate(d.through)}` : ''}:{' '}
                      <strong>{m.added} new {m.added === 1 ? 'row' : 'rows'}</strong>{m.saved > 0 ? `, ${m.saved} already saved, skipped` : ''}.{' '}
                    </span>
                  ))}
                </p>
                <label className="adminLabel">
                  {name} balance on that day
                  <input id={bId} type="text" inputMode="decimal" autoComplete="off" value={d.balance} aria-invalid={!!problem(bId)} aria-describedby={problem(bId) ? `${bId}x` : undefined} onChange={(e) => set(i, { balance: e.target.value })} />
                </label>
                {problem(bId) && <span id={`${bId}x`} className={styles.bad}>{problem(bId)}</span>}
                {askStart && (
                  <div className={styles.startAsk}>
                    <p>
                      The rows add up to {money(adds)}, not {money(end!)}. If {name.toLowerCase()} already had money in it before {fmtDate(f.first)}, enter
                      that balance. Otherwise some rows are missing, or the balance above is off.
                    </p>
                    <label className="adminLabel">
                      {name} balance before {fmtDate(f.first)}
                      <input id={sId} type="text" inputMode="decimal" autoComplete="off" placeholder="0.00" value={d.start} aria-invalid={!!problem(sId)} aria-describedby={problem(sId) ? `${sId}x` : undefined} onChange={(e) => set(i, { start: e.target.value })} />
                    </label>
                    {problem(sId) && <span id={`${sId}x`} className={styles.bad}>{problem(sId)}</span>}
                  </div>
                )}
              </section>
            );
          })}
          {absent && (
            <Notice variant="warning"><strong>No {absent} file.</strong> You can save this now, but its months can’t be finished until the {absent} file is in.</Notice>
          )}
          {preview.files.every((f) => f.months.every((m) => m.added === 0)) && (
            <Notice variant="info"><strong>No new transactions.</strong> Save only to record that nothing else happened through the day above.</Notice>
          )}
          <p>Ally’s files don’t include balances, so enter what Ally shows for each account.</p>
        </div>
      </DialogBody>
      <DialogActions>
        <Button disabled={busy} onClick={() => { setPreview(null); setError(null); }}>Choose other files</Button>
        <Button variant="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save and compare'}</Button>
      </DialogActions>
    </Modal>
  );
}
