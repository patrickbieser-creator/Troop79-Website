import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { buildMonth, type DataBank, type DataFix, type DataLedger, type DataMonth, type ReconData } from '../src/lib/bank-recon-month';

const h = vi.hoisted(() => ({ fix: vi.fn(), finish: vi.fn(), statement: vi.fn(), preview: vi.fn(), save: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: h.push, refresh: h.refresh }), usePathname: () => '/admin/finance/reconcile', useSearchParams: () => new URLSearchParams() }));
vi.mock('../src/app/admin/(workspace)/finance/reconcile/actions', () => ({
  applyFixAction: h.fix, finishMonthAction: h.finish, getStatementAction: h.statement, previewUploadAction: h.preview, saveUploadAction: h.save
}));

import { MonthScreen } from '../src/app/admin/(workspace)/finance/reconcile/[month]/month-screen';
import { MonthList } from '../src/app/admin/(workspace)/finance/reconcile/month-list';

const bank = (id: number, date: string, amount: number, over: Partial<DataBank> = {}): DataBank => ({ id, account: 'checking', date, time: '10:00:00', amount, description: `Bank ${id}`, type: 'Deposit', checkNumber: null, oldMoney: false, ...over });
const led = (id: number, date: string, amount: number, over: Partial<DataLedger> = {}): DataLedger => ({ id, date, amount, memo: `Entry ${id}`, kind: 'expense', kindLabel: 'Expense', method: 'other', orderKey: null, account: 'checking', voided: false, owner: null, transferGroup: null, ...over });
const month = (over: Partial<DataMonth> = {}): DataMonth => ({ month: '2026-11', note: null, finishedAt: null, closeReason: null, difference: null, snapshot: null, oldMoneyClosed: true, oldMoneyAccepted: 0, oldMoneyReason: null, oldMoneyMore: false, ...over });
const data = (over: Partial<ReconData> & { end: number }): ReconData => ({
  months: [month()], bank: [], ledger: [], links: [], waiting: [], rejected: [], fixes: [],
  balances: [
    { month: '2026-11', account: 'checking', start: 0, end: over.end, through: '2026-11-30' },
    { month: '2026-11', account: 'savings', start: 0, end: 0, through: '2026-11-30' }
  ],
  ...over
});
/** A matched pair, a bank row with no entry, and an entry with no bank row. */
const open = (over: Partial<ReconData> = {}) => data({
  end: 45,
  bank: [bank(1, '2026-11-02', 40), bank(2, '2026-11-05', 5)],
  ledger: [led(1, '2026-11-02', 40), led(3, '2026-11-09', -25)],
  links: [{ id: 1, how: 'auto', move: false, bank: [1], ledger: [1] }],
  ...over
});
const settled = () => data({ end: 40, bank: [bank(1, '2026-11-02', 40)], ledger: [led(1, '2026-11-02', 40)], links: [{ id: 1, how: 'auto', move: false, bank: [1], ledger: [1] }] });
const KINDS = [{ code: 'expense', label: 'Expense', sort_order: 1 }];
const element = (d: ReconData, canManage = true) => <MonthScreen view={buildMonth(d, '2026-11')!} canManage={canManage} buckets={[]} kinds={KINDS} />;
const card = () => screen.getByRole('region', { name: /to sort out$/ });
const press = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const button = (name: string | RegExp, inside?: HTMLElement) => (inside ? within(inside) : screen).getByRole('button', { name });

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
});
beforeEach(() => {
  Object.values(h).forEach((f) => f.mockReset());
  h.fix.mockResolvedValue({ ok: true });
  h.finish.mockResolvedValue({ ok: true });
});

