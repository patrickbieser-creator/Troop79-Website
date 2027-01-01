import { describe, it, expect, afterAll, beforeEach } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { loadRecon } from '../src/lib/bank-recon-data';

/**
 * bank_import + bank_recon_apply (Plans/Bank-Reconciliation.md). Everything here lives in 1950 and 2999, which no real bank
 * file or ledger entry uses, and is cleaned up by the ids and months this file made.
 */
const db = adminClient();
const MEMO = 'bank-recon-db';
const [M1, M2, LAST] = ['1950-01', '1950-02', '2999-01'];
const MINE = [M1, M2, LAST];
let n = 0;

const row = (date: string, amount: number, over: Record<string, unknown> = {}) => {
  n += 1;
  return { date, time: '10:00:00', amount, description: `Row ${n}`, type: 'Deposit', check_number: null, fingerprint: `t-${process.pid}-${n}`, ...over };
};
const months = (account: string, end = 100) => [{ month: M1, account, start: 0, end, through: '1950-01-31' }];
const imp = (rows: unknown[], over: Record<string, unknown> = {}) =>
  db.rpc('bank_import', { p_actor: null, p_files: [{ account: 'checking', rows, months: months('checking'), ...over }] });
const op = (o: Record<string, unknown>) => db.rpc('bank_recon_apply', { p_actor: null, p_op: o });

async function tx(over: Record<string, unknown> = {}): Promise<number> {
  const { data, error } = await db
    .from('financial_transactions')
    .insert({ occurred_on: '1950-01-10', account: 'checking', amount: 40, kind: 'fundraiser', method: 'check', memo: MEMO, source: 'app', ...over })
    .select('id')
    .single();
  if (error) throw error;
  return data.id;
}
async function bankId(fingerprint: string): Promise<number> {
  const { data, error } = await db.from('bank_rows').select('id').eq('fingerprint', fingerprint).single();
  if (error) throw error;
  return data.id;
}
async function pair(amount = 40, ledger: Record<string, unknown> = {}) {
  const r = row('1950-01-11', amount);
  expect((await imp([r])).error).toBeNull();
  return { b: await bankId(r.fingerprint), t: await tx({ amount, ...ledger }) };
}
const live = async (id: number) => (await db.from('financial_transactions').select('amount, voided_at').eq('id', id).single()).data!;
const links = async () => (await db.from('bank_match_rows').select('bank_row_id, link_id, bank_rows!inner(month)').in('bank_rows.month', MINE)).data ?? [];

async function clean() {
  const { data: rows } = await db.from('bank_rows').select('id').in('month', MINE);
  const ids = (rows ?? []).map((r) => r.id);
  if (ids.length) {
    const { data: l } = await db.from('bank_match_rows').select('link_id').in('bank_row_id', ids);
    if (l?.length) await db.from('bank_match_links').delete().in('id', l.map((x) => x.link_id));
    await db.from('bank_rows').delete().in('id', ids);
  }
  await db.from('bank_months').delete().in('month', MINE);
  await db.from('financial_transactions').delete().gte('occurred_on', '1950-01-01').lte('occurred_on', '1950-12-31');
  await db.from('audit_log').delete().eq('area', 'finance').in('entity_id', MINE);
}
beforeEach(clean);
afterAll(clean);

describe('bank_import', () => {
  it('adds nothing the second time', async () => {
    const r = row('1950-01-05', 10);
    await imp([r]);
    expect((await imp([r])).data).toMatchObject({ added: 0, skipped: 1 });
  });
  it('saves nothing when one row is bad', async () => {
    const good = row('1950-01-05', 10);
    const { error } = await imp([good, row('1950-01-06', 0)]);
    const { count } = await db.from('bank_rows').select('*', { count: 'exact', head: true }).eq('fingerprint', good.fingerprint);
    expect([!!error, count]).toEqual([true, 0]);
  });
  it('refuses a row dated after the day the file runs through', async () => {
    const { error } = await imp([row('1950-01-25', 10)], { months: [{ ...months('checking')[0], through: '1950-01-20' }] });
    expect(error?.message).toMatch(/runs through/);
  });
  it('refuses new rows in a reconciled month, by name', async () => {
    await imp([row('1950-01-05', 10)]);
    await op({ op: 'finish', month: M1, difference: 0, snapshot: {} });
    expect((await imp([row('1950-01-06', 10)])).error?.message).toMatch(/January 1950 is reconciled/);
  });
  it('keeps the later coverage when an older file is uploaded again', async () => {
    await imp([row('1950-01-05', 10)]);
    await imp([], { months: [{ ...months('checking', 5)[0], through: '1950-01-10' }] });
    const { data } = await db.from('bank_month_balances').select('end_balance, covered_through').eq('month', M1).single();
    expect(data).toEqual({ end_balance: 100, covered_through: '1950-01-31' });
  });
});

