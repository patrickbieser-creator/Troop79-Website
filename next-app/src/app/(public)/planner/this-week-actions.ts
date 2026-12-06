'use server';

/**
 * This week's writes (Plans/Meeting-Planner-III.md, P2). Each is gated before the database is touched
 * (lib/meeting-planner-seeder: an upcoming, published, open meeting, one of the next PLANNER_WEEKS):
 *   - the focus and the night's merit badges: the planning team (seed);
 *   - hand placement and teacher slots: editors (edit), the SPL included.
 * Every write returns the board's stamp after it, so the page's poller doesn't refresh over its own change; the page
 * refreshes once the write lands (PlannerProvider's sync.run).
 */
import { resolveAdminActor } from '@/lib/admin-actor';
import { createAdminClient } from '@/lib/supabase/server';
import { centralToday } from '@/lib/dates';
import { loadBoardStamp, loadUpcomingMeetings } from '@/lib/meeting-board';
import { plannerAccess } from '@/lib/meeting-planner-access';
import { loadPlannerLists } from '@/lib/people-lists';
import { seedFocusSet, seedMany, unseedTopic } from '@/lib/meeting-focus-db';
import { teachTopic, unteachTopic } from '@/lib/meeting-board-supply';
import { plannerSeeder } from '@/lib/meeting-planner-seeder';
import { PLANNER_WEEKS } from '@/lib/this-week';
import { isGroupKey, MAX_SECTIONS, parseGroupKey } from '@/lib/focus-plan';
import { mergeGroup, splitGroup, unmergeGroup } from '@/lib/group-splits-db';
import { proposeSplit, splitView, type SplitView } from '@/lib/group-split-proposal';
import { loadThisWeekData } from '@/lib/this-week-db';
import { orderStations, setRounds, setStations } from '@/lib/station-rotation-db';
import { focusInputOf } from '@/lib/this-week';

export type TwResult = { ok: true; stamp: string } | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

const gate = (entryId: unknown, right: 'seed' | 'edit') => plannerSeeder(entryId, { within: PLANNER_WEEKS, right });
type Gate = Extract<Awaited<ReturnType<typeof gate>>, { ok: true }>;
const done = async (s: Gate): Promise<TwResult> => ({ ok: true, stamp: await loadBoardStamp(s.sb, s.meeting.entryId) });

const FG_KEY = /^fg:\d{1,18}$/;
/** What the focus row's × removes: a focus set's topic, or the meeting's own Suggestions focus ('fg:s<entry id>',
 *  2026-12-06). Nothing else accepts the Suggestions focus: it is never a station and has no teacher of its own. */
const FOCUS_REMOVE_KEY = /^fg:s?\d{1,18}$/;
const GROUP_KEY = /^fr:(mb:)?[a-z0-9][a-z0-9-]{0,80}(~[23])?$/;
const MB_ID = /^[a-z0-9][a-z0-9-]{0,80}$/;
/** A topic a scout can be placed in from requests and offers: a requirement, a badge or a freeform topic. */
const REQUEST_KEY = /^((mb|ff):.{1,100}|[a-z0-9][a-z0-9.-]{0,118}[a-z0-9])$/i;

/** Add a focus set to the night's focus. Adding it again changes nothing. */
export async function twAddFocusSetAction(input: { entryId: number; setId: number }): Promise<TwResult> {
  if (!Number.isInteger(input?.setId)) return fail('Malformed request');
  const s = await gate(input.entryId, 'seed');
  if (!s.ok) return s;
  const res = await seedFocusSet(s.sb, s.meeting.entryId, input.setId, s.actorPersonId);
  return res.ok ? done(s) : res;
}

/** Take a focus set off the night's focus. Its groups go with it unless another set still covers them. */
export async function twRemoveFocusAction(input: { entryId: number; key: string }): Promise<TwResult> {
  if (typeof input?.key !== 'string' || !FOCUS_REMOVE_KEY.test(input.key)) return fail('Malformed request');
  const s = await gate(input.entryId, 'seed');
  if (!s.ok) return s;
  const res = await unseedTopic(s.sb, s.meeting.entryId, input.key);
  return res.ok ? done(s) : res;
}

/** Station rotations (Plans/Planner-Station-Rotations.md): turn the night's Stations mode on or off. On with no
 *  stations yet makes every focus set on the night a station; off keeps them, so on again brings them back. */
