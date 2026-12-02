import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BuilderPanels } from '../src/app/admin/(workspace)/events/[id]/builder-panels';

const updateSlot = vi.fn();
const deleteSlot = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() })
}));
vi.mock('../src/app/admin/(workspace)/events/actions', () => ({
  updateSignup: vi.fn(async () => ({ ok: true })),
  addPrice: vi.fn(), deletePrice: vi.fn(), updatePrice: vi.fn(), backfillPrices: vi.fn(),
  addSlot: vi.fn(),
  deleteSlot: (...args: unknown[]) => deleteSlot(...args),
  updateSlot: (...args: unknown[]) => updateSlot(...args),
  addQuestion: vi.fn(), deleteQuestion: vi.fn(),
  disableSignup: vi.fn(), addGroupSet: vi.fn(), updateGroupSet: vi.fn(), deleteGroupSet: vi.fn(),
  setQuestionPrintAllowed: vi.fn()
}));

/**
 * A refused job edit or delete must say why where the leader can see it.
 * Before 2026-12-01 the message rendered only inside the "Add a job" card,
 * which is closed by default, so a refused Save or Remove looked like
 * nothing happened (found by the Posts prototype parity audit).
 */
function renderJobs() {
  render(
    <BuilderPanels
      signupId={1}
      calendarEntryId={2}
      entrySlug="zz-post"
      entryDate="2026-10-09"
      endDate="2026-10-11"
      signup={{ attendance_enabled: true, status: 'open' }}
      prices={[]}
      slots={[{ id: 11, kind: 'task', label: 'Cashier', code: 'CASH', attendance_required: false }]}
      questions={[]}
      sets={[]}
    />
  );
}

describe('Builder — Jobs: a refused edit or delete is visible with Add a job closed', () => {
  beforeEach(() => {
    updateSlot.mockReset();
    deleteSlot.mockReset();
  });

  it('Leader_SeesTheRefusal_WhenAJobEditIsRejected', async () => {
    updateSlot.mockResolvedValue({ ok: false, error: 'Code CASH is already used on this event.' });
    const user = userEvent.setup();
    renderJobs();
    await user.click(screen.getByRole('tab', { name: /jobs/i }));
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await user.type(screen.getByDisplayValue('Cashier'), ' 2');
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText('Code CASH is already used on this event.')).toBeTruthy();
  });

  it('Leader_SeesTheRefusal_WhenAJobDeleteIsRejected', async () => {
    deleteSlot.mockResolvedValue({ ok: false, error: 'Only a leader can remove a job.' });
    const user = userEvent.setup();
    renderJobs();
    await user.click(screen.getByRole('tab', { name: /jobs/i }));
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.click(screen.getByRole('button', { name: 'Yes, remove' }));
    expect(await screen.findByText('Only a leader can remove a job.')).toBeTruthy();
  });
});
