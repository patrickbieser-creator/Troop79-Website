import { describe, it, expect, vi, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { createTestEvent, createTestScout, deleteTestScout, type TestEvent, type TestScout } from './helpers/signup-fixtures';
import type { Capability } from '../src/lib/capabilities';

/**
 * Posts 4c against the real local database: the designed delete (a post with history is archived, never deleted),
 * archive for any post, and the recap fork. Test-owned rows only; every id this file creates is removed by id.
 */
const admin = adminClient();

vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  return { createAdminClient: () => make() };
});
vi.mock('@/lib/admin-actor', () => ({
  resolveAdminActor: async () => ({
    kind: 'identity',
    label: 'Vitest Leader',
    personId: null,
    capabilities: new Set<Capability>(['posts.write']),
    legacyRole: null,
    subjectKind: 'adult'
  }),
  actorHas: () => true
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), updateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));

const { deletePost, archivePost, unarchivePost, writeRecap } = await import('../src/app/admin/(workspace)/posts/actions');

const entryIds: number[] = [];
const scouts: TestScout[] = [];

async function freshEvent(entryDate = '2027-01-01'): Promise<TestEvent> {
  const ev = await createTestEvent(admin);
  entryIds.push(ev.calendarEntryId);
  await admin.from('calendar_entries').update({ entry_date: entryDate, status: 'published' }).eq('id', ev.calendarEntryId);
  return ev;
}

afterAll(async () => {
  // Recaps first (they point at their originals), then the originals; then the scouts they reference.
  await admin.from('calendar_entries').delete().in('recap_of', entryIds);
  await admin.from('calendar_entries').delete().in('id', entryIds);
  for (const s of scouts) await deleteTestScout(admin, s);
});

describe('deletePost', () => {
  it('Leader_CannotDeletePost_WhenItHasSignups', async () => {
    const ev = await freshEvent();
    const scout = await createTestScout(admin, 'Del4c');
    scouts.push(scout);
    await admin.from('signup_entries').insert({ event_signup_id: ev.eventSignupId, person_id: scout.personId, person_kind: 'scout', status: 'yes' });
    const res = await deletePost(ev.calendarEntryId, true);
    expect(res).toMatchObject({ ok: false, archiveInstead: true });
    expect(res.error).toMatch(/sign-ups: archive it instead/);
    const { data } = await admin.from('calendar_entries').select('id').eq('id', ev.calendarEntryId).maybeSingle();
    expect(data).not.toBeNull();
    // Clean up the entry before the scout (signup_entries.person_id is RESTRICT).
    await admin.from('signup_entries').delete().eq('event_signup_id', ev.eventSignupId);
  });

  it('Leader_SeesTheConsequence_ThenDeletes_WhenThePostHoldsNoHistory', async () => {
    const ev = await freshEvent();
    const first = await deletePost(ev.calendarEntryId, false);
    expect(first.needsConfirm).toBe(true);
    expect(first.consequence).toMatch(/signup go with it/);
    const second = await deletePost(ev.calendarEntryId, true);
    expect(second).toEqual({ ok: true });
    const { data } = await admin.from('calendar_entries').select('id').eq('id', ev.calendarEntryId).maybeSingle();
    expect(data).toBeNull();
  });
});

describe('archivePost', () => {
  it('Leader_CanArchiveAndUnarchiveADatedPost', async () => {
    const ev = await freshEvent();
    expect(await archivePost(ev.calendarEntryId)).toEqual({ ok: true });
    const { data: a } = await admin.from('calendar_entries').select('archived_at, archived_by').eq('id', ev.calendarEntryId).single();
    expect(a?.archived_at).not.toBeNull();
    expect(a?.archived_by).toBe('Vitest Leader');
    expect(await unarchivePost(ev.calendarEntryId)).toEqual({ ok: true });
    const { data: b } = await admin.from('calendar_entries').select('archived_at').eq('id', ev.calendarEntryId).single();
    expect(b?.archived_at).toBeNull();
  });
});