export async function twSetStationsAction(input: { entryId: number; on: boolean }): Promise<TwResult> {
  if (typeof input?.on !== 'boolean') return fail('Malformed request');
  const s = await gate(input.entryId, 'seed');
  if (!s.ok) return s;
  const res = await setStations(s.sb, s.meeting.entryId, input.on);
  return res.ok ? done(s) : res;
}

/** Put the night's stations in this order (focus set topics only; one left out stops being a station). */
export async function twOrderStationsAction(input: { entryId: number; keys: string[] }): Promise<TwResult> {
  const keys = input?.keys;
  if (!Array.isArray(keys) || keys.length > 50 || !keys.every((k) => typeof k === 'string' && FG_KEY.test(k))) return fail('Malformed request');
  const s = await gate(input.entryId, 'seed');
  if (!s.ok) return s;
  const res = await orderStations(s.sb, s.meeting.entryId, keys);
  return res.ok ? done(s) : res;
}

/** Station catch-up rounds: how many rounds the Stations night runs; null = the full rotation. */
export async function twSetRoundsAction(input: { entryId: number; rounds: number | null }): Promise<TwResult> {
  const n = input?.rounds;
  if (n !== null && !(Number.isInteger(n) && n >= 1 && n <= 50)) return fail('Malformed request');
  const s = await gate(input.entryId, 'seed');
  if (!s.ok) return s;
  const res = await setRounds(s.sb, s.meeting.entryId, n);
  return res.ok ? done(s) : res;
}

/** An active scout's person id, or the reason not. */
async function activeScout(s: Gate, personId: number): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await s.sb.from('scouts').select('id').eq('person_id', personId).eq('active', true).maybeSingle();
  if (error) return fail('Couldn’t save that. Try again.');
  return data ? { ok: true } : fail('That isn’t an active scout.');
}

/** Station rotations step 4: move a scout into rotation Group `group` (1-based), or back to the draft (null). Either
 *  way their hand placement elsewhere is cleared: the rotation is now their one primary place. */
export async function twRotationMoveAction(input: { entryId: number; personId: number; group: number | null }): Promise<TwResult> {
  const g = input?.group;
  if (!Number.isInteger(input?.personId) || (g !== null && !(Number.isInteger(g) && g >= 1 && g <= 50))) return fail('Malformed request');
  const s = await gate(input.entryId, 'edit');
  if (!s.ok) return s;
  const ok = await activeScout(s, input.personId);
  if (!ok.ok) return ok;
  const where = { calendar_entry_id: s.meeting.entryId, person_id: input.personId };
  for (const t of ['meeting_scout_roles', 'meeting_scout_helpers'] as const) {
    const { error } = await s.sb.from(t).delete().match(where);
    if (error) return fail('Couldn’t save that. Try again.');
  }
  const { error } =
    g === null
      ? await s.sb.from('meeting_rotation_moves').delete().match(where)
      : await s.sb.from('meeting_rotation_moves').upsert({ ...where, group_number: g, set_by_person_id: s.actorPersonId, set_at: new Date().toISOString() }, { onConflict: 'calendar_entry_id,person_id' });
  if (error) return fail('Couldn’t save that. Try again.');
  return done(s);
}

/** Station catch-up rounds: put a scout at a station for one round (1-based), or hand every round back to balancing
 *  (round null). Like a rotation move, their hand placement elsewhere is cleared. The engine drops a move to a station
 *  the scout no longer needs. */
