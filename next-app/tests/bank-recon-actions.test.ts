import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReconData } from '../src/lib/bank-recon-month';

/** What the server actions decide before and after the database call. The database and the loader are stand-ins. */
const h = vi.hoisted(() => ({ cap: vi.fn(), rpc: vi.fn(), from: vi.fn(), load: vi.fn(), settle: vi.fn() }));
vi.mock('../src/lib/require-capability', () => ({ requireCapability: h.cap, requireAnyOf: h.cap }));
vi.mock('../src/lib/supabase/server', () => ({ createAdminClient: () => ({ rpc: h.rpc, from: h.from }) }));
vi.mock('../src/lib/bank-recon-data', () => ({ loadRecon: h.load, settleRecon: h.settle }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { applyFixAction, finishMonthAction, previewUploadAction, saveUploadAction } from '../src/app/admin/(workspace)/finance/reconcile/actions';
import AuditPage from '../src/app/admin/(workspace)/audit/page';

const bank = (id: number, date: string, amount: number) => ({ id, account: 'checking' as const, date, time: '10:00:00', amount, description: `Bank ${id}`, type: '', checkNumber: null, oldMoney: false, fingerprint: `f${id}` });
const led = (id: number, date: string, amount: number) => ({ id, date, amount, memo: `Entry ${id}`, kind: 'expense', kindLabel: 'Expense', method: 'other', orderKey: null, account: 'checking', voided: false, owner: null, transferGroup: null });
const november = (through: string, over: Partial<ReconData> = {}) => {
  const rows = [bank(1, '2026-11-05', -40)];
  return {
    months: [{ month: '2026-11', note: null, finishedAt: null, closeReason: null, difference: null, snapshot: null, oldMoneyClosed: false, oldMoneyAccepted: 0, oldMoneyReason: null, oldMoneyMore: false }],
    balances: [{ month: '2026-11', account: 'checking' as const, start: 0, end: -40, through }, { month: '2026-11', account: 'savings' as const, start: 0, end: 0, through }],
    bank: rows, savedRows: rows, ledger: [led(1, '2026-11-05', -40)], links: [{ id: 1, how: 'auto' as const, move: false, bank: [1], ledger: [1] }], waiting: [], rejected: [], fixes: [], latest: 7, ...over
  };
};
const ops = () => h.rpc.mock.calls.map(([, a]) => a.p_op?.op ?? 'import');
const csv = (lines: string[]) => new File([['Date, Time, Amount, Type, Description', ...lines].join('\n')], 'a.csv');

beforeEach(() => {
  Object.values(h).forEach((f) => f.mockReset());
  h.cap.mockResolvedValue({ personId: 5, capabilities: new Set(['finance.manage']) });
  h.rpc.mockResolvedValue({ data: { fix_id: 9 }, error: null });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('finishing a month the files don’t reach the end of', () => {
  const go = (coversMonth = true) => finishMonthAction({ month: '2026-11', reason: null, coversMonth });
  it('asks first', async () => {
    h.settle.mockResolvedValue(november('2026-11-28'));
    expect([(await go(false)).ok, ops()]).toEqual([false, []]);
  });
  it('covers it to the last day, then finishes', async () => {
    h.settle.mockResolvedValue(november('2026-11-28'));
    h.load.mockResolvedValue(november('2026-11-30'));
    expect([(await go()).ok, ops()]).toEqual([true, ['cover_month', 'finish']]);
  });
  it('stops when an entry in the last days turns up, so it can’t vanish between two months', async () => {
    const late = { ledger: [led(1, '2026-11-05', -40), led(2, '2026-11-29', -125)] };
    h.settle.mockResolvedValue(november('2026-11-28', late));
    h.load.mockResolvedValue(november('2026-11-30', late));
    expect([await go(), ops()]).toEqual([{ ok: false, error: 'Not finished. The days after Nov 28, 2026 count now too: 1 row to sort out, $125.00 unexplained.' }, ['cover_month']]);
  });
});

describe('matching', () => {
  it('passes on the matches the page showed as ending', async () => {
    await applyFixAction({ op: 'link', bank: [1], ledger: [2, 3], replace: [7] });
    expect(h.rpc.mock.calls[0][1].p_op).toEqual({ op: 'link', bank: [1], ledger: [2, 3], replace: [7] });
  });
  it('refuses a match number that isn’t one', async () => {
    expect([await applyFixAction({ op: 'link', bank: [1], ledger: [2], replace: [-1] }), h.rpc.mock.calls.length]).toEqual([{ ok: false, error: 'That didn’t save. Try again.' }, 0]);
  });
});

describe('a change that saved', () => {
  it('doesn’t read as failed when the matching after it does', async () => {
    h.settle.mockRejectedValue(new Error('down'));
    expect(await applyFixAction({ op: 'undo', fixId: 3 })).toEqual({ ok: true, fixId: 9 });
  });
  it('never repeats a database error the treasurer can’t read', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key' } });
    expect(await applyFixAction({ op: 'undo', fixId: 3 })).toEqual({ ok: false, error: 'That didn’t save. Try again.' });
  });
  it('moves the next month’s start along with a corrected ending balance', async () => {
    h.from.mockReturnValue({ select: () => ({ gt: () => ({ order: () => Promise.resolve({ data: [{ month: '2026-12', account: 'checking', end_balance: 90 }] }) }) }) });
    await applyFixAction({ op: 'edit_month', month: '2026-11', note: '', balances: [{ account: 'checking', start: 0, end: 55 }] });
    expect(h.rpc.mock.calls[0][1].p_op.balances).toEqual([{ month: '2026-11', account: 'checking', start: 0, end: 55 }, { month: '2026-12', account: 'checking', start: 55, end: 90 }]);
  });
});

describe('uploading', () => {
  const form = (lines: string[], choices?: unknown) => {
    const f = new FormData();
    f.append('files', csv(lines));
    if (choices) f.append('choices', JSON.stringify(choices));
    return f;
  };
  it('refuses a day that hasn’t come yet', async () => {
    const r = await saveUploadAction(form(['2026-11-05,10:00:00,-40.00,Withdrawal,Bank 1'], [{ account: 'checking', runsThrough: '2999-01-01', endBalance: 1, startBalance: null }]));
    expect([r.ok, ops()]).toEqual([false, []]);
  });
  it('names a reconciled month the file adds rows to', async () => {
    const d = november('2026-11-30');
    h.load.mockResolvedValue({ ...d, months: [{ ...d.months[0], finishedAt: 'x' }] });
    expect(await previewUploadAction(form(['2026-11-06,10:00:00,-3.00,Withdrawal,New']))).toMatchObject({ ok: false, error: expect.stringContaining('November 2026 is reconciled') });
  });
});

describe('the audit trail', () => {
  it.each([[['roster.manage'], true], [['roster.manage', 'finance.view'], false]])('with %j, leaves finance lines out: %s', async (caps, hidden) => {
    h.cap.mockResolvedValue({ personId: 5, capabilities: new Set(caps) });
    const q: Record<string, ReturnType<typeof vi.fn>> & { then?: unknown } = {};
    for (const k of ['select', 'order', 'limit', 'eq', 'neq']) q[k] = vi.fn(() => q);
    q.then = (r: (v: unknown) => void) => r({ data: [] });
    h.from.mockReturnValue(q);
    await AuditPage({ searchParams: Promise.resolve({ area: 'finance' }) });
    expect([q.neq.mock.calls, q.eq.mock.calls]).toEqual(hidden ? [[['area', 'finance']], []] : [[], [['area', 'finance']]]);
  });
});