describe('writeRecap', () => {
  it('Leader_CannotWriteARecap_BeforeTheLastDay', async () => {
    const ev = await freshEvent('2099-06-01');
    const res = await writeRecap(ev.calendarEntryId, 'copy');
    expect(res.error).toMatch(/after its last day/);
  });

  it('Leader_ArchivesThePromo_AndStartsALinkedRecapDraft', async () => {
    const ev = await freshEvent('2026-01-10');
    await admin.from('calendar_entries').update({ details_md: 'We hiked.', title: 'zz-vitest HAT 2026' }).eq('id', ev.calendarEntryId);
    const res = await writeRecap(ev.calendarEntryId, 'copy');
    expect(res.ok).toBe(true);
    const { data: recap } = await admin
      .from('calendar_entries')
      .select('title, is_dated, status, recap_of, details_md')
      .eq('id', res.id!)
      .single();
    expect(recap).toEqual({ title: 'zz-vitest HAT 2026 Recap', is_dated: false, status: 'draft', recap_of: ev.calendarEntryId, details_md: 'We hiked.' });
    const { data: promo } = await admin.from('calendar_entries').select('archived_at, is_dated, entry_date').eq('id', ev.calendarEntryId).single();
    expect(promo).toMatchObject({ is_dated: true, entry_date: '2026-01-10' });
    expect(promo?.archived_at).not.toBeNull();
  });

  it('Leader_CanArchiveOnly_WithNoRecapStarted', async () => {
    const ev = await freshEvent('2026-01-10');
    const res = await writeRecap(ev.calendarEntryId, 'archive');
    expect(res).toEqual({ ok: true, id: undefined });
    const { count } = await admin.from('calendar_entries').select('id', { count: 'exact', head: true }).eq('recap_of', ev.calendarEntryId);
    expect(count).toBe(0);
  });
});

describe('recap_of and the recap rules in the database', () => {
  it('Database_RefusesASecondRecap_ForOnePost', async () => {
    const ev = await freshEvent('2026-01-10');
    const first = await writeRecap(ev.calendarEntryId, 'copy');
    expect(first.ok).toBe(true);
    const { error } = await admin
      .from('calendar_entries')
      .insert({ title: 'zz-vitest second recap', is_dated: false, on_calendar: false, entry_date: '2026-12-01', category: 'Campout / Overnight', recap_of: ev.calendarEntryId });
    expect(error?.code).toBe('23505');
  });

  it('Database_RefusesAPostThatRecapsItself', async () => {
    const ev = await freshEvent();
    const { error } = await admin.from('calendar_entries').update({ recap_of: ev.calendarEntryId }).eq('id', ev.calendarEntryId);
    expect(error?.code).toBe('23514');
  });

  it('StartRecap_SaysSo_WhenTheRaceIsLost', async () => {
    const ev = await freshEvent('2026-01-10');
    await admin
      .from('calendar_entries')
      .insert({ title: 'zz-vitest racing recap', is_dated: false, on_calendar: false, entry_date: '2026-12-01', category: 'Campout / Overnight', recap_of: ev.calendarEntryId });
    const { error } = await admin.rpc('posts_start_recap', { p_entry: ev.calendarEntryId, p_title: 'x', p_actor: 'Vitest', p_today: '2026-12-02' });
    expect(error?.message).toBe('This post already has a recap.');
  });

  it('Leader_CannotWriteARecap_ForATroopMeeting', async () => {
    const ev = await freshEvent('2026-01-11');
    const { data: cat } = await admin.from('calendar_categories').select('label').eq('behavior', 'meeting').limit(1).single();
    await admin.from('calendar_entries').update({ category: cat!.label }).eq('id', ev.calendarEntryId);
    const res = await writeRecap(ev.calendarEntryId, 'copy');
    expect(res.error).toMatch(/troop meeting has no recap/);
  });

  it('Archive_SaysSo_WhenThePostIsGone', async () => {
    expect(await archivePost(-1)).toEqual({ ok: false, error: 'That post no longer exists.' });
  });
});

describe('loadAttendees', () => {
  it('Recap_NamesRosterScoutsTheYouthWay_AndAdultsByFullName', async () => {
    const { loadAttendees } = await import('../src/lib/post-recap-links');
    const ev = await freshEvent('2026-01-10');
    const scout = await createTestScout(admin, 'Who4c');
    scouts.push(scout);
    const { data: adult } = await admin.from('people').select('id').eq('id', 82).single();
    await admin.from('event_attendance').insert([
      { calendar_entry_id: ev.calendarEntryId, person_id: scout.personId },
      { calendar_entry_id: ev.calendarEntryId, person_id: adult!.id }
    ]);
    const rows = await loadAttendees(admin, ev.calendarEntryId);
    expect(rows.find((r) => r.youth)?.display_name).toBeTruthy();
    expect(rows.filter((r) => !r.youth)).toHaveLength(1);
    await admin.from('event_attendance').delete().eq('calendar_entry_id', ev.calendarEntryId);
  });
});