export async function twCatchUpMoveAction(input: { entryId: number; personId: number; round: number | null; key: string | null }): Promise<TwResult> {
  const { round, key } = input ?? {};
  if (!Number.isInteger(input?.personId)) return fail('Malformed request');
  if (round !== null && !(Number.isInteger(round) && round >= 1 && round <= 50 && typeof key === 'string' && FG_KEY.test(key))) return fail('Malformed request');
  const s = await gate(input.entryId, 'edit');
  if (!s.ok) return s;
  const ok = await activeScout(s, input.personId);
  if (!ok.ok) return ok;
  const where = { calendar_entry_id: s.meeting.entryId, person_id: input.personId };
  if (round === null) {
    const { error } = await s.sb.from('meeting_catchup_moves').delete().match(where);
    return error ? fail('Couldn’t save that. Try again.') : done(s);
  }
  // The station must be on this meeting's station list.
  const { data: topic, error: te } = await s.sb.from('meeting_topics').select('id, meeting_rotation_stations!inner(position)').eq('calendar_entry_id', s.meeting.entryId).eq('topic_key', key!).maybeSingle();
  if (te) return fail('Couldn’t save that. Try again.');
  if (!topic) return fail('That isn’t a station on this meeting.');
  for (const t of ['meeting_scout_roles', 'meeting_scout_helpers'] as const) {
    const { error } = await s.sb.from(t).delete().match(where);
    if (error) return fail('Couldn’t save that. Try again.');
  }
  // One station per scout per night: the same station chosen for another round moves there.
  const { error: de } = await s.sb.from('meeting_catchup_moves').delete().match({ ...where, topic_id: (topic as { id: number }).id });
  if (de) return fail('Couldn’t save that. Try again.');
  const { error } = await s.sb
    .from('meeting_catchup_moves')
    .upsert({ ...where, round_number: round, topic_id: (topic as { id: number }).id, set_by_person_id: s.actorPersonId, set_at: new Date().toISOString() }, { onConflict: 'calendar_entry_id,person_id,round_number' });
  if (error) return fail('Couldn’t save that. Try again.');
  return done(s);
}

/** Station rotations step 4: an "also" assignment (a group or a class) on top of the scout's one primary place.
 *  Allowed and flagged, never enforced (Patrick, 2026-11-08). */
export async function twSetAlsoAction(input: { entryId: number; personId: number; key: string; on: boolean }): Promise<TwResult> {
  const key = input?.key;
  if (!Number.isInteger(input?.personId) || typeof input.on !== 'boolean' || typeof key !== 'string' || !(GROUP_KEY.test(key) || (REQUEST_KEY.test(key) && !key.startsWith('fg:')))) return fail('Malformed request');
  const s = await gate(input.entryId, 'edit');
  if (!s.ok) return s;
  const ok = await activeScout(s, input.personId);
  if (!ok.ok) return ok;
  if (input.on && !isGroupKey(key)) {
    // A class must already be on this meeting (as twSetTeacherAction): an "also" never puts a new topic on the plan.
    const { data: onPlan } = await s.sb.from('meeting_topics').select('id').eq('calendar_entry_id', s.meeting.entryId).eq('topic_key', key).maybeSingle();
    if (!onPlan) return fail('That isn’t on this meeting’s plan.');
  }
  const row = { calendar_entry_id: s.meeting.entryId, person_id: input.personId, topic_key: key };
  const { error } = input.on
    ? await s.sb.from('meeting_scout_also').upsert({ ...row, set_by_person_id: s.actorPersonId, set_at: new Date().toISOString() }, { onConflict: 'calendar_entry_id,person_id,topic_key' })
    : await s.sb.from('meeting_scout_also').delete().match(row);
  if (error) return fail('Couldn’t save that. Try again.');
  return done(s);
}

/** Add a merit badge to the night, or take one off (`on`). A badge in the focus stays while its set does. */
export async function twSetNightBadgeAction(input: { entryId: number; mbId: string; on: boolean }): Promise<TwResult> {
  if (typeof input?.mbId !== 'string' || !MB_ID.test(input.mbId) || typeof input.on !== 'boolean') return fail('Malformed request');
  const s = await gate(input.entryId, 'seed');
  if (!s.ok) return s;
  const q = input.on
    ? s.sb.from('meeting_night_badges').upsert({ calendar_entry_id: s.meeting.entryId, mb_id: input.mbId, added_by_person_id: s.actorPersonId }, { onConflict: 'calendar_entry_id,mb_id', ignoreDuplicates: true })
    : s.sb.from('meeting_night_badges').delete().eq('calendar_entry_id', s.meeting.entryId).eq('mb_id', input.mbId);
  const { error } = await q;
  if (error) return fail(error.code === '23503' ? 'That merit badge isn’t in the catalog.' : 'Couldn’t save that. Try again.');
  return done(s);
}

export type RoleInput = { role: 'teach' } | { role: 'none' } | { role: 'group'; key: string } | { role: 'request'; key: string } | { role: null };

/**
 * A planner's hand choice for one scout: Teach (help teach), a group (a gap fill, or an older scout's badge), a class
 * from requests and offers, none (Unassigned: no group tonight, and it sticks), or null to let placement decide again
 * (the family's "help teach" goes too).
 */
