import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

/**
 * Meeting Plan IV's way in on a meeting still on the group plan (2026-12-08): a real button, not a text link, so the
 * planning team can find the card plan. One tap switches the meeting; a refusal is said next to the button.
 */
const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  planOp: vi.fn()
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
// The real action is 'use server'; only the wiring is observable here.
vi.mock('../src/app/(public)/planner/plan-iv-actions', () => ({ planOpAction: mocks.planOp }));

import { CardPlanSwitch } from '../src/app/(public)/planner/card-plan-switch';

beforeEach(() => {
  mocks.refresh.mockReset();
  mocks.planOp.mockReset();
});
afterEach(() => {
  cleanup();
});

describe('CardPlanSwitch', () => {
  it('offers the card plan as a primary button', () => {
    render(<CardPlanSwitch entryId={144} />);
    expect(screen.getByRole('button', { name: 'Use the card plan' }).className).toMatch(/primary/);
  });

  it('switches this meeting to the card plan and reloads the page', async () => {
    mocks.planOp.mockResolvedValue({ ok: true, stamp: 's' });
    render(<CardPlanSwitch entryId={144} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use the card plan' }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(mocks.planOp).toHaveBeenCalledWith({ entryId: 144, op: { op: 'set_model', model: 'cards' } });
  });

  it('says why when the switch is refused', async () => {
    mocks.planOp.mockResolvedValue({ ok: false, error: 'This meeting runs Stations, so it stays on the group plan.' });
    render(<CardPlanSwitch entryId={135} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use the card plan' }));
    expect((await screen.findByRole('alert')).textContent).toContain('runs Stations');
  });
});
