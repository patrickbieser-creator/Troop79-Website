import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { BringList } from '../src/app/(public)/posts/[slug]/bring-list';
import type { SignupSlot } from '../src/lib/event-signup';

/**
 * The bring list once sign-up has closed (Patrick, 2026-12-07): the form is gone, but families still look up what
 * everyone is bringing before they shop.
 */
const slot = (id: number, label: string): SignupSlot => ({
  id,
  kind: 'task',
  label,
  description: null,
  slot_date: null,
  starts_at: null,
  ends_at: null,
  attendance_required: true,
  eligibility: 'both',
  needed: 10,
  sort: 0,
  filled: 2
});
const slots = [slot(35, 'Main Dish'), slot(36, 'Dessert'), slot(37, 'Beverages')];

describe('BringList', () => {
  it('ClosedSignup_ListsWhatWasOffered_UnderEachItem', () => {
    render(<BringList title="Pot Luck" slots={slots} offers={{ 35: [{ text: 'Lasagna', by: 'Rivera' }], 36: [{ text: 'Apple pie', by: null }] }} />);
    const items = ['Main Dish', 'Dessert'].map((label) => within(screen.getByRole('list', { name: `Offered for ${label}` })).getAllByRole('listitem').map((li) => li.textContent));
    expect(items).toEqual([['Lasagna Rivera'], ['Apple pie']]);
  });

  it('ItemWithNothingWritten_IsLeftOut', () => {
    render(<BringList title="Pot Luck" slots={slots} offers={{ 35: [{ text: 'Lasagna', by: 'Rivera' }] }} />);
    expect(screen.queryByText('Beverages')).toBeNull();
  });

  it('NothingWrittenAtAll_RendersNothing', () => {
    const { container } = render(<BringList title="Pot Luck" slots={slots} offers={{}} />);
    expect(container.innerHTML).toBe('');
  });
});
