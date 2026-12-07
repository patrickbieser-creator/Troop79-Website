import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PersonFirstForm from '../src/app/(public)/posts/[slug]/person-first-form';
import type { EventSignup, HouseholdEntry, SignupSlot } from '../src/lib/event-signup';
import type { SlotOffer } from '../src/lib/slot-offers';
import type { Household } from '../src/lib/households';

/**
 * Potluck notes on the family sign-up form (Patrick, 2026-12-07): a family that takes an item says what it is
 * bringing, and every family sees what the others have already offered, so nobody brings the fourth lasagna.
 */
const signup: EventSignup = {
  id: 1,
  status: 'open',
  deadline: '2099-01-01T00:00:00Z',
  capacity: null,
  waitlist_enabled: false,
  attendance_enabled: true,
  drivers_needed: false,
  guest_mode: 'none',
  audience: 'both',
  payment_instructions: null,
  needs_permission_slip: false,
  needs_ahmr_c: false,
  notes_prompt: null,
  guest_prompt: null,
  slots_title: 'Pot Luck'
};
const household = {
  key: '7',
  label: 'Example',
  scouts: [{ id: 'S1', personId: 301, displayName: 'Robin Example' }],
  adults: []
} as unknown as Household;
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
const MAIN = slot(35, 'Main Dish');
const DESSERT = slot(36, 'Dessert');
const saved = (over: Partial<HouseholdEntry> = {}): HouseholdEntry =>
  ({ id: 9, person_kind: 'scout', person_id: 301, status: 'yes', participation: 'full', price_id: null, days: null, guest_count: 0, claims: [35], claimComments: { 35: 'Chili' }, answers: [], ...over }) as unknown as HouseholdEntry;

const twoScouts = {
  key: '7',
  label: 'Example',
  scouts: [
    { id: 'S1', personId: 301, displayName: 'Robin Example' },
    { id: 'S2', personId: 302, displayName: 'Second Example' }
  ],
  adults: []
} as unknown as Household;

