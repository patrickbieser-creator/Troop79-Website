import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { createTestEvent, deleteTestEvent, createTestScout, deleteTestScout, TEST_PREFIX, type TestEvent, type TestScout } from './helpers/signup-fixtures';
import { loadSlotOffers, mayReadSlotOffers, slotOffersFrom } from '@/lib/slot-offers';

/**
 * What families have offered to bring (Patrick, 2026-12-07): the notes beside the potluck items, read for the
 * sign-up page so the next family sees them. One line per family per item; only live sign-ups; never the asking
 * family's own (their note is in their own box).
 */
describe('loadSlotOffers', () => {
  const admin = adminClient();
  let event: TestEvent;
  let other: TestEvent;
  let scouts: TestScout[];
  let householdId: number;
  let main: number;
  let dessert: number;
  let otherSlot: number;
  const entries: Record<string, number> = {};

  const addSlot = async (signupId: number, label: string): Promise<number> => {
    const { data, error } = await admin.from('signup_slots').insert({ event_signup_id: signupId, kind: 'task', label: `${TEST_PREFIX} ${label}`, eligibility: 'both', needed: 10 }).select('id').single();
    if (error || !data) throw new Error(`fixture: slot insert failed: ${error?.message}`);
    return data.id;
  };
  const addEntry = async (signupId: number, scout: TestScout, over: Record<string, unknown> = {}): Promise<number> => {
    const { data, error } = await admin.from('signup_entries').insert({ event_signup_id: signupId, person_kind: 'scout', person_id: scout.personId, status: 'yes', participation: 'full', ...over }).select('id').single();
    if (error || !data) throw new Error(`fixture: entry insert failed: ${error?.message}`);
    return data.id;
  };
  const claim = async (slotId: number, entryId: number, comment: string | null, at: string) => {
    const { error } = await admin.from('signup_slot_claims').insert({ slot_id: slotId, signup_entry_id: entryId, comment, created_at: at });
    if (error) throw new Error(`fixture: claim insert failed: ${error.message}`);
  };

  beforeAll(async () => {
    [event, other] = await Promise.all([createTestEvent(admin), createTestEvent(admin)]);
    scouts = [];
    for (const label of ['OfferA', 'OfferB', 'OfferC', 'OfferD', 'OfferE']) scouts.push(await createTestScout(admin, label));
    // The family name of a scout with no stored household is the surname on their person record.
    await admin.from('people').update({ first_name: TEST_PREFIX, last_name: 'OfferC' }).eq('id', scouts[2].personId);
    const { data: hh, error: hhErr } = await admin.from('households').insert({ label: `${TEST_PREFIX} Rivera` }).select('id').single();
    if (hhErr || !hh) throw new Error(`fixture: household insert failed: ${hhErr?.message}`);
    householdId = hh.id;
    main = await addSlot(event.eventSignupId, 'Main Dish');
    dessert = await addSlot(event.eventSignupId, 'Dessert');
    otherSlot = await addSlot(other.eventSignupId, 'Main Dish');

    // Two scouts of one stored household took Main Dish with one note between them.
    entries.a = await addEntry(event.eventSignupId, scouts[0], { household_id: householdId });
    entries.b = await addEntry(event.eventSignupId, scouts[1], { household_id: householdId });
    // A scout with no stored household: the family is their surname.
    entries.c = await addEntry(event.eventSignupId, scouts[2]);
    // Cancelled: their note no longer counts.
    entries.d = await addEntry(event.eventSignupId, scouts[3], { status: 'cancelled' });
    // Took an item, wrote nothing.
    entries.e = await addEntry(event.eventSignupId, scouts[4]);
    entries.x = await addEntry(other.eventSignupId, scouts[2]);

    await claim(main, entries.a, 'Lasagna', '2026-12-01T10:00:00Z');
    await claim(main, entries.b, 'Lasagna', '2026-12-01T10:00:01Z');
    await claim(main, entries.c, 'Pulled pork', '2026-12-02T10:00:00Z');
    await claim(main, entries.d, 'Meatballs', '2026-12-03T10:00:00Z');
    await claim(main, entries.e, null, '2026-12-04T10:00:00Z');
    await claim(dessert, entries.c, 'Apple pie', '2026-12-02T10:00:00Z');
    await claim(otherSlot, entries.x, 'Another party entirely', '2026-12-02T10:00:00Z');
  });

  afterAll(async () => {
    await deleteTestEvent(admin, event);
    await deleteTestEvent(admin, other);
    await admin.from('households').delete().eq('id', householdId);
    for (const s of scouts) await deleteTestScout(admin, s);
  });

  it('Offers_AreListedPerItem_OldestFirst_WithTheFamilyName', async () => {
    const offers = await loadSlotOffers(admin, event.eventSignupId);
    expect(offers[main]).toEqual([
      { text: 'Lasagna', by: `${TEST_PREFIX} Rivera` },
      { text: 'Pulled pork', by: 'OfferC' }
    ]);
  });

  it('Offers_AreKeptApart_ByItem', async () => {
    const offers = await loadSlotOffers(admin, event.eventSignupId);
    expect(offers[dessert]).toEqual([{ text: 'Apple pie', by: 'OfferC' }]);
  });

  it('Offers_NeverIncludeAnotherEvents', async () => {
    const offers = await loadSlotOffers(admin, event.eventSignupId);
    expect(Object.keys(offers).map(Number).sort()).toEqual([main, dessert].sort());
  });

  it('Offers_LeaveOutTheAskingFamilysOwn', async () => {
    const offers = await loadSlotOffers(admin, event.eventSignupId, { exceptEntryIds: [entries.a, entries.b] });
    expect(offers[main]).toEqual([{ text: 'Pulled pork', by: 'OfferC' }]);
  });
});

