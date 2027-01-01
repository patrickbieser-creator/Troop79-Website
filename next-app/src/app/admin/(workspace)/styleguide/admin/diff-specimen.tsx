'use client';

/** The real side-by-side rows from Bank reconciliation, on made-up entries. */
import { useState } from 'react';
import type { DataBank, DataLedger, ViewRow } from '@/lib/bank-recon-month';
import { DiffRow, Folded } from '../../finance/reconcile/[month]/rows';
import recon from '../../finance/reconcile/reconcile.module.css';

const bank = (id: number, amount: number, description: string): DataBank => ({ id, account: 'checking', date: '2026-11-0' + id, time: '10:00:00', amount, description, type: 'Deposit', checkNumber: null, oldMoney: false });
const ledger = (id: number, amount: number, memo: string): DataLedger => ({
  id, date: '2026-11-0' + id, amount, memo, kind: 'expense', kindLabel: 'Expense', method: 'other', orderKey: null, account: 'checking', voided: false, owner: null, transferGroup: null,
  detail: { who: 'Sam Sample', event: 'Fall Campout', bucket: 'Campouts', enteredBy: 'Pat Leader', enteredAt: '2026-11-02T18:00:00Z', voidedAt: null, voidReason: null }
});
const row = (key: string, type: ViewRow['type'], b: DataBank[], l: DataLedger[]): ViewRow => ({
  key, type, bank: b, ledger: l, lead: '', rest: '', share: 0, fix: null, pairWith: null, duplicate: false, owner: null, canBeOldMoney: false, back: null, backTo: null
});

export function DiffSpecimen() {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<ReadonlySet<number>>(new Set([2]));
  const details = { open: shown, toggle: (id: number) => setShown((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; }) };
  // Ticking rows in Find a match: taking one side of a match says that the match will end.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set(['ledger']));
  const has = (side: string) => new Set(ticked.has(side) ? [5] : []);
  const ticks = { bank: has('bank'), ledger: has('ledger'), disabled: false, toggle: (side: string) => setTicked((s) => { const n = new Set(s); if (!n.delete(side)) n.add(side); return n; }) };
  const match = row('sg-1', 'match', [bank(1, 40, 'Venmo cashout')], [ledger(1, 40, 'Campout fee')]);
  return (
    <div className={recon.diff}>
      <Folded rows={[match]} open={open} onToggle={() => setOpen((o) => !o)}><DiffRow row={match} details={details} /></Folded>
      <DiffRow row={row('sg-2', 'amount', [bank(2, -62.48, 'Check 1042')], [ledger(2, -64.28, 'Camp groceries')])} details={details} />
      <DiffRow row={row('sg-3', 'bank', [bank(3, 1.18, 'Interest paid')], [])} />
      <DiffRow row={row('sg-4', 'ledger', [], [ledger(4, -25, 'Patches')])} details={details} />
      <DiffRow row={row('sg-5', 'match', [bank(5, 20, 'PayPal transfer')], [ledger(5, 20, 'Climbing fee')])} details={details} pick={ticks} ends={ticked.size === 1} />
    </div>
  );
}
