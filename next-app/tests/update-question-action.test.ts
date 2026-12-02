import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { createTestEvent, deleteTestEvent, createTestScout, deleteTestScout, type TestEvent, type TestScout } from './helpers/signup-fixtures';
import type { Capability } from '../src/lib/capabilities';

/**
 * updateQuestion (Posts decision 20: questions become editable) against the real local database. Only the framework
 * edges are mocked: the signed-in actor, the cache calls and the server client.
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

const { updateQuestion } = await import('../src/app/admin/(workspace)/events/actions');

let event: TestEvent;
let other: TestEvent;
let scout: TestScout;
let questionId: number;

const base = { prompt: 'Shoe size', input_type: 'choice' as const, choices: ['S', 'M'], applies_to: 'both' as const, required: true, leader_only: false };

beforeAll(async () => {
  event = await createTestEvent(admin);
  other = await createTestEvent(admin);
  scout = await createTestScout(admin, 'EditQ');
  const { data: q } = await admin
    .from('signup_questions')
    .insert({ event_signup_id: event.eventSignupId, prompt: 'Shoe size', input_type: 'choice', choices: [' S', 'M'], required: true })
    .select('id')
    .single();
  questionId = q!.id as number;
  const { data: entry } = await admin
    .from('signup_entries')
    .insert({ event_signup_id: event.eventSignupId, person_id: scout.personId, person_kind: 'scout', status: 'yes' })
    .select('id')
    .single();
  await admin.from('signup_answers').insert({ signup_entry_id: entry!.id, question_id: questionId, value: 'M' });
});

afterAll(async () => {
  await deleteTestEvent(admin, event);
  await deleteTestEvent(admin, other);
  await deleteTestScout(admin, scout);
});

describe('updateQuestion', () => {
  it('Leader_CannotEditAQuestion_FromAnotherSignup', async () => {
    const res = await updateQuestion(questionId, other.eventSignupId, other.calendarEntryId, { ...base, prompt: 'Hijack' });
    expect(res.ok).toBe(false);
  });

  it('Leader_CannotChangeTheKindOfAnswer_OnceAnswered', async () => {
    const res = await updateQuestion(questionId, event.eventSignupId, event.calendarEntryId, { ...base, input_type: 'text', choices: [] });
    expect(res.error).toMatch(/kind of answer/);
  });

  it('Leader_CannotDropAChosenOption', async () => {
    const res = await updateQuestion(questionId, event.eventSignupId, event.calendarEntryId, { ...base, choices: ['S'] });
    expect(res.error).toMatch(/“M” was chosen/);
  });

  it('Leader_CanRewordAndAddOptions_AndTheEditIsStored', async () => {
    const res = await updateQuestion(questionId, event.eventSignupId, event.calendarEntryId, {
      ...base,
      prompt: 'Boot size',
      choices: ['S', 'M', 'M', 'L']
    });
    expect(res).toEqual({ ok: true });
    const { data } = await admin.from('signup_questions').select('prompt, choices').eq('id', questionId).single();
    expect(data).toEqual({ prompt: 'Boot size', choices: ['S', 'M', 'L'] });
  });

  it('Leader_OnlyColumn_IsNeverRequired_WhenEditedUnanswered', async () => {
    const { data: q } = await admin
      .from('signup_questions')
      .insert({ event_signup_id: event.eventSignupId, prompt: 'Registered', input_type: 'text', required: true })
      .select('id')
      .single();
    const res = await updateQuestion(q!.id as number, event.eventSignupId, event.calendarEntryId, {
      ...base,
      prompt: 'Registered',
      input_type: 'text',
      choices: [],
      leader_only: true,
      required: true
    });
    expect(res).toEqual({ ok: true });
    const { data } = await admin.from('signup_questions').select('leader_only, required').eq('id', q!.id).single();
    expect(data).toEqual({ leader_only: true, required: false });
  });
});
