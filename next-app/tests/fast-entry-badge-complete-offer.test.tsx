import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const calls = vi.hoisted(() => ({ add: vi.fn() }));
vi.mock('../src/app/admin/(workspace)/advancement/fast-entry/actions', () => ({ addLedgerEntries: calls.add }));

import { BadgeCompleteOffer } from '../src/app/admin/(workspace)/advancement/fast-entry/badge-complete-offer';
import type { CompletedBadge } from '../src/app/admin/(workspace)/advancement/fast-entry/badge-complete';

/**
 * Catch it at entry (Patrick, 2026-12-06): after a Fast Entry save completes a merit badge, the leader is offered the
 * award in one click, dated and signed off as the save was; "Not now" leaves it to the audit.
 */
const badge = (scoutId: string, scoutName: string, mbId = 'climbing', mbName = 'Climbing'): CompletedBadge => ({
  scoutId,
  scoutName,
  mbId,
  mbName,
  code: `MB:${mbId}`,
  label: `${mbName} — Merit Badge Earned`
});
const saves = () => calls.add.mock.calls.map((c) => c[0] as FormData);
const sent = () => JSON.parse(saves()[0].get('items') as string);

// Braces matter: a function returned from beforeEach is run as the test's teardown, so returning the mock would call it.
beforeEach(() => {
  calls.add.mockResolvedValue({ ok: true, inserted: 1 });
});
afterEach(() => {
  cleanup();
  calls.add.mockReset();
});

describe('BadgeCompleteOffer', () => {
  it('Offer_NamesTheBadgeAndTheScout', () => {
    render(<BadgeCompleteOffer badges={[badge('A01', 'Ben B')]} date="2026-11-08" by="KPD" />);
    expect(screen.getByText(/That completes/).textContent).toBe('That completes Climbing for Ben B. Record the merit badge as earned?');
  });

  it('Offer_SaysTheDateAndSignOffItWillUse', () => {
    render(<BadgeCompleteOffer badges={[badge('A01', 'Ben B')]} date="2026-11-08" by="KPD" />);
    expect(screen.getByText(/Dated/).textContent).toBe('Dated Nov 8, 2026, signed off by KPD, as this save was.');
  });

  it('Offer_ListsSeveralScoutsUnderTheirBadge', () => {
    render(<BadgeCompleteOffer badges={[badge('A01', 'Ben B'), badge('A02', 'Eloise L')]} date="2026-11-08" by="KPD" />);
    expect(screen.getByRole('listitem').textContent).toBe('Climbing: Ben B, Eloise L');
  });

  it('Record_SavesTheAwardRows_AsFastEntryWritesThem', async () => {
    render(<BadgeCompleteOffer badges={[badge('A01', 'Ben B')]} date="2026-11-08" by="KPD" />);
    await userEvent.click(screen.getByRole('button', { name: 'Record Climbing' }));
    await waitFor(() => expect(saves().length).toBe(1));
    expect(sent()).toEqual([{ scout_id: 'A01', kind: 'merit_badge_award', code: 'MB:climbing', label: 'Climbing — Merit Badge Earned', unit: 'award' }]);
  });

  it('Record_SaysWhatItRecorded_AndTellsTheCard', async () => {
    const onRecorded = vi.fn();
    render(<BadgeCompleteOffer badges={[badge('A01', 'Ben B')]} date="2026-11-08" by="KPD" onRecorded={onRecorded} />);
    await userEvent.click(screen.getByRole('button', { name: 'Record Climbing' }));
    expect([(await screen.findByText(/Recorded/)).textContent, onRecorded.mock.calls.length]).toEqual(['Recorded Climbing for Ben B.', 1]);
  });

  it('Record_AFailedSave_SaysWhyAndKeepsTheOffer', async () => {
    calls.add.mockResolvedValueOnce({ ok: false, inserted: 0, error: 'Can’t award Climbing yet' });
    render(<BadgeCompleteOffer badges={[badge('A01', 'Ben B')]} date="2026-11-08" by="KPD" />);
    await userEvent.click(screen.getByRole('button', { name: 'Record Climbing' }));
    expect([await screen.findByText('Can’t award Climbing yet'), screen.getByRole('button', { name: 'Record Climbing' })]).toBeTruthy();
  });

  it('Record_SaysAlreadyRecorded_WhenNothingWasWritten', async () => {
    calls.add.mockResolvedValueOnce({ ok: true, inserted: 0 });
    render(<BadgeCompleteOffer badges={[badge('A01', 'Ben B')]} date="2026-11-08" by="KPD" />);
    await userEvent.click(screen.getByRole('button', { name: 'Record Climbing' }));
    expect((await screen.findByText(/already recorded/)).textContent).toBe('Climbing for Ben B was already recorded.');
  });

  it('Record_ADoubleClick_SendsOneSave', async () => {
    let finish: (v: unknown) => void = () => {};
    calls.add.mockReturnValueOnce(new Promise((r) => (finish = r)));
    render(<BadgeCompleteOffer badges={[badge('A01', 'Ben B')]} date="2026-11-08" by="KPD" />);
    const button = screen.getByRole('button', { name: 'Record Climbing' });
    button.click();
    button.click();
    finish({ ok: true, inserted: 1 });
    await screen.findByText(/Recorded/);
    expect(saves().length).toBe(1);
  });

  it('NotNow_HidesTheOffer_WithoutSaving', async () => {
    render(<BadgeCompleteOffer badges={[badge('A01', 'Ben B')]} date="2026-11-08" by="KPD" />);
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect([screen.queryByText(/That completes/), saves().length]).toEqual([null, 0]);
  });
});