describe('One month, to sort out', () => {
  it('shows one open row, bank beside ledger, with its share of the difference', () => {
    render(element(open()));
    expect(card().textContent).toMatch(/1 of 2.*\$5\.00.*Nothing.*Accounts for \+\$5\.00/);
  });
  it('steps to the next row', async () => {
    render(element(open()));
    await press(button('Next'));
    expect(card().textContent).toMatch(/2 of 2.*Entry 3/);
  });
  it('sends the fix, then shows and focuses the next open row', async () => {
    const { rerender } = render(element(open()));
    await press(button('Next'));
    await press(button('Wait for the bank'));
    rerender(element(open({ waiting: [3] })));
    await waitFor(() => expect([h.fix.mock.calls[0][0], document.activeElement?.id, card().textContent?.includes('1 of 1')]).toEqual([{ op: 'wait', month: '2026-11', transactionId: 3 }, 'sort-card', true]));
  });
  it('turns every action off while one is saving, so nothing is sent twice', async () => {
    // Let it finish at the end: React holds back every later transition while one is still pending, in other tests too.
    let finish: (v: unknown) => void = () => {};
    h.fix.mockReturnValue(new Promise((res) => { finish = res; }));
    render(element(open()));
    await press(button('Next'));
    await press(button('Wait for the bank'));
    fireEvent.click(button('Saving…'));
    expect([h.fix.mock.calls.length, (button('Mark reconciled') as HTMLButtonElement).disabled]).toEqual([1, true]);
    await act(async () => finish({ ok: true }));
  });
  it('shows a refused fix on its row and keeps the row', async () => {
    h.fix.mockResolvedValue({ ok: false, error: 'That entry changed.' });
    render(element(open()));
    await press(button('Next'));
    await press(button('Wait for the bank'));
    expect((await within(card()).findByRole('alert')).textContent).toBe('That entry changed.');
  });
  it('asks for a kind in place before adding to the ledger', async () => {
    render(element(open()));
    await press(button('Add to ledger…'));
    const dialog = screen.getByRole('dialog');
    await press(button('Add to ledger', dialog));
    expect([h.fix.mock.calls.length, within(dialog).getByLabelText('Kind').getAttribute('aria-invalid'), dialog.textContent?.includes('Choose a kind.')]).toEqual([0, 'true', true]);
  });
  it('names what a void does before doing it', async () => {
    render(element(open()));
    await press(button('Next'));
    await press(button('Void…'));
    expect([h.fix.mock.calls.length, screen.getByRole('dialog').textContent]).toEqual([0, expect.stringContaining('crossed out, and stops counting')]);
  });
  it('lists finished fixes with Undo', async () => {
    const f: DataFix = { id: 9, month: '2026-11', action: 'bank.wait', title: 'Entry 3', summary: 'Waiting for the bank', bank: [], ledger: [], transaction: 3, link: null };
    render(element(open({ waiting: [3], fixes: [f] })));
    await press(button('Undo: Entry 3'));
    expect(h.fix).toHaveBeenCalledWith({ op: 'undo', fixId: 9 });
  });
});