describe('matching', () => {
  it('links rows whose totals agree', async () => {
    const { b, t } = await pair();
    await op({ op: 'link', how: 'hand', bank: [b], ledger: [t] });
    expect(await links()).toHaveLength(1);
  });
  it('refuses totals that differ', async () => {
    const { b } = await pair();
    expect((await op({ op: 'link', how: 'hand', bank: [b], ledger: [await tx({ amount: 41 })] })).error?.message).toMatch(/don’t add up/);
  });
  it('lets a row sit in one match only', async () => {
    const { b, t } = await pair();
    await op({ op: 'link', how: 'hand', bank: [b], ledger: [t] });
    expect((await op({ op: 'link', how: 'hand', bank: [b], ledger: [await tx()] })).error?.message).toMatch(/already matched/);
  });
  it('refuses an entry on any other account', async () => {
    const { b } = await pair();
    expect((await op({ op: 'link', how: 'hand', bank: [b], ledger: [await tx({ account: 'sofi' })] })).error?.message).toMatch(/checking or savings/);
  });
  it('matches a ledger savings entry, and keeps the match', async () => {
    const { b } = await pair();
    await op({ op: 'link', how: 'hand', bank: [b], ledger: [await tx({ account: 'savings' })] });
    await op({ op: 'auto', links: [] });
    expect(await links()).toHaveLength(1);
  });
  it('reads entries under the ledger’s savings account', async () => {
    const t = await tx({ account: 'savings' });
    expect((await loadRecon(db)).ledger.find((l) => l.id === t)?.account).toBe('savings');
  });
  it('restores a voided savings entry to savings', async () => {
    const { b } = await pair();
    const t = await tx({ account: 'savings' });
    await op({ op: 'link', how: 'hand', bank: [b], ledger: [t] });
    await op({ op: 'finish', month: M1, difference: 0, snapshot: { matches: [{ bank: [b], ledger: [{ id: t, amount: 40, date: '1950-01-10' }] }] } });
    await db.from('financial_transactions').update({ voided_at: new Date().toISOString(), void_reason: MEMO }).eq('id', t);
    await op({ op: 'change_back', month: M1, transaction_id: t });
    expect((await db.from('financial_transactions').select('voided_at, account').eq('id', t).single()).data).toEqual({ voided_at: null, account: 'savings' });
  });
  it('puts an entry moved to another account back where it was reconciled', async () => {
    const { b } = await pair();
    const t = await tx({ account: 'savings' });
    await op({ op: 'link', how: 'hand', bank: [b], ledger: [t] });
    await op({ op: 'finish', month: M1, difference: 0, snapshot: { matches: [{ bank: [b], ledger: [{ id: t, amount: 40, date: '1950-01-10', account: 'savings' }] }] } });
    await db.from('financial_transactions').update({ account: 'sofi' }).eq('id', t);
    await op({ op: 'change_back', month: M1, transaction_id: t });
    expect((await db.from('financial_transactions').select('account').eq('id', t).single()).data).toEqual({ account: 'savings' });
  });
  it('sends an unmatched savings entry from a reconciled month back to waiting', async () => {
    const r = row('1950-02-02', 40);
    await imp([r], { months: [...months('checking'), { ...months('checking')[0], month: M2, through: '1950-02-28' }] });
    const [b, t] = [await bankId(r.fingerprint), await tx({ account: 'savings' })];
    await op({ op: 'finish', month: M1, difference: 0, snapshot: { waiting: [t] } });
    await op({ op: 'link', how: 'hand', bank: [b], ledger: [t] });
    await op({ op: 'unlink', bank_row_id: b });
    expect((await db.from('bank_waiting').select('transaction_id').eq('transaction_id', t)).data).toHaveLength(1);
  });
  it('leaves a savings entry in savings when its amount is changed back', async () => {
    const { b } = await pair();
    const t = await tx({ account: 'savings' });
    await op({ op: 'link', how: 'hand', bank: [b], ledger: [t] });
    await op({ op: 'finish', month: M1, difference: 0, snapshot: { matches: [{ bank: [b], ledger: [{ id: t, amount: 40, date: '1950-01-10' }] }] } });
    await db.from('financial_transactions').update({ amount: 41 }).eq('id', t);
    await op({ op: 'change_back', month: M1, transaction_id: t });
    expect((await db.from('financial_transactions').select('amount, account').eq('id', t).single()).data).toEqual({ amount: 40, account: 'savings' });
  });
  it('matches bank rows in one account that cancel out, such as test deposits and their withdrawal', async () => {
    const rows = [row('1950-01-05', 0.12), row('1950-01-05', 0.28), row('1950-01-05', -0.4)];
    await imp(rows);
    const { error } = await op({ op: 'link', how: 'hand', bank: await Promise.all(rows.map((r) => bankId(r.fingerprint))), ledger: [] });
    expect(error).toBeNull();
  });
  it('refuses bank rows with no ledger entry that don’t cancel out', async () => {
    const [x, y] = [row('1950-01-05', -30), row('1950-01-05', 31)];
    await imp([x, y]);
    expect((await op({ op: 'link', how: 'hand', bank: [await bankId(x.fingerprint), await bankId(y.fingerprint)], ledger: [] })).error?.message).toMatch(/don’t add up/);
  });
  it('skips an automatic match that no longer holds instead of failing the batch', async () => {
    const { b, t } = await pair();
    const { data } = await op({ op: 'auto', links: [{ bank: [b], ledger: [await tx({ amount: 41 })] }, { bank: [b], ledger: [t] }] });
    expect(data).toMatchObject({ added: 1 });
  });
  it('keeps an unmatched pair apart', async () => {
    const { b, t } = await pair();
    await op({ op: 'auto', links: [{ bank: [b], ledger: [t] }] });
    await op({ op: 'unlink', bank_row_id: b });
    expect((await op({ op: 'auto', links: [{ bank: [b], ledger: [t] }] })).data).toMatchObject({ added: 0 });
  });
  it('keeps an unmatched move between the accounts apart', async () => {
    const [x, y] = [row('1950-01-11', -30), row('1950-01-11', 30)];
    await imp([x, y]);
    const ids = [await bankId(x.fingerprint), await bankId(y.fingerprint)];
    await op({ op: 'auto', links: [{ bank: ids, ledger: [] }] });
    await op({ op: 'unlink', bank_row_id: ids[0] });
    expect((await op({ op: 'auto', links: [{ bank: ids, ledger: [] }] })).data).toMatchObject({ added: 0 });
  });
  it('stays unmatched when a hand match of an unmatched pair is undone', async () => {
    const { b, t } = await pair();
    await op({ op: 'auto', links: [{ bank: [b], ledger: [t] }] });
    await op({ op: 'unlink', bank_row_id: b });
    const { data } = await op({ op: 'link', bank: [b], ledger: [t] });
    await op({ op: 'undo', fix_id: data.fix_id });
    expect((await op({ op: 'auto', links: [{ bank: [b], ledger: [t] }] })).data).toMatchObject({ added: 0 });
  });
  it('ends a match when its entry is voided elsewhere', async () => {
    const { b, t } = await pair();
    await op({ op: 'link', how: 'hand', bank: [b], ledger: [t] });
    await db.from('financial_transactions').update({ voided_at: new Date().toISOString() }).eq('id', t);
    await op({ op: 'auto', links: [] });
    expect(await links()).toHaveLength(0);
  });
});