describe('slotOffersFrom', () => {
  const row = (over: Partial<Parameters<typeof slotOffersFrom>[0][number]>) => ({ slot_id: 1, signup_entry_id: 1, comment: 'Lasagna', household_id: 5, person_id: 50, ...over });

  it('ANoteOfOnlySpaces_IsLeftOut', () => {
    expect(slotOffersFrom([row({ comment: '   ' })], () => 'Rivera')).toEqual({});
  });

  it('OneFamily_WithTwoDifferentNotesOnAnItem_ShowsBoth', () => {
    const offers = slotOffersFrom([row({}), row({ signup_entry_id: 2, person_id: 51, comment: 'Garlic bread' })], () => 'Rivera');
    expect(offers[1].map((o) => o.text)).toEqual(['Lasagna', 'Garlic bread']);
  });

  it('AFamilyWithNoNameOnFile_IsListedWithoutOne', () => {
    expect(slotOffersFrom([row({})], () => null)).toEqual({ 1: [{ text: 'Lasagna', by: null }] });
  });
});

describe('mayReadSlotOffers', () => {
  // A verified adult or a leader on an open attendance form with a bring list, with their household chosen.
  const open = { verdict: 'ok', slotFirst: false, slotCount: 4, locked: false, hasHousehold: true } as const;

  it('AParentOnTheOpenForm_MayReadThem', () => {
    expect(mayReadSlotOffers(open)).toBe(true);
  });

  it('AParentOnAClosedSignup_MayReadThem_WithNoHouseholdChosen', () => {
    expect(mayReadSlotOffers({ ...open, locked: true, hasHousehold: false })).toBe(true);
  });

  it.each(['anon', 'sign-in', 'parent'] as const)('AVisitorWhoMayNotSignUp_MayNot (%s)', (verdict) => {
    expect(mayReadSlotOffers({ ...open, locked: true, verdict })).toBe(false);
  });

  it('AJobBoard_NeverSharesItsNotes', () => {
    expect(mayReadSlotOffers({ ...open, slotFirst: true })).toBe(false);
  });

  it('ALeaderWhoHasNotChosenAFamilyYet_ReadsNothing', () => {
    expect(mayReadSlotOffers({ ...open, hasHousehold: false })).toBe(false);
  });

  it('ASignupWithNoBringList_ReadsNothing', () => {
    expect(mayReadSlotOffers({ ...open, slotCount: 0 })).toBe(false);
  });
});