describe('Saying what happened, and keeping focus', () => {
  it('announces the row Next moved to', async () => {
    render(element(open()));
    await press(button('Next'));
    expect(screen.getAllByRole('status').map((x) => x.textContent)).toContain('2 of 2, Entry 3');
  });
  it('shows a saved fix on screen until the next thing is pressed', async () => {
    render(element(open()));
    await press(button('Next'));
    await press(button('Wait for the bank'));
    const words = 'Waiting for the bank. Undo is under Sorted out.';
    const before = screen.getAllByText(words).length;
    await press(button('Previous'));
    expect([before, screen.queryByText(words)]).toEqual([2, null]);
  });
  it('gives focus back to the pressed button when the save is refused', async () => {
    h.fix.mockResolvedValue({ ok: false, error: 'That entry changed.' });
    render(element(open()));
    await press(button('Next'));
    button('Wait for the bank').focus();
    await press(button('Wait for the bank'));
    await waitFor(() => expect(document.activeElement).toBe(button('Wait for the bank')));
  });
  it('gives focus back to the button that opened a dialog on Cancel', async () => {
    render(element(open()));
    const opener = button('Add to ledger…');
    opener.focus();
    await press(opener);
    const cancel = button('Cancel', screen.getByRole('dialog'));
    cancel.focus();
    await press(cancel);
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
  it('ties the message to the field it’s about', async () => {
    render(element(open()));
    fireEvent.change(screen.getByLabelText('More actions'), { target: { value: 'close' } });
    await press(button('Close month', screen.getByRole('dialog')));
    expect(document.getElementById(screen.getByLabelText('Why are you closing it?').getAttribute('aria-describedby')!)?.textContent).toBe('Say why, so the next treasurer knows.');
  });
});

describe('Finishing', () => {
  it('says why it can’t finish, without greying the button', async () => {
    render(element(open()));
    await press(button('Mark reconciled'));
    expect([screen.getByRole('alert').textContent, h.finish.mock.calls.length]).toEqual([expect.stringMatching(/^Can’t finish yet:/), 0]);
  });
  it('asks once, then finishes', async () => {
    render(element(settled()));
    await press(button('Mark reconciled'));
    await press(button('Mark reconciled', screen.getByRole('dialog')));
    expect(h.finish).toHaveBeenCalledWith({ month: '2026-11', reason: null, coversMonth: false });
  });
  it('won’t close with a difference until a reason is given', async () => {
    render(element(open()));
    fireEvent.change(screen.getByLabelText('More actions'), { target: { value: 'close' } });
    const dialog = screen.getByRole('dialog');
    await press(button('Close month', dialog));
    expect([h.finish.mock.calls.length, within(dialog).getByRole('alert').textContent]).toEqual([0, 'Say why, so the next treasurer knows.']);
  });
});

describe('Find a match', () => {
  const pick = async () => { render(element(open())); await press(button('Find a match')); };
  it('ticks the row it started from and focuses it', async () => {
    await pick();
    const box = screen.getByLabelText('Select Bank 2, Nov 5, $5.00') as HTMLInputElement;
    expect([box.checked, document.activeElement === box]).toEqual([true, true]);
  });
  it('says how far apart the two sides are instead of matching', async () => {
    await pick();
    fireEvent.click(screen.getByLabelText('Select Entry 3, Nov 9, −$25.00'));
    await press(button('Match these'));
    expect([screen.getByRole('alert').textContent, h.fix.mock.calls.length]).toEqual(['Can’t match yet: the two sides differ by $30.00.', 0]);
  });
  it('matches bank rows that cancel out with no ledger entry', async () => {
    render(element(data({ end: 0, bank: [bank(5, '2026-11-02', 0.4), bank(6, '2026-11-02', -0.4)] })));
    await press(button('Find a match'));
    fireEvent.click(screen.getByLabelText('Select Bank 6, Nov 2, −$0.40'));
    await press(button('Match these'));
    expect(h.fix).toHaveBeenCalledWith({ op: 'link', bank: [5, 6], ledger: [] });
  });
  it('goes back to the row on Cancel', async () => {
    await pick();
    await press(button('Cancel'));
    expect([document.activeElement?.id, screen.queryByLabelText('Select Bank 2, Nov 5, $5.00')]).toEqual(['sort-card', null]);
  });
});

describe('View-only', () => {
  it('sees the month with nothing that changes it', () => {
    render(element(open(), false));
    expect(screen.getAllByRole('button').map((b) => b.textContent).filter((t) => /ledger…|match|reconciled|Void|Wait|Undo/i.test(t ?? '') && !/Not in the ledger|Not at the bank/.test(t ?? ''))).toEqual([]);
  });
  it('can’t upload from the empty list', () => {
    render(<MonthList rows={[]} canManage={false} />);
    expect(screen.queryByRole('button', { name: 'Upload bank files' })).toBeNull();
  });
});

describe('Upload', () => {
  const file = { name: 'a.csv', account: 'checking', first: '2026-11-02', last: '2026-11-20', adds: { checking: 40, savings: 40 }, months: [{ month: '2026-11', added: 1, saved: 0 }] };
  const choose = async (files: unknown[]) => {
    h.preview.mockResolvedValue({ ok: true, today: '2026-11-30', files, hasBalance: { checking: false, savings: false } });
    render(<MonthList rows={[]} canManage />);
    await press(button('Upload bank files'));
    await act(async () => { fireEvent.change(screen.getByLabelText('Ally CSV files'), { target: { files: [new File(['x'], 'a.csv')] } }); });
    await screen.findByText('Check before saving');
  };
  it('shows a refused file and stays open', async () => {
    h.preview.mockResolvedValue({ ok: false, error: 'That isn’t an Ally file.' });
    render(<MonthList rows={[]} canManage />);
    await press(button('Upload bank files'));
    await act(async () => { fireEvent.change(screen.getByLabelText('Ally CSV files'), { target: { files: [new File(['x'], 'a.csv')] } }); });
    expect(screen.getByRole('dialog').textContent).toContain('That isn’t an Ally file.');
  });
  it('marks a missing balance in place and saves nothing', async () => {
    await choose([file]);
    await press(await screen.findByRole('button', { name: 'Save and compare' }));
    expect([h.save.mock.calls.length, screen.getByLabelText('Checking balance on that day').getAttribute('aria-invalid')]).toEqual([0, 'true']);
  });
  it('warns when only one account’s file is there', async () => {
    await choose([file]);
    expect(screen.getByRole('dialog').textContent).toContain('No savings file.');
  });
  it('asks for a starting balance only when the rows don’t add up to the ending one', async () => {
    await choose([file]);
    const box = screen.getByLabelText('Checking balance on that day');
    fireEvent.change(box, { target: { value: '40' } });
    const before = screen.queryByLabelText(/^Checking balance before/);
    fireEvent.change(box, { target: { value: '140' } });
    expect([before, !!screen.getByLabelText(/^Checking balance before/)]).toEqual([null, true]);
  });
  it('saves what was typed and opens the month', async () => {
    h.save.mockResolvedValue({ ok: true, month: '2026-11' });
    await choose([file]);
    fireEvent.change(screen.getByLabelText('Checking balance on that day'), { target: { value: '$40.00' } });
    await press(await screen.findByRole('button', { name: 'Save and compare' }));
    expect([JSON.parse((h.save.mock.calls[0][0] as FormData).get('choices') as string), h.push.mock.calls[0][0]]).toEqual([
      [{ account: 'checking', runsThrough: '2026-11-30', endBalance: 40, startBalance: null }], '/admin/finance/reconcile/2026-11'
    ]);
  });
});

describe('Ledger entry details', () => {
  const detail = { who: 'Tim R', event: 'Climbing day', bucket: 'Merit badges', enteredBy: 'Pat L', enteredAt: '2026-11-15T16:17:00Z', voidedAt: null, voidReason: null };
  const fee = (over: Partial<DataLedger> = {}) => led(7, '2026-11-15', 25, { memo: null, kind: 'event_fee', kindLabel: 'Event fee', method: 'paypal', detail, ...over });
  const matched = () => data({ end: 25, bank: [bank(1, '2026-11-16', 25)], ledger: [fee()], links: [{ id: 1, how: 'auto', move: false, bank: [1], ledger: [7] }] });
  const all = async () => { await act(async () => { fireEvent.click(screen.getByRole('radio', { name: 'All rows' })); }); };

  it('says whose fee an entry with no memo is, and for what, without opening anything', async () => {
    render(element(matched()));
    await all();
    expect(document.getElementById('row-b1')!.textContent).toMatch(/Tim R, Climbing day.*#7 · Event fee/);
  });
  it('opens everything the ledger has on the entry under its row', async () => {
    render(element(matched()));
    await all();
    await press(button('Details of ledger entry 7'));
    expect(document.getElementById('entry-7')!.textContent).toMatch(/PersonTim R.*EventClimbing day.*KindEvent fee.*MethodPayPal.*BucketMerit badges.*AccountChecking.*EnteredNov 15, 2026.*by Pat L/);
  });
  it('opens and closes the details of every entry at once', async () => {
    render(element(matched()));
    await all();
    await press(button('Show all ledger details'));
    const opened = !!document.getElementById('entry-7');
    await press(button('Hide all ledger details'));
    expect([opened, !!document.getElementById('entry-7')]).toEqual([true, false]);
  });
  it('offers them all only where every row is shown, not over folded ones', () => {
    render(element({ ...matched(), months: [month({ finishedAt: '2026-12-02T00:00:00Z', difference: 0 })] }));
    expect(screen.queryByRole('button', { name: 'Show all ledger details' })).toBeNull();
  });
  it('shows the details on the one-at-a-time card without asking', () => {
    render(element(data({ end: 5, bank: [bank(1, '2026-11-02', 5)], ledger: [led(1, '2026-11-02', 5), fee()], links: [{ id: 1, how: 'auto', move: false, bank: [1], ledger: [1] }] })));
    expect(within(card()).getByText('Merit badges')).toBeTruthy();
  });
  it('opens details in Find a match without ticking the entry', async () => {
    render(element(data({ end: 5, bank: [bank(1, '2026-11-02', 5)], ledger: [led(1, '2026-11-02', 5), fee()], links: [{ id: 1, how: 'auto', move: false, bank: [1], ledger: [1] }] })));
    await press(button('Find a match'));
    const before = (document.getElementById('pick-l7') as HTMLInputElement).checked;
    await press(button('Details of ledger entry 7'));
    expect([!!document.getElementById('entry-7'), (document.getElementById('pick-l7') as HTMLInputElement).checked]).toEqual([true, before]);
  });
});