export async function twSetRoleAction(input: { entryId: number; personId: number } & RoleInput): Promise<TwResult> {
  if (!Number.isInteger(input?.personId)) return fail('Malformed request');
  const role = input.role;
  if (role === 'group' && !(typeof input.key === 'string' && GROUP_KEY.test(input.key))) return fail('Malformed request');
  if (role === 'request' && !(typeof input.key === 'string' && REQUEST_KEY.test(input.key) && !isGroupKey(input.key))) return fail('Malformed request');
  if (role !== null && role !== 'teach' && role !== 'none' && role !== 'group' && role !== 'request') return fail('Malformed request');
  const s = await gate(input.entryId, 'edit');
  if (!s.ok) return s;
  const { data: scout, error: se } = await s.sb.from('scouts').select('id').eq('person_id', input.personId).eq('active', true).maybeSingle();
  if (se) return fail('Couldn’t save that. Try again.');
  if (!scout) return fail('That isn’t an active scout.');
  const where = { calendar_entry_id: s.meeting.entryId, person_id: input.personId };
  const helpers = role === null ? await s.sb.from('meeting_scout_helpers').delete().match(where) : { error: null };
  if (helpers.error) return fail('Couldn’t save that. Try again.');
  // Station rotations: a new primary place replaces a move into a rotation group.
  const moved = role === null ? { error: null } : await s.sb.from('meeting_rotation_moves').delete().match(where);
  if (moved.error) return fail('Couldn’t save that. Try again.');
  const caught = role === null ? { error: null } : await s.sb.from('meeting_catchup_moves').delete().match(where);
  if (caught.error) return fail('Couldn’t save that. Try again.');
  const { error } =
    role === null
      ? await s.sb.from('meeting_scout_roles').delete().match(where)
      : await s.sb
          .from('meeting_scout_roles')
          .upsert({ ...where, role, ref_key: role === 'teach' || role === 'none' ? null : input.key, set_by_person_id: s.actorPersonId, set_at: new Date().toISOString() }, { onConflict: 'calendar_entry_id,person_id' });
  if (error) return fail('Couldn’t save that. Try again.');
  return done(s);
}

/**
 * A group's or extra class's teachers (any number): `on` adds `personId`, off takes them off; a null `personId` clears
 * every teacher. A group's topic row is made on first use. The teach RPC re-checks who may teach.
 */
export async function twSetTeacherAction(input: { entryId: number; key: string; personId: number | null; on: boolean }): Promise<TwResult> {
  if (
    typeof input?.key !== 'string' ||
    !(GROUP_KEY.test(input.key) || REQUEST_KEY.test(input.key) || FG_KEY.test(input.key)) ||
    (input.personId !== null && !Number.isInteger(input.personId)) ||
    typeof input.on !== 'boolean'
  ) {
    return fail('Malformed request');
  }
  const s = await gate(input.entryId, 'edit');
  if (!s.ok) return s;
  if (!isGroupKey(input.key)) {
    // Only a class already on this meeting: an edit-only holder must not put a new topic on it (qa-lead B2 #4).
    const { data: onPlan } = await s.sb.from('meeting_topics').select('id').eq('calendar_entry_id', s.meeting.entryId).eq('topic_key', input.key).maybeSingle();
    if (!onPlan) return fail('That isn’t on this meeting’s plan.');
  }
  const { data: rows, error } = await s.sb
    .from('meeting_topic_teachers')
    .select('person_id, meeting_topics!inner(topic_key)')
    .eq('calendar_entry_id', s.meeting.entryId)
    .eq('meeting_topics.topic_key', input.key);
  if (error) return fail('Couldn’t save that. Try again.');
  const current = ((rows ?? []) as { person_id: number }[]).map((r) => r.person_id);
  if (input.personId != null && input.on && !current.includes(input.personId)) {
    const res = await teachTopic(s.sb, { personId: input.personId, actorPersonId: s.actorPersonId, leader: true }, [s.meeting.entryId], { key: input.key }, null);
    if (!res.ok) return res;
  }
  for (const id of current) {
    if (input.personId != null && (id !== input.personId || input.on)) continue;
    const res = await unteachTopic(s.sb, { personId: id, actorPersonId: s.actorPersonId, leader: true }, s.meeting.entryId, input.key);
    if (!res.ok) return res;
  }
  return done(s);
}

/**
 * Live at the meeting (Decision 10): tap a name to mark them here, or not. A draft (meeting_live_presence); attendance
 * is approved after the meeting (B8). The meeting day only; an active scout or an adult on the roster.
 */
