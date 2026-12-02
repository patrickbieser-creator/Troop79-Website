import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BuilderPanels } from '../src/app/admin/(workspace)/events/[id]/builder-panels';

const updateQuestion = vi.fn();
const updateGroupSet = vi.fn();
const updatePrice = vi.fn();
const updateSlot = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() })
}));
vi.mock('../src/app/admin/(workspace)/events/actions', () => ({
  updateSignup: vi.fn(async () => ({ ok: true })),
  addPrice: vi.fn(), deletePrice: vi.fn(), backfillPrices: vi.fn(),
  updatePrice: (...a: unknown[]) => updatePrice(...a),
  addSlot: vi.fn(), deleteSlot: vi.fn(),
  updateSlot: (...a: unknown[]) => updateSlot(...a),
  addQuestion: vi.fn(), deleteQuestion: vi.fn(),
  updateQuestion: (...a: unknown[]) => updateQuestion(...a),
  disableSignup: vi.fn(), addGroupSet: vi.fn(), deleteGroupSet: vi.fn(),
  updateGroupSet: (...a: unknown[]) => updateGroupSet(...a),
  setQuestionPrintAllowed: vi.fn()
}));

/**
 * Posts decision 20's three standards fixes on the signup builder: the Jobs "When" column reads as a date, the price
 * and job Saves say "Can't save yet" instead of greying out, and questions and assignment sets can be edited.
 */
function renderBuilder() {
  render(
    <BuilderPanels
      signupId={1}
      calendarEntryId={2}
      entrySlug="zz-post"
      entryDate="2026-10-09"
      endDate="2026-10-11"
      signup={{ attendance_enabled: true, status: 'open' }}
      prices={[{ id: 31, label: 'Scout', amount: 40, per: 'event', applies_to: 'scouts' }]}
      slots={[
        { id: 11, kind: 'shift', label: 'Setup crew', code: 'SC', slot_date: '2026-10-10', starts_at: '08:00:00', ends_at: '10:00:00', eligibility: 'both', attendance_required: true }
      ]}
      questions={[{ id: 21, prompt: 'Shoe size', input_type: 'choice', choices: ['S', 'M'], applies_to: 'both', required: true, leader_only: false }]}
      sets={[{ id: 41, kind: 'tent', label: 'Tents', group_count: 0, member_count: 0, self_select: false, family_visible: true, default_capacity: 4 }]}
    />
  );
}

async function openTab(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
  await user.click(screen.getByRole('tab', { name }));
}

describe('Builder — standards fixes (Posts decision 20)', () => {
  beforeEach(() => {
    updateQuestion.mockReset();
    updateGroupSet.mockReset();
    updatePrice.mockReset();
    updateSlot.mockReset();
  });

  it('Leader_SeesAReadableDay_InTheJobsWhenColumn', async () => {
    const user = userEvent.setup();
    renderBuilder();
    await openTab(user, /jobs/i);
    const row = screen.getByText(/Setup crew/).closest('tr')!;
    expect(within(row).getByText(/Sat Oct 10 · 8:00 AM–10:00 AM/)).toBeTruthy();
    expect(row.textContent).not.toContain('2026-10-10');
  });

  it('Leader_SeesCantSaveYet_WhenAPriceLabelIsCleared', async () => {
    const user = userEvent.setup();
    renderBuilder();
    await openTab(user, /price tiers/i);
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await user.clear(screen.getByRole('textbox', { name: 'Tier label' }));
    const save = screen.getByRole('button', { name: /save changes/i });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    await user.click(save);
    expect(screen.getByText(/Can.t save yet: a tier needs a label/)).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Tier label' }).getAttribute('aria-invalid')).toBe('true');
    expect(updatePrice).not.toHaveBeenCalled();
  });

  it('Leader_SeesCantSaveYet_WhenAJobNameIsCleared', async () => {
    const user = userEvent.setup();
    renderBuilder();
    await openTab(user, /jobs/i);
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    await user.clear(screen.getByRole('textbox', { name: 'Job name' }));
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(screen.getByText(/Can.t save yet: a job needs a name/)).toBeTruthy();
    expect(updateSlot).not.toHaveBeenCalled();
  });

  it('Leader_CanEditAQuestion', async () => {
    updateQuestion.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    renderBuilder();
    await openTab(user, /questions/i);
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const prompt = screen.getByRole('textbox', { name: 'Question' });
    await user.clear(prompt);
    await user.type(prompt, 'Boot size');
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(updateQuestion).toHaveBeenCalledWith(21, 1, 2, expect.objectContaining({ prompt: 'Boot size', choices: ['S', 'M'] }));
  });

  it('Leader_SeesTheRefusal_WhenAQuestionEditWouldOrphanAnswers', async () => {
    updateQuestion.mockResolvedValue({ ok: false, error: '“M” was chosen 2 times: keep that option.' });
    const user = userEvent.setup();
    renderBuilder();
    await openTab(user, /questions/i);
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const options = screen.getByRole('textbox', { name: 'Options, comma separated' });
    await user.clear(options);
    await user.type(options, 'S');
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText('“M” was chosen 2 times: keep that option.')).toBeTruthy();
  });

  it('Leader_CanEditAnAssignmentSet', async () => {
    updateGroupSet.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    renderBuilder();
    await openTab(user, /assignments/i);
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const label = screen.getByRole('textbox', { name: 'Set label' });
    await user.clear(label);
    await user.type(label, 'Tent groups');
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(updateGroupSet).toHaveBeenCalledWith(41, 1, 2, { label: 'Tent groups', defaultCapacity: 4 });
  });
});