describe('entry details', () => {
  it('reads whose entry it is, its event, its bucket and who entered it', async () => {
    const first = async (table: string, col: string, skip = 0) => (await db.from(table).select(`id, ${col}`).not(col, 'is', null).order('id').range(skip, skip).single()).data as unknown as Record<string, string & number>;
    const [who, by, event, bucket] = await Promise.all([first('people', 'display_name'), first('people', 'display_name', 1), first('calendar_entries', 'title'), first('buckets', 'name')]);
    const t = await tx({ person_id: who.id, entered_by_person_id: by.id, calendar_entry_id: event.id, bucket_id: bucket.id });
    expect((await loadRecon(db)).ledger.find((l) => l.id === t)?.detail).toMatchObject({ who: who.display_name, event: event.title, bucket: bucket.name, enteredBy: by.display_name, voidedAt: null });
  });
});

describe('fixes and undo', () => {
  const undo = async (r: { data: unknown }) => op({ op: 'undo', fix_id: (r.data as { fix_id: number }).fix_id });
  it('adds the missing entry and matches it', async () => {
    const { b } = await pair();
    const r = await op({ op: 'add_entry', bank_row_id: b, kind: 'fundraiser', method: 'bank', memo: MEMO, bucket_id: null });
    expect([await links(), await live((r.data as { transaction_id: number }).transaction_id)]).toMatchObject([{ length: 1 }, { amount: 40, voided_at: null }]);
  });
  it('undoes an add by voiding it', async () => {
    const { b } = await pair();
    const r = await op({ op: 'add_entry', bank_row_id: b, kind: 'fundraiser', method: 'bank', memo: MEMO, bucket_id: null });
    await undo(r);
    expect((await live((r.data as { transaction_id: number }).transaction_id)).voided_at).not.toBeNull();
  });
  it('changes the ledger to the bank’s amount', async () => {
    const { b } = await pair(52.4);
    const t = await tx({ amount: 25.4 });
    await op({ op: 'use_bank_amount', bank_row_id: b, transaction_id: t });
    expect((await live(t)).amount).toBe(52.4);
  });
  it('puts the old amount back on undo', async () => {
    const { b } = await pair(52.4);
    const t = await tx({ amount: 25.4 });
    await undo(await op({ op: 'use_bank_amount', bank_row_id: b, transaction_id: t }));
    expect((await live(t)).amount).toBe(25.4);
  });
  it('refuses to undo over someone else’s later edit', async () => {
    const { b } = await pair(52.4);
    const t = await tx({ amount: 25.4 });
    const r = await op({ op: 'use_bank_amount', bank_row_id: b, transaction_id: t });
    await db.from('financial_transactions').update({ amount: 60 }).eq('id', t);
    expect((await undo(r)).error?.message).toMatch(/changed since/);
  });
  it('voids an entry, and undo brings it back', async () => {
    const { t } = await pair();
    const r = await op({ op: 'void_entry', transaction_id: t, month: M1 });
    const voided = (await live(t)).voided_at;
    await undo(r);
    expect([voided !== null, (await live(t)).voided_at]).toEqual([true, null]);
  });
  it('undoes a fix once', async () => {
    const { t } = await pair();
    const r = await op({ op: 'wait', transaction_id: t, month: M1 });
    await undo(r);
    expect((await undo(r)).error?.message).toMatch(/already undone/);
  });
  it('restores a match that was undone by unmatching', async () => {
    const { b, t } = await pair();
    await op({ op: 'link', how: 'hand', bank: [b], ledger: [t] });
    await undo(await op({ op: 'unlink', bank_row_id: b }));
    expect(await links()).toHaveLength(1);
  });
  it.each([['transfer_group', '11111111-1111-4111-8111-111111111111']])('refuses to void an entry tied to %s', async (col, value) => {
    await imp([row('1950-01-05', 1)]);
    const t = await tx({ [col]: value });
    expect((await op({ op: 'void_entry', transaction_id: t, month: M1 })).error?.message).toMatch(/belongs to/);
  });
  it.each(['event_card_payment_id', 'signup_entry_id', 'wreath_order_id', 'wreath_sale_id', 'reimbursement_id'])('knows an entry with %s belongs to something else', async (col) => {
    const { data, error } = await db.rpc('_bank_entry_owner', { t: { id: 1, [col]: 1 } });
    expect([error, typeof data]).toEqual([null, 'string']);
  });
  it.each(['use_bank_amount', 'void_entry'])('refuses %s on a protected entry', async (name) => {
    const { b, t } = await pair(40, { transfer_group: '33333333-3333-4333-8333-333333333333', amount: 41 });
    const o = name === 'void_entry' ? { month: M1 } : { bank_row_id: b };
    expect((await op({ op: name, transaction_id: t, ...o })).error?.message).toMatch(/belongs to/);
  });
  it('refuses to undo an added entry that has since been matched to another bank row', async () => {
    const [x, y] = [row('1950-01-05', 10), row('1950-01-06', 10)];
    await imp([x, y]);
    const added = await op({ op: 'add_entry', bank_row_id: await bankId(x.fingerprint), kind: 'fundraiser', memo: MEMO });
    const t = added.data.transaction_id;
    await op({ op: 'unlink', bank_row_id: await bankId(x.fingerprint) });
    await op({ op: 'link', bank: [await bankId(y.fingerprint)], ledger: [t] });
    const { error } = await undo(added);
    expect([error?.message, (await live(t)).voided_at]).toEqual([expect.stringMatching(/matched differently/), null]);
  });
  it('voids both halves of a checking-to-savings transfer, and undo restores both', async () => {
    await imp([row('1950-01-05', 1)]);
    const g = { transfer_group: '22222222-2222-4222-8222-222222222222', kind: 'transfer' };
    const [a, b] = [await tx({ ...g, amount: -30 }), await tx({ ...g, amount: 30, account: 'savings' })];
    const r = await op({ op: 'void_entry', transaction_id: a, month: M1 });
    const gone = (await live(b)).voided_at !== null;
    await undo(r);
    expect([gone, (await live(a)).voided_at, (await live(b)).voided_at]).toEqual([true, null, null]);
  });
  it('refuses to undo “two different payments” once one of them is sorted out', async () => {
    const { b, t } = await pair();
    const r = await op({ op: 'reject', bank_row_id: b, transaction_id: t });
    await op({ op: 'wait', transaction_id: t, month: M1 });
    expect((await undo(r)).error?.message).toMatch(/sorted out since/);
  });
  it('marks a deposit as money from the old account, but never a withdrawal', async () => {
    const out = row('1950-01-05', -10);
    await imp([out]);
    expect((await op({ op: 'old_money', bank_row_id: await bankId(out.fingerprint) })).error?.message).toMatch(/deposit/);
  });
  it('writes every fix to the audit log', async () => {
    const { t } = await pair();
    await op({ op: 'wait', transaction_id: t, month: M1 });
    const { data } = await db.from('audit_log').select('action').eq('area', 'finance').eq('entity_id', M1);
    expect(data!.map((r) => r.action)).toContain('bank.wait');
  });
});