export async function twSetPresentAction(input: { entryId: number; personId: number; present: boolean }): Promise<TwResult> {
  if (!Number.isInteger(input?.personId) || typeof input.present !== 'boolean') return fail('Malformed request');
  const s = await gate(input.entryId, 'edit');
  if (!s.ok) return s;
  if (s.meeting.date !== centralToday()) return fail('Check-in opens on the day of the meeting.');
  const [scout, adult] = await Promise.all([
    s.sb.from('scouts').select('id').eq('person_id', input.personId).eq('active', true).limit(1),
    s.sb.from('person_directory').select('person_id').eq('person_id', input.personId).in('tab', ['leader', 'adult']).eq('in_picker', true).limit(1)
  ]);
  if (scout.error || adult.error) return fail('Couldn’t save that. Try again.');
  if (!(scout.data ?? []).length && !(adult.data ?? []).length) return fail('That person isn’t on this meeting’s roster.');
  const { error } = await s.sb.rpc('meeting_live_set_presence', { p_entry: s.meeting.entryId, p_actor: s.actorPersonId, p_person: input.personId, p_present: input.present });
  if (error) return fail('Couldn’t save that. Try again.');
  return done(s);
}

/** The board stamp for the poller: any viewer, any of the meetings the planner offers. */
export async function twStampAction(entryId: number): Promise<{ ok: true; stamp: string } | { ok: false }> {
  if (!plannerAccess(await resolveAdminActor()).canView || !Number.isInteger(entryId)) return { ok: false };
  try {
    const sb = createAdminClient();
    const lists = await loadPlannerLists();
    const meetings = (await loadUpcomingMeetings(sb, PLANNER_WEEKS * 2, undefined, lists.meetingLabels)).filter((m) => !m.closed).slice(0, PLANNER_WEEKS);
    if (!meetings.some((m) => m.entryId === entryId)) return { ok: false };
    return { ok: true, stamp: await loadBoardStamp(sb, entryId) };
  } catch {
    return { ok: false };
  }
}

/** Put one requirement on the night as a class of its own (a planner's extra; Has/Needs' add hook). */
export async function twAddRequirementAction(input: { entryId: number; key: string }): Promise<TwResult> {
  if (typeof input?.key !== 'string' || !REQUEST_KEY.test(input.key) || isGroupKey(input.key) || input.key.startsWith('ff:')) return fail('Malformed request');
  const s = await gate(input.entryId, 'seed');
  if (!s.ok) return s;
  const res = await seedMany(s.sb, s.meeting.entryId, [input.key], s.actorPersonId);
  return res.ok ? done(s) : res;
}

/** Take a planner-added class off the night (the unseed). It stays, as theirs, while scouts picked it or someone is
 *  signed up to teach it. */
export async function twRemoveRequirementAction(input: { entryId: number; key: string }): Promise<TwResult> {
  if (typeof input?.key !== 'string' || !REQUEST_KEY.test(input.key) || isGroupKey(input.key) || input.key.startsWith('fg:')) return fail('Malformed request');
  const s = await gate(input.entryId, 'seed');
  if (!s.ok) return s;
  const res = await unseedTopic(s.sb, s.meeting.entryId, input.key);
  return res.ok ? done(s) : res;
}

/** A rank group a planner may split (D7: the screen offers rank groups only), as its base key. */
const splittable = (group: unknown): string | null => {
  const p = typeof group === 'string' && GROUP_KEY.test(group) ? parseGroupKey(group) : null;
  return p && p.kind === 'rank' ? p.base : null;
};

/** Split a rank group into 2-3 groups (Plans/Meeting-Planner-III-Split-Groups.md): each section's requirement keys,
 *  Group 1 first, and each one's level (requirements done to start there; omitted = by fit). Replaces the split it
 *  had; also how a column moves or is shared between groups. */
export async function twSplitGroupAction(input: { entryId: number; group: string; sections: string[][]; levels?: number[] }): Promise<TwResult> {
  const base = splittable(input?.group);
  const sections = input?.sections;
  const levels = input?.levels ?? null;
  if (
    !base ||
    !Array.isArray(sections) ||
    sections.length < 2 ||
    sections.length > MAX_SECTIONS ||
    !sections.every((l) => Array.isArray(l) && l.length <= 200 && l.every((k) => typeof k === 'string' && REQUEST_KEY.test(k) && !isGroupKey(k))) ||
    (levels !== null && !(Array.isArray(levels) && levels.length === sections.length && levels.every((n) => Number.isInteger(n) && n >= 0 && n <= 500)))
  ) {
    return fail('Malformed request');
  }
  const s = await gate(input.entryId, 'seed');
  if (!s.ok) return s;
  const res = await splitGroup(s.sb, s.meeting.entryId, base, sections, levels, s.actorPersonId);
  return res.ok ? done(s) : res;
}

