import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const createScout = vi.fn<(fd: FormData) => Promise<{ ok: true }>>(async () => ({ ok: true }));
vi.mock('../src/app/admin/(workspace)/advancement/lookups/actions', () => ({ createScout: (fd: FormData) => createScout(fd) }));
vi.mock('../src/app/admin/(workspace)/advancement/lookups/school-actions', () => ({ listSchools: async () => [], addSchool: async () => ({ ok: true }) }));

import { ScoutForm } from '../src/app/admin/(workspace)/advancement/roster/scout-form';

/**
 * Add Webelos into a household asks how each adult there relates to the new youth (2026-12-09): the 2026 Webelos
 * families were set up parents-first and every Webelos landed with no parent link. An adult already parent of a
 * scout in the household is linked automatically, so they are named, not asked.
 */
const households = [
  {
    id: 51,
    label: 'Gabbard',
    adults: [
      { personId: 190, name: 'Adam Gabbard', carer: false },
      { personId: 198, name: 'Niniane Okiersey', carer: true }
    ]
  },
  { id: 52, label: 'Empty house' }
];

async function fillAndPick(householdLabel: string) {
  const user = userEvent.setup();
  render(<ScoutForm ranks={[]} onClose={() => {}} webelos suggestedId="F08" households={households} />);
  await user.type(screen.getByRole('textbox', { name: 'First Name' }), 'Kellan');
  await user.type(screen.getByRole('textbox', { name: 'Last Name' }), 'Gabbard');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Household' }), householdLabel);
  return user;
}

beforeEach(() => createScout.mockClear());

describe('ScoutForm household links', () => {
  it('Leader_PickingAHousehold_IsAskedAboutEachUnlinkedAdult', async () => {
    await fillAndPick('Gabbard');
    expect(screen.getAllByRole('radiogroup').map((g) => g.getAttribute('aria-label'))).toEqual(['How Adam Gabbard is related to this Webelos']);
  });

  it('Leader_PickingAHousehold_SeesWhoIsLinkedAutomatically', async () => {
    await fillAndPick('Gabbard');
    expect(screen.getByText(/Niniane Okiersey is linked automatically/)).toBeTruthy();
  });

  it('Leader_CreatingWithoutAnswering_IsToldWhoAndNothingIsCreated', async () => {
    const user = await fillAndPick('Gabbard');
    await user.click(screen.getByRole('button', { name: 'Create Webelos' }));
    expect([createScout.mock.calls.length, screen.getByRole('alert').textContent]).toEqual([0, 'Can’t create yet: say how Adam Gabbard is related']);
  });

  it('Leader_ChoosingParent_SendsTheHouseholdAndTheParentLink', async () => {
    const user = await fillAndPick('Gabbard');
    await user.click(screen.getByRole('radio', { name: 'Parent' }));
    await user.click(screen.getByRole('button', { name: 'Create Webelos' }));
    const fd = createScout.mock.calls[0][0];
    expect([fd.get('household_id'), fd.get('relation_190')]).toEqual(['51', 'parent_of']);
  });

  it('Leader_PickingAHouseholdWithNoAdults_IsAskedNothing', async () => {
    await fillAndPick('Empty house');
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });
});
