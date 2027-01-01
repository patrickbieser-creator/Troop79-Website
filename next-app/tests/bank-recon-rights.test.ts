import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ cap: vi.fn(), any: vi.fn(), db: vi.fn() }));
vi.mock('../src/lib/require-capability', () => ({ requireCapability: h.cap, requireAnyOf: h.any }));
vi.mock('../src/lib/supabase/server', () => ({ createAdminClient: h.db }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { applyFixAction, finishMonthAction, getStatementAction, previewUploadAction, saveUploadAction } from '../src/app/admin/(workspace)/finance/reconcile/actions';

/** requireCapability redirects (throws) for anyone signed out or without the right, finance.view included. */
beforeEach(() => {
  Object.values(h).forEach((f) => f.mockReset());
  h.cap.mockRejectedValue(new Error('NEXT_REDIRECT'));
  h.any.mockRejectedValue(new Error('NEXT_REDIRECT'));
});

describe('Bank reconciliation rights', () => {
  it.each([
    ['uploading', () => previewUploadAction(new FormData())],
    ['saving an upload', () => saveUploadAction(new FormData())],
    ['a fix', () => applyFixAction({ op: 'undo', fixId: 1 })],
    ['deleting a month', () => applyFixAction({ op: 'delete_month', month: '2026-11' })],
    ['finishing a month', () => finishMonthAction({ month: '2026-11', reason: null, coversMonth: true })]
  ])('refuses %s without finance.manage, before touching the database', async (_, call) => {
    await expect(call()).rejects.toThrow('NEXT_REDIRECT');
    expect([h.cap.mock.calls[0], h.db.mock.calls.length]).toEqual([['finance.manage'], 0]);
  });
  it('refuses the statement without a finance right, before touching the database', async () => {
    await expect(getStatementAction('2026-11')).rejects.toThrow('NEXT_REDIRECT');
    expect([h.any.mock.calls[0][0], h.db.mock.calls.length]).toEqual([['finance.manage', 'finance.view'], 0]);
  });
});