function renderForm(opts: { offers?: Record<number, SlotOffer[]>; existing?: HouseholdEntry[]; existingClaims?: { slotId: number; personKey: string; comment?: string | null }[]; household?: Household; slots?: SignupSlot[] } = {}) {
  return render(
    <PersonFirstForm
      eventId={121}
      signup={signup}
      household={opts.household ?? household}
      prices={[]}
      questions={[]}
      slots={opts.slots ?? [MAIN, DESSERT]}
      offers={opts.offers}
      existingClaims={opts.existingClaims ?? []}
      existing={opts.existing ?? []}
      submitAction={vi.fn()}
      cancelAction={vi.fn()}
    />
  );
}
const hidden = (name: string) => (document.querySelector(`input[name="${name}"]`) as HTMLInputElement | null)?.value;
const noteBox = (label: string) => screen.queryByLabelText(`What are you bringing for ${label}?`) as HTMLInputElement | null;
const row = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}`) }).closest('li') as HTMLElement;

type User = ReturnType<typeof userEvent.setup>;
/** Mark the nth person in the household as attending (0 = the first listed). */
async function attend(user: User, nth = 0) {
  const btn = screen.getAllByRole('button', { name: 'Attending' })[nth];
  if (btn.getAttribute('aria-pressed') !== 'true') await user.click(btn);
}
/** Attending, then one press on the item: it goes to the first person attending. */
async function take(user: User, label: string) {
  await attend(user);
  await user.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));
}
const claimed = () => JSON.parse(hidden('slotClaims') ?? '{}') as Record<string, number[]>;

describe('PersonFirstForm: what a family is bringing', () => {
  it('Family_SeesWhatOthersOffered_UnderTheItem', async () => {
    renderForm({ offers: { 35: [{ text: 'Lasagna', by: 'Rivera' }, { text: 'Pulled pork', by: 'Okafor' }] } });
    await attend(userEvent.setup());
    const list = within(row('Main Dish')).getByRole('list', { name: 'Already offered for Main Dish' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Lasagna Rivera', 'Pulled pork Okafor']);
  });

  it('AnOfferWithNoFamilyName_IsListedWithoutOne', async () => {
    renderForm({ offers: { 36: [{ text: 'Apple pie', by: null }] } });
    await attend(userEvent.setup());
    expect(within(row('Dessert')).getByText('Apple pie')).toBeTruthy();
  });

  it('ItemWithNothingOffered_ShowsNoList', async () => {
    renderForm({ offers: { 35: [{ text: 'Lasagna', by: 'Rivera' }] } });
    await attend(userEvent.setup());
    expect(within(row('Dessert')).queryByRole('list')).toBeNull();
  });

  it('NoteBox_IsAbsent_UntilTheFamilyTakesTheItem', async () => {
    renderForm();
    await attend(userEvent.setup());
    expect(noteBox('Main Dish')).toBeNull();
  });

  it('Family_CanSayWhatTheyAreBringing_OnceTheyTakeAnItem', async () => {
    const user = userEvent.setup();
    renderForm();
    await take(user, 'Main Dish');
    await user.type(noteBox('Main Dish')!, 'Lasagna');
    expect(JSON.parse(hidden('slotComments') ?? '{}')).toEqual({ 35: 'Lasagna' });
  });

  it('NoteBox_TellsTheFamily_OthersWillSeeIt', async () => {
    const user = userEvent.setup();
    renderForm();
    await take(user, 'Main Dish');
    expect(within(row('Main Dish')).getByText(/Other families see this/)).toBeTruthy();
  });

  it('SavedNote_IsInTheBox_WhenTheFormOpensAgain', () => {
    renderForm({ existing: [saved()], existingClaims: [{ slotId: 35, personKey: 's0', comment: 'Chili' }] });
    expect(noteBox('Main Dish')!.value).toBe('Chili');
  });

  it('SavedNote_IsSentBack_WhenNothingElseChanges', () => {
    // The action writes every claim again with the note the form carries: a form that left the note out wiped it.
    renderForm({ existing: [saved()], existingClaims: [{ slotId: 35, personKey: 's0', comment: 'Chili' }] });
    expect(JSON.parse(hidden('slotComments') ?? '{}')).toEqual({ 35: 'Chili' });
  });

  it('Save_IsOff_WhenTheSavedFormIsUntouched', () => {
    renderForm({ existing: [saved()], existingClaims: [{ slotId: 35, personKey: 's0', comment: 'Chili' }] });
    expect((screen.getByRole('button', { name: 'Saved' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('ChangingOnlyTheNote_TurnsSaveOn', async () => {
    const user = userEvent.setup();
    renderForm({ existing: [saved()], existingClaims: [{ slotId: 35, personKey: 's0', comment: 'Chili' }] });
    await user.type(noteBox('Main Dish')!, ' and cornbread');
    expect((screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('Note_IsSentWithoutTheSpacesAroundIt', async () => {
    const user = userEvent.setup();
    renderForm();
    await take(user, 'Main Dish');
    await user.type(noteBox('Main Dish')!, '  Lasagna  ');
    expect(JSON.parse(hidden('slotComments') ?? '{}')).toEqual({ 35: 'Lasagna' });
  });

  it('ANoteOfOnlySpaces_IsNotSent_AndLeavesSaveOff', async () => {
    const user = userEvent.setup();
    renderForm({ existing: [saved({ claimComments: {} })], existingClaims: [{ slotId: 35, personKey: 's0', comment: null }] });
    await user.type(noteBox('Main Dish')!, '   ');
    expect([JSON.parse(hidden('slotComments') ?? '{}'), (screen.getByRole('button', { name: 'Saved' }) as HTMLButtonElement).disabled]).toEqual([{}, true]);
  });

  it('WhatOthersOffered_StaysInView_AfterTheFamilyTakesTheItem', async () => {
    const user = userEvent.setup();
    renderForm({ offers: { 35: [{ text: 'Lasagna', by: 'Rivera' }] } });
    await take(user, 'Main Dish');
    expect(within(row('Main Dish')).getByText('Lasagna')).toBeTruthy();
  });

  it('TwoInTheFamily_OnOneItem_ShareOneBox', () => {
    renderForm({
      household: twoScouts,
      existing: [saved(), saved({ id: 10, person_id: 302 })],
      existingClaims: [
        { slotId: 35, personKey: 's0', comment: 'Chili' },
        { slotId: 35, personKey: 's1', comment: 'Chili' }
      ]
    });
    expect([screen.getAllByLabelText('What are you bringing for Main Dish?').length, noteBox('Main Dish')!.value]).toEqual([1, 'Chili']);
  });

  it('DifferentSavedNotesOnOneItem_AreKeptTogether_NotDropped', () => {
    // Only a leader's edit can leave two notes on one family's item: neither is lost when the family saves.
    renderForm({
      household: twoScouts,
      existing: [saved(), saved({ id: 10, person_id: 302, claimComments: { 35: 'Cornbread' } })],
      existingClaims: [
        { slotId: 35, personKey: 's0', comment: 'Chili' },
        { slotId: 35, personKey: 's1', comment: 'Cornbread' }
      ]
    });
    expect(noteBox('Main Dish')!.value).toBe('Chili; Cornbread');
  });

  it('GivingTheItemBack_DropsItsNote_FromWhatIsSent', async () => {
    const user = userEvent.setup();
    renderForm({ existing: [saved()], existingClaims: [{ slotId: 35, personKey: 's0', comment: 'Chili' }] });
    await user.click(within(row('Main Dish')).getByRole('button', { name: 'Remove' }));
    expect([noteBox('Main Dish'), JSON.parse(hidden('slotComments') ?? '{}')]).toEqual([null, {}]);
  });

  describe('one step at a time (Patrick, 2026-12-07)', () => {
    it('Items_AreNotOnScreen_UntilSomeoneIsAttending', () => {
      renderForm({ offers: { 35: [{ text: 'Lasagna', by: 'Rivera' }] } });
      expect([screen.queryByRole('button', { name: /^Main Dish/ }), screen.queryByText('Lasagna')]).toEqual([null, null]);
    });

    it('TheSection_SaysWhatOpensIt_WhileNobodyIsAttending', () => {
      renderForm();
      expect(screen.getByText('Pot Luck').parentElement!.textContent).toContain('Mark who’s attending above');
    });

    it('Items_Appear_OnceSomeoneIsAttending', async () => {
      renderForm();
      await attend(userEvent.setup());
      expect(screen.getAllByRole('button', { name: /I can bring this/ }).length).toBe(2);
    });

    it('OnePress_GivesTheItemToTheFirstPersonAttending', async () => {
      const user = userEvent.setup();
      renderForm({ household: twoScouts });
      await attend(user, 1);
      await attend(user, 0);
      await user.click(screen.getByRole('button', { name: /^Main Dish/ }));
      expect(claimed()).toEqual({ 's:S1': [35] });
    });

    it('OnePress_OpensTheNote_WithTheCursorInIt', async () => {
      const user = userEvent.setup();
      renderForm();
      await take(user, 'Main Dish');
      expect(document.activeElement).toBe(noteBox('Main Dish'));
    });

    it('OnePress_ShowsWhoHasIt_Highlighted_AmongThoseAttending', async () => {
      const user = userEvent.setup();
      renderForm({ household: twoScouts });
      await attend(user, 0);
      await attend(user, 1);
      await user.click(screen.getByRole('button', { name: /^Main Dish/ }));
      const picks = within(row('Main Dish')).getAllByRole('button', { name: /Example/ }).map((b) => [b.textContent, b.getAttribute('aria-pressed')]);
      expect(picks).toEqual([['Robin Example', 'true'], ['Second Example', 'false']]);
    });

    it('SwitchingToAnotherPerson_IsPressTheNewOne_ThenTheOld', async () => {
      // Two in a family may share a job (a crew of six), so a press adds a person and never takes one away.
      const user = userEvent.setup();
      renderForm({ household: twoScouts });
      await attend(user, 0);
      await attend(user, 1);
      await user.click(screen.getByRole('button', { name: /^Main Dish/ }));
      await user.click(within(row('Main Dish')).getByRole('button', { name: /Second Example/ }));
      await user.click(within(row('Main Dish')).getByRole('button', { name: /Robin Example/ }));
      expect(claimed()).toEqual({ 's:S2': [35] });
    });

    it('PressingThePersonWhoHasIt_GivesTheItemBack', async () => {
      const user = userEvent.setup();
      renderForm();
      await take(user, 'Main Dish');
      await user.click(within(row('Main Dish')).getByRole('button', { name: /Robin Example/ }));
      expect([claimed(), noteBox('Main Dish')]).toEqual([{}, null]);
    });

    it('PressingAnItemTheFamilyAlreadyHas_KeepsIt', async () => {
      const user = userEvent.setup();
      renderForm();
      await take(user, 'Main Dish');
      await user.click(screen.getByRole('button', { name: /^Main Dish/ }));
      expect(claimed()).toEqual({ 's:S1': [35] });
    });

    it('SomeoneWhoStopsAttending_LetsTheirItemGo', async () => {
      const user = userEvent.setup();
      renderForm();
      await take(user, 'Main Dish');
      await user.type(noteBox('Main Dish')!, 'Lasagna');
      await user.click(screen.getByRole('button', { name: 'Can’t make it' }));
      expect([claimed(), JSON.parse(hidden('slotComments') ?? '{}')]).toEqual([{}, {}]);
    });

    it('AnItemThatIsFull_IsNotTaken_ByAPress', async () => {
      const user = userEvent.setup();
      renderForm({ slots: [{ ...MAIN, needed: 2, filled: 2 }, DESSERT] });
      await take(user, 'Main Dish');
      expect(claimed()).toEqual({});
    });

    it('AnAdultsOnlyItem_SkipsTheScout_AndGoesToTheFirstAdultAttending', async () => {
      const user = userEvent.setup();
      const family = { ...household, adults: [{ key: 'pe9', personId: 9, leaderCode: null, name: 'Parent Example', relationship: 'Mom', email: null, defaultVehicleSeats: null }] } as unknown as Household;
      renderForm({ household: family, slots: [{ ...MAIN, eligibility: 'adults' }, DESSERT] });
      await attend(user, 0);
      await attend(user, 1);
      await user.click(screen.getByRole('button', { name: /^Main Dish/ }));
      expect(claimed()).toEqual({ 'a:pe9': [35] });
    });
  });
});
