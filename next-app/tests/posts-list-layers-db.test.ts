import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { createTestEvent, deleteTestEvent, createTestScout, deleteTestScout, TEST_PREFIX, type TestEvent, type TestScout } from './helpers/signup-fixtures';

/**
 * posts_list_layers (Posts admin UX step 4): the page-scoped aggregate behind the Money, Roll call and Recap pills.
 * Money counts live rows in the Money tab's own scope: the post's rows plus its bucket's. Test-owned rows only.
 */
const admin = adminClient();
let event: TestEvent;
let other: TestEvent;
let scout: TestScout;
let bucketId: number;
let recapId: number;

type Layer = { calendar_entry_id: number; scouts: number; adults: number; going: number; money_rows: number; recap_id: number | null };
async function layers(id: number): Promise<Layer> {
  const { data, error } = await admin.rpc('posts_list_layers', { p_ids: [id] });
  if (error) throw new Error(error.message);
  return (data as Layer[])[0];
}

beforeAll(async () => {
  event = await createTestEvent(admin);
  other = await createTestEvent(admin);
  scout = await createTestScout(admin, 'Layers');
  const { data: b } = await admin.from('buckets').insert({ name: `${TEST_PREFIX} layers bucket` }).select('id').single();
  bucketId = Number(b!.id);
  await admin.from('calendar_entries').update({ bucket_id: bucketId }).eq('id', event.calendarEntryId);
  const row = { occurred_on: '2026-09-01', account: 'checking', amount: 10, kind: 'event_fee', method: 'venmo', person_id: scout.personId };
  await admin.from('financial_transactions').insert([
    { ...row, calendar_entry_id: event.calendarEntryId },
    { ...row, bucket_id: bucketId },
    { ...row, calendar_entry_id: event.calendarEntryId, voided_at: '2026-09-02T12:00:00Z', void_reason: 'test' }
  ]);
  await admin.from('event_attendance').insert({ calendar_entry_id: event.calendarEntryId, person_id: scout.personId });
  const { data: r } = await admin
    .from('calendar_entries')
    .insert({ title: `${TEST_PREFIX} layers recap`, is_dated: false, on_calendar: false, entry_date: '2026-12-01', category: 'Campout / Overnight', recap_of: event.calendarEntryId })
    .select('id')
    .single();
  recapId = Number(r!.id);
});

afterAll(async () => {
  await admin.from('calendar_entries').delete().eq('id', recapId);
  await admin.from('event_attendance').delete().eq('calendar_entry_id', event.calendarEntryId);
  await admin.from('financial_transactions').delete().eq('person_id', scout.personId);
  await admin.from('calendar_entries').update({ bucket_id: null }).eq('id', event.calendarEntryId);
  await admin.from('buckets').delete().eq('id', bucketId);
  await deleteTestEvent(admin, event);
  await deleteTestEvent(admin, other);
  await deleteTestScout(admin, scout);
});

describe('posts_list_layers', () => {
  it('Money_CountsThePostsRowsAndItsBucketsRows_ButNotVoided', async () => {
    expect((await layers(event.calendarEntryId)).money_rows).toBe(2);
  });

  it('Money_IsZero_ForAPostWithNoMoney', async () => {
    expect((await layers(other.calendarEntryId)).money_rows).toBe(0);
  });

  it('RollCall_SplitsScoutsFromAdults', async () => {
    expect(await layers(event.calendarEntryId)).toMatchObject({ scouts: 1, adults: 0 });
  });

  it('Recap_NamesThePostWrittenAsTheRecap', async () => {
    expect(Number((await layers(event.calendarEntryId)).recap_id)).toBe(recapId);
    expect((await layers(other.calendarEntryId)).recap_id).toBeNull();
  });
});