describe('changing a match', () => {
  const undo = async (r: { data: unknown }) => op({ op: 'undo', fix_id: (r.data as { fix_id: number }).fix_id });
  const link = async (b: number[], l: number[], replace: number[] = []) => op({ op: 'link', bank: b, ledger: l, replace });
  const idOf = async (b: number) => (await db.from('bank_match_rows').select('link_id').eq('bank_row_id', b).maybeSingle()).data?.link_id as number;
  /** Every match of these tests' bank rows, as "bank:entry,entry", with its number and how it was made. */
  const state = async () => {
    const rows = await links();
    const ids = [...new Set(rows.map((r) => r.link_id))];
    const [{ data: e }, { data: k }] = await Promise.all([db.from('bank_match_entries').select('transaction_id, link_id').in('link_id', ids), db.from('bank_match_links').select('id, how').in('id', ids)]);
    return ids.sort((a, b) => a - b).map((id) => ({ id, how: k!.find((x) => x.id === id)!.how, bank: rows.filter((r) => r.link_id === id).map((r) => r.bank_row_id).sort(), ledger: e!.filter((x) => x.link_id === id).map((x) => x.transaction_id).sort() }));
  };
  const rejects = async (b: number[]) => (await db.from('bank_match_rejects').select('bank_row_id, transaction_id').in('bank_row_id', b).order('bank_row_id').order('transaction_id')).data;
  /** Patrick's case: a 45 that is a 25 and a 20, with the 20 already given to another 20. */
  async function taken() {
    const [x, y] = [row('1950-01-11', 45), row('1950-01-12', 20)];
    await imp([x, y]);
    const [b45, b20] = [await bankId(x.fingerprint), await bankId(y.fingerprint)];
    const [l25, l20] = [await tx({ amount: 25 }), await tx({ amount: 20 })];
    await op({ op: 'auto', links: [{ bank: [b20], ledger: [l20] }] });
    return { b45, b20, l25, l20, old: await idOf(b20) };
  }

  it('ends the old match and makes the new one in one step', async () => {
    const { b45, b20, l25, l20, old } = await taken();
    expect((await link([b45], [l25, l20], [old])).error).toBeNull();
    expect([await state(), await idOf(b20)]).toMatchObject([[{ how: 'hand', bank: [b45], ledger: [l25, l20] }], undefined]);
  });
  it('changes nothing when the new match doesn’t add up', async () => {
    const { b45, l20, old } = await taken();
    const before = await state();
    const { error } = await link([b45], [l20], [old]);
    expect([error?.message, await state()]).toEqual([expect.stringMatching(/don’t add up/), before]);
  });
  it.each([['says nothing about', []], ['names another match than', [999999999]]])('refuses a page that %s the match that would end', async (_, replace) => {
    const { b45, l25, l20 } = await taken();
    expect((await link([b45], [l25, l20], replace as number[])).error?.message).toMatch(/Reload the page/);
  });
  it('puts the old match back on undo, as it was', async () => {
    const { b45, l25, l20, old } = await taken();
    const before = await state();
    await undo(await link([b45], [l25, l20], [old]));
    expect(await state()).toEqual(before);
  });
  it('keeps the wrong pair apart when the new match is later unmatched', async () => {
    const { b45, b20, l25, l20, old } = await taken();
    await link([b45], [l25, l20], [old]);
    await op({ op: 'unlink', bank_row_id: b45 });
    expect((await op({ op: 'auto', links: [{ bank: [b20], ledger: [l20] }] })).data).toMatchObject({ added: 0 });
  });
  it('leaves rejects as they were after undo, older ones included', async () => {
    const { b45, b20, l25, l20, old } = await taken();
    await op({ op: 'reject', bank_row_id: b45, transaction_id: l25 });
    const before = await rejects([b45, b20]);
    await undo(await link([b45], [l25, l20], [old]));
    expect([before!.length, await rejects([b45, b20])]).toEqual([1, before]);
  });
  it('undoes a swap of two equal payments after the matcher paired what was left', async () => {
    const [x, y] = [row('1950-01-11', 20), row('1950-01-12', 20)];
    await imp([x, y]);
    const [b1, b2, l1, l2] = [await bankId(x.fingerprint), await bankId(y.fingerprint), await tx({ amount: 20 }), await tx({ amount: 20 })];
    await op({ op: 'auto', links: [{ bank: [b1], ledger: [l1] }, { bank: [b2], ledger: [l2] }] });
    const before = await state();
    const swap = await link([b1], [l2], [await idOf(b1), await idOf(b2)]);
    await op({ op: 'auto', links: [{ bank: [b2], ledger: [l1] }] });
    const crossed = (await state()).length;
    expect([(await undo(swap)).error, crossed, await state()]).toEqual([null, 2, before]);
  });
  it('refuses undo once a freed row has been matched by hand', async () => {
    const { b45, b20, l25, l20, old } = await taken();
    const r = await link([b45], [l25, l20], [old]);
    await link([b20], [await tx({ amount: 20 })]);
    const before = await state();
    expect([(await undo(r)).error?.message, await state()]).toEqual([expect.stringMatching(/sorted out since/), before]);
  });
  it('undoes three changes in a row, newest first', async () => {
    const [x] = [row('1950-01-11', 20)];
    await imp([x]);
    const b = await bankId(x.fingerprint);
    const [l1, l2, l3] = [await tx({ amount: 20 }), await tx({ amount: 20 }), await tx({ amount: 20 })];
    const r1 = await link([b], [l1]);
    const s1 = await state();
    const r2 = await link([b], [l2], [await idOf(b)]);
    const s2 = await state();
    const r3 = await link([b], [l3], [await idOf(b)]);
    await undo(r3);
    const back2 = await state();
    await undo(r2);
    const back1 = await state();
    expect([back2, back1, (await undo(r1)).error, await state()]).toEqual([s2, s1, null, []]);
  });
  it.each(['add_entry', 'use_bank_amount'])('can still undo %s after the change that replaced its match is undone', async (name) => {
    const { b, t } = await pair();
    const off = await tx({ amount: 41 });
    const first = await op(name === 'add_entry' ? { op: name, bank_row_id: b, kind: 'fundraiser', method: 'bank', memo: MEMO, bucket_id: null } : { op: name, bank_row_id: b, transaction_id: off });
    const change = await link([b], [t], [await idOf(b)]);
    expect([(await undo(change)).error, (await undo(first)).error, await state()]).toEqual([null, null, []]);
  });
  it('refuses to end a match that has a bank row in a reconciled month', async () => {
    const [x, y] = [row('1950-01-11', 20), row('1950-02-03', 20)];
    await imp([x, y], { months: [...months('checking'), { ...months('checking')[0], month: M2, through: '1950-02-28' }] });
    const [b1, b2, l] = [await bankId(x.fingerprint), await bankId(y.fingerprint), await tx({ amount: 20 })];
    await link([b1], [l]);
    await op({ op: 'finish', month: M1, difference: 0, snapshot: {} });
    const before = await state();
    expect([(await link([b2], [l], [before[0].id])).error?.message, await state()]).toEqual([expect.stringMatching(/January 1950/), before]);
  });
  it('logs a change across two months under the earlier one, and won’t undo it once either is reconciled', async () => {
    const [x, y] = [row('1950-01-11', 20), row('1950-02-03', 20)];
    await imp([x, y], { months: [...months('checking'), { ...months('checking')[0], month: M2, through: '1950-02-28' }] });
    const [b1, b2, l] = [await bankId(x.fingerprint), await bankId(y.fingerprint), await tx({ amount: 20 })];
    await link([b1], [l]);
    const r = await link([b2], [l], [await idOf(b1)]);
    const { data } = await db.from('audit_log').select('entity_id, details').eq('id', r.data.fix_id).single();
    await op({ op: 'finish', month: M1, difference: 0, snapshot: {} });
    expect([data!.entity_id, data!.details.months, (await undo(r)).error?.message]).toEqual([M1, [M1, M2], expect.stringMatching(/January 1950/)]);
  });
  it('undoes a change across two open months', async () => {
    const [x, y] = [row('1950-01-11', 20), row('1950-02-03', 20)];
    await imp([x, y], { months: [...months('checking'), { ...months('checking')[0], month: M2, through: '1950-02-28' }] });
    const [b1, b2, l] = [await bankId(x.fingerprint), await bankId(y.fingerprint), await tx({ amount: 20 })];
    await link([b1], [l]);
    const before = await state();
    const r = await link([b2], [l], [before[0].id]);
    expect([(await undo(r)).error, await state()]).toEqual([null, before]);
  });
  it('refuses undo once a freed deposit is marked as old-account money', async () => {
    const { b45, b20, l25, l20, old } = await taken();
    const r = await link([b45], [l25, l20], [old]);
    await op({ op: 'old_money', bank_row_id: b20 });
    const before = await state();
    expect([(await undo(r)).error?.message, await state()]).toEqual([expect.stringMatching(/old account/), before]);
  });
  it('logs every month an unmatched pair touched', async () => {
    const [x, y] = [row('1950-01-31', -30), row('1950-02-01', 30)];
    await imp([x, y], { months: [...months('checking'), { ...months('checking')[0], month: M2, through: '1950-02-28' }] });
    const b1 = await bankId(x.fingerprint);
    await link([b1, await bankId(y.fingerprint)], []);
    const r = await op({ op: 'unlink', bank_row_id: b1 });
    expect((await db.from('audit_log').select('details').eq('id', r.data.fix_id).single()).data!.details.months).toEqual([M1, M2]);
  });
  it('sends an entry from a reconciled month back to waiting when its match ends', async () => {
    const r = row('1950-02-02', 40);
    await imp([r], { months: [...months('checking'), { ...months('checking')[0], month: M2, through: '1950-02-28' }] });
    const [b, t, other] = [await bankId(r.fingerprint), await tx(), await tx({ occurred_on: '1950-02-01' })];
    await op({ op: 'finish', month: M1, difference: 0, snapshot: { waiting: [t] } });
    await link([b], [t]);
    await link([b], [other], [await idOf(b)]);
    expect((await db.from('bank_waiting').select('transaction_id').eq('transaction_id', t)).data).toHaveLength(1);
  });
  it('takes a bank row out of a move between the accounts, and undo makes the move again', async () => {
    const [x, y] = [row('1950-01-11', -30), row('1950-01-11', 30)];
    await imp([x, y]);
    const [b1, b2, l] = [await bankId(x.fingerprint), await bankId(y.fingerprint), await tx({ amount: 30 })];
    await link([b1, b2], []);
    const before = await state();
    const r = await link([b2], [l], [before[0].id]);
    const during = await state();
    await undo(r);
    expect([during.length, during[0].bank, await state()]).toEqual([1, [b2], before]);
  });
  it('unmatching keeps how the match was made, for undo', async () => {
    const { b20 } = await taken();
    const before = await state();
    await undo(await op({ op: 'unlink', bank_row_id: b20 }));
    expect(await state()).toEqual(before);
  });
});

