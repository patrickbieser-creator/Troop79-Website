import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ScoutCredits } from '../src/lib/wreaths/scout-credits';

/**
 * Admin › Wreath Sale › Scout credits (Patrick, 2026-11-28): the treasurer sees each scout's proposed credit, edits any
 * (an edit needs a reason), and posts them after a confirm that names the count and total.
 */
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh }), usePathname: () => '/admin/finance/wreaths' }));
const postScoutCredits = vi.fn();
vi.mock('../src/app/admin/(workspace)/finance/wreaths/credits-actions', () => ({ postScoutCredits }));
const { CreditsPanel } = await import('../src/app/admin/(workspace)/finance/wreaths/credits-panel');

const CREDITS: ScoutCredits = {
  rows: [
    { personId: 100, name: 'Anna Able', chip: null, paidOrders: 3, unpaidOrders: 1, unpaidAmount: 52, earned: 24.5, credited: 0, delta: 24.5, proposed: 24.5 },
    { personId: 200, name: 'Ben Baker', chip: 'inactive', paidOrders: 2, unpaidOrders: 0, unpaidAmount: 0, earned: 12, credited: 12, delta: 0, proposed: 0 },
    { personId: 300, name: 'Cal Cole', chip: null, paidOrders: 0, unpaidOrders: 0, unpaidAmount: 0, earned: 0, credited: 6, delta: -6, proposed: 0 }
  ],
  totals: { earned: 36.5, credited: 18, proposed: 24.5 }
};
const view = (credits = CREDITS) => render(<CreditsPanel saleId={7} year={2026} credits={credits} />);
const rowOf = (name: string) => screen.getByText(name).closest('tr')!;

beforeEach(() => {
  postScoutCredits.mockReset();
  refresh.mockReset();
});

describe('Scout credits tab', () => {
  it('Treasurer_SeesEachScoutsProposedCredit', () => {
    view();
    expect((within(rowOf('Anna Able')).getByRole('spinbutton', { name: 'Credit for Anna Able' }) as HTMLInputElement).value).toBe('24.50');
  });

  it('Treasurer_SeesWhatIsStillUnpaid_BesideTheScout', () => {
    view();
    expect(rowOf('Anna Able').textContent).toContain('1 unpaid · $52.00');
  });

  it('Treasurer_SeesWhenASaleCreditedMoreThanAScoutNowEarns', () => {
    view();
    expect(rowOf('Cal Cole').textContent).toContain('$6.00 more than earned');
  });

  it('Treasurer_SeesTheTotalToPost', () => {
    view();
    expect(screen.getByText('All scouts').closest('tr')!.textContent).toContain('$24.50');
  });

  it('Treasurer_IsAskedWhy_WhenAnAmountIsChanged', async () => {
    view();
    const box = within(rowOf('Anna Able')).getByRole('spinbutton', { name: 'Credit for Anna Able' });
    await userEvent.clear(box);
    await userEvent.type(box, '20{Enter}');
    expect(screen.getByRole('textbox', { name: 'Why Anna Able’s credit changed' })).toBeTruthy();
  });

  it('Treasurer_ConfirmsThePosting_WithTheCountAndTotal', async () => {
    view();
    await userEvent.click(screen.getByRole('button', { name: 'Post credits…' }));
    expect(screen.getByRole('heading', { name: 'Post $24.50 to 1 scout account?' })).toBeTruthy();
  });

  it('Treasurer_PostsWhatTheScreenShowed_AndSeesItLand', async () => {
    postScoutCredits.mockResolvedValue({ ok: true, posted: 1, total: 24.5 });
    view();
    await userEvent.click(screen.getByRole('button', { name: 'Post credits…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Post credits' }));
    await waitFor(() => expect(screen.getByText('Posted $24.50 to 1 scout account.')).toBeTruthy());
    expect(postScoutCredits).toHaveBeenCalledWith(7, [{ personId: 100, amount: 24.5, reason: '', seenProposed: 24.5, seenCredited: 0 }]);
  });

  it('Treasurer_SeesWhyAPostingWasRefused', async () => {
    postScoutCredits.mockResolvedValue({ ok: false, error: 'The figures changed since this page opened.' });
    view();
    await userEvent.click(screen.getByRole('button', { name: 'Post credits…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Post credits' }));
    await waitFor(() => expect(screen.getByText('The figures changed since this page opened.')).toBeTruthy());
  });

  it('Treasurer_SeesTheNewFigures_AfterThePageReloadsWithThePosting', () => {
    const { rerender } = view();
    rerender(<CreditsPanel saleId={7} year={2026} credits={{ rows: [{ ...CREDITS.rows[0], credited: 24.5, delta: 0, proposed: 0 }], totals: { earned: 24.5, credited: 24.5, proposed: 0 } }} />);
    expect((screen.getByRole('spinbutton', { name: 'Credit for Anna Able' }) as HTMLInputElement).value).toBe('0.00');
  });

  it('Treasurer_FindsNothingToPost_WhenEveryoneIsCredited', () => {
    view({ rows: [CREDITS.rows[1]], totals: { earned: 12, credited: 12, proposed: 0 } });
    expect((screen.getByRole('button', { name: 'Post credits…' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