/** Merge a split group back into one (soft: Split again brings the groups back as they were). */
export async function twMergeGroupAction(input: { entryId: number; group: string }): Promise<TwResult> {
  const base = splittable(input?.group);
  if (!base) return fail('Malformed request');
  const s = await gate(input.entryId, 'seed');
  if (!s.ok) return s;
  const res = await mergeGroup(s.sb, s.meeting.entryId, base, s.actorPersonId);
  return res.ok ? done(s) : res;
}

/** Split a merged group again, as it was. */
export async function twUnmergeGroupAction(input: { entryId: number; group: string }): Promise<TwResult> {
  const base = splittable(input?.group);
  if (!base) return fail('Malformed request');
  const s = await gate(input.entryId, 'seed');
  if (!s.ok) return s;
  const res = await unmergeGroup(s.sb, s.meeting.entryId, base, s.actorPersonId);
  return res.ok ? done(s) : res;
}

const validLevels = (levels: unknown, n: number) => Array.isArray(levels) && levels.length === n && levels.every((x) => Number.isInteger(x) && x >= 0 && x <= 500);
const validSections = (sections: unknown): sections is string[][] =>
  Array.isArray(sections) &&
  sections.length >= 2 &&
  sections.length <= MAX_SECTIONS &&
  sections.every((l) => Array.isArray(l) && l.length <= 200 && l.every((k) => typeof k === 'string' && REQUEST_KEY.test(k) && !isGroupKey(k)));

/**
 * The Split or merge… panel's preview (read-only; the seed right, as applying needs it): with `count`, the auto
 * planner's proposal (S3); with `sections` and `levels`, the planner's own edit. Either way the groups shown are the
 * real placement.
 */
export async function twPreviewSplitAction(
  input: { entryId: number; group: string } & ({ count: number } | { sections: string[][]; levels: number[] })
): Promise<{ ok: true; view: SplitView } | { ok: false; error: string }> {
  const base = splittable(input?.group);
  if (!base) return fail('Malformed request');
  const byCount = 'count' in input;
  if (byCount ? !(input.count === 2 || input.count === 3) : !(validSections(input.sections) && validLevels(input.levels, input.sections.length))) return fail('Malformed request');
  const s = await gate(input.entryId, 'seed');
  if (!s.ok) return s;
  const data = await loadThisWeekData(s.sb, s.meeting, await loadPlannerLists());
  const fi = focusInputOf(data.input);
  let view: SplitView | null;
  if (byCount) {
    const p = proposeSplit(fi, base, input.count);
    view = p ? splitView(fi, base, p.sections, p.levels) : null;
  } else {
    view = splitView(fi, base, input.sections, input.levels);
  }
  return view ? { ok: true, view } : fail(byCount ? 'Not enough scouts in that group to split it that way.' : 'That group isn’t on tonight’s plan.');
}

/** Apply a split from the panel: put its extra requirements on the night, then set the groups and levels. */
export async function twApplySplitAction(input: { entryId: number; group: string; sections: string[][]; levels: number[]; adds: string[] }): Promise<TwResult> {
  const base = splittable(input?.group);
  const adds = input?.adds;
  if (
    !base ||
    !validSections(input.sections) ||
    !validLevels(input.levels, input.sections.length) ||
    !Array.isArray(adds) ||
    adds.length > 20 ||
    !adds.every((k) => typeof k === 'string' && REQUEST_KEY.test(k) && !isGroupKey(k) && !k.startsWith('ff:'))
  ) {
    return fail('Malformed request');
  }
  const s = await gate(input.entryId, 'seed');
  if (!s.ok) return s;
  if (adds.length) {
    const seeded = await seedMany(s.sb, s.meeting.entryId, adds, s.actorPersonId);
    if (!seeded.ok) return seeded;
  }
  const res = await splitGroup(s.sb, s.meeting.entryId, base, input.sections, input.levels, s.actorPersonId);
  return res.ok ? done(s) : res;
}