describe('finishing', () => {
  it('refuses changes in a reconciled month', async () => {
    const { b, t } = await pair();
    await op({ op: 'finish', month: M1, difference: 0, snapshot: {} });
    expect((await op({ op: 'link', how: 'hand', bank: [b], ledger: [t] })).error?.message).toMatch(/reconciled/);
  });
  it('needs a reason to close with a difference', async () => {
    await pair();
    expect((await op({ op: 'finish', month: M1, difference: 40, snapshot: {} })).error?.message).toMatch(/Say why/);
  });
  it('refuses a month whose earlier month is open', async () => {
    await imp([row('1950-01-05', 10), row('1950-02-05', 10)], { months: [...months('checking'), { month: M2, account: 'checking', start: 100, end: 100, through: '1950-02-28' }] });
    expect((await op({ op: 'finish', month: M2, difference: 0, snapshot: {} })).error?.message).toMatch(/January 1950/);
  });
  const finished = async () => {
    const { b, t } = await pair();
    await op({ op: 'link', how: 'hand', bank: [b], ledger: [t] });
    await op({ op: 'finish', month: M1, difference: 0, snapshot: { matches: [{ bank: [b], ledger: [{ id: t, amount: 40, date: '1950-01-10' }] }], open: [] } });
    return t;
  };
  it('refuses to finish on figures someone else has since changed', async () => {
    const { b, t } = await pair();
    await op({ op: 'link', how: 'hand', bank: [b], ledger: [t] });
    expect((await op({ op: 'finish', month: M1, difference: 0, snapshot: {}, after: 0 })).error?.message).toMatch(/Someone else/);
  });
  it('changes an amount back in a reconciled month', async () => {
    const t = await finished();
    await db.from('financial_transactions').update({ amount: 45 }).eq('id', t);
    await op({ op: 'change_back', month: M1, transaction_id: t });
    expect((await live(t)).amount).toBe(40);
  });
  it('restores a voided entry in a reconciled month', async () => {
    const t = await finished();
    await db.from('financial_transactions').update({ voided_at: new Date().toISOString() }).eq('id', t);
    await op({ op: 'change_back', month: M1, transaction_id: t });
    expect((await live(t)).voided_at).toBeNull();
  });
  it('voids an entry added after the month was reconciled', async () => {
    await finished();
    const late = await tx({ amount: 9 });
    await op({ op: 'change_back', month: M1, transaction_id: late });
    expect((await live(late)).voided_at).not.toBeNull();
  });
  it('puts the match back when an entry is changed back after reopening', async () => {
    const t = await finished();
    await db.from('financial_transactions').update({ amount: 45 }).eq('id', t);
    // Straight to the table: the real reopen is refused while any later month is reconciled, and the mirrored data may have some.
    await db.from('bank_months').update({ finished_at: null, difference: null }).eq('month', M1);
    await op({ op: 'auto', links: [] });
    const ended = (await links()).length;
    await op({ op: 'change_back', month: M1, transaction_id: t });
    expect([ended, (await links()).length]).toEqual([0, 1]);
  });
  /** January reconciled with a check waiting, which February's bank row then cleared. */
  const cleared = async () => {
    const r = row('1950-02-03', 40);
    await imp([row('1950-01-05', 10), r], { months: [...months('checking'), { month: M2, account: 'checking', start: 100, end: 100, through: '1950-02-28' }] });
    const t = await tx({ occurred_on: '1950-01-28' });
    const b = await bankId(r.fingerprint);
    await op({ op: 'link', bank: [b], ledger: [t] });
    await op({ op: 'finish', month: M1, difference: 0, snapshot: { matches: [], waiting: [t], open: [] } });
    return { b, t };
  };
  const waits = async (t: number) => (await db.from('bank_waiting').select('transaction_id').eq('transaction_id', t)).data!.length;
  it('puts a reconciled month’s entry back to waiting when its later match is ended', async () => {
    const { b, t } = await cleared();
    await op({ op: 'unlink', bank_row_id: b });
    expect(await waits(t)).toBe(1);
  });
  it('puts it back to waiting from the reconciled month too', async () => {
    const { t } = await cleared();
    await db.from('financial_transactions').update({ amount: 41 }).eq('id', t);
    await op({ op: 'auto', links: [] });
    const before = await waits(t);
    const { error } = await op({ op: 'change_back', month: M1, transaction_id: t });
    expect([before, error, await waits(t)]).toEqual([0, null, 1]);
  });
  it('covers a month to its last day', async () => {
    await imp([row('1950-01-05', 10)], { months: [{ ...months('checking')[0], through: '1950-01-20' }] });
    await op({ op: 'cover_month', month: M1 });
    const { data } = await db.from('bank_month_balances').select('covered_through').eq('month', M1).single();
    expect(data!.covered_through).toBe('1950-01-31');
  });
  it('says so when the month being edited was deleted', async () => {
    expect((await op({ op: 'edit_month', month: M1, note: 'x' })).error?.message).toMatch(/deleted/);
  });
  it('reopens newest first', async () => {
    await imp([row('1950-01-05', 10), row('1950-02-05', 10)], { months: [...months('checking'), { month: M2, account: 'checking', start: 100, end: 100, through: '1950-02-28' }] });
    await op({ op: 'finish', month: M1, difference: 0, snapshot: {} });
    await op({ op: 'finish', month: M2, difference: 0, snapshot: {} });
    expect((await op({ op: 'reopen', month: M1 })).error?.message).toMatch(/February 1950/);
  });
  it('never deletes a reconciled month', async () => {
    await pair();
    await op({ op: 'finish', month: M1, difference: 0, snapshot: {} });
    expect((await op({ op: 'delete_month', month: M1 })).error?.message).toMatch(/reconciled/);
  });
  it('refuses to delete a month matched into a reconciled one', async () => {
    const [x, y] = [row('1950-01-31', -40), row('2999-01-01', 40)];
    await imp([x, y], { months: [...months('checking'), { month: LAST, account: 'checking', start: 100, end: 140, through: '2999-01-31' }] });
    await op({ op: 'link', bank: [await bankId(x.fingerprint), await bankId(y.fingerprint)], ledger: [] });
    await op({ op: 'finish', month: M1, difference: 0, snapshot: {} });
    expect((await op({ op: 'delete_month', month: LAST })).error?.message).toMatch(/January 1950, which is reconciled/);
  });
  it('deletes a month’s bank rows and leaves the ledger alone', async () => {
    // Only the newest month can go, so this one sits after any real month in the mirrored data.
    const r = row('2999-01-11', 40);
    await imp([r], { months: [{ month: LAST, account: 'checking', start: 0, end: 40, through: '2999-01-31' }] });
    const t = await tx({ occurred_on: '1950-01-10' });
    await op({ op: 'link', how: 'hand', bank: [await bankId(r.fingerprint)], ledger: [t] });
    await op({ op: 'delete_month', month: LAST });
    const { count } = await db.from('bank_rows').select('*', { count: 'exact', head: true }).eq('month', LAST);
    expect([count, (await live(t)).voided_at]).toEqual([0, null]);
  });
});
