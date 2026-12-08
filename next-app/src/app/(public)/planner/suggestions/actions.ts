'use server';

/**
 * Suggestions' one write of its own (prototypes/meeting-plan-III/README.md, "Screen: Suggestions"): put several
 * requirements on a meeting's plan at once. Since 2026-12-06 they go INTO the rank and badge groups (the meeting's own
 * "Suggestions" focus, lib/meeting-focus-db addSuggested) and the scouts the engine suggested them for are placed there
 * as hand choices (lib/planner-suggest-place-db), so This week, its checklist and Live show who's doing what at once. The planning team (seed) only, on one of
 * the planner's meetings. A teacher from the Teaching view goes through This week's twSetTeacherAction; Save as a
 * focus set through Focus sets' focusSaveSetAction.
 */
import { addMeetingPick, loadBoardScouts, loadBoardStamp, loadScoutBoard } from '@/lib/meeting-board';
import { loadAdvancementCatalog } from '@/lib/advancement-catalog';
import { teachTopic } from '@/lib/meeting-board-supply';
import { addSuggested, seedMany } from '@/lib/meeting-focus-db';
import { placeSuggested, type SuggestPlacement } from '@/lib/planner-suggest-place-db';
import { loadPlannerLists } from '@/lib/people-lists';
import { checkReviewers, reviewRule } from '@/lib/planner-reviews';
import { loadReviewData } from '@/lib/planner-reviews-db';
import { plannerSeeder } from '@/lib/meeting-planner-seeder';
import { PLANNER_WEEKS } from '@/lib/this-week';
import { GROUP_RANKS, isGroupKey } from '@/lib/focus-plan';
import { rankOfKey } from '@/lib/meeting-board-picklist';
import { ADD_MAX } from '@/lib/planner-suggest';
import { applyPlanOp, loadBoardDataCached, loadPlanModels } from '@/lib/plan-iv-db';

export type SuggestAddResult = { ok: true; stamp: string; seeded: string[]; placement: SuggestPlacement } | { ok: false; error: string };

/** A requirement the engine suggests: a rank or merit badge requirement's key, never a group, focus or freeform topic. */
const REQ_KEY = /^[a-z0-9][a-z0-9.-]{0,118}[a-z0-9]$/;

/** The most keys one Add places at once (a long Add arrives as several ADD_MAX chunks; the last one places them all). */
const PLACE_MAX = 200;

/**
 * `placeKeys`: a long Add comes in chunks; scouts are placed once, on the last chunk, over every key of the Add, so the
 * group with the most of a scout's requirements wins across chunks. `[]` = don't place yet (an earlier chunk); absent =
 * place over this chunk's keys (a one-chunk Add).
 */
export async function suggestAddAction(input: { entryId: number; keys: string[]; placeKeys?: string[] }): Promise<SuggestAddResult> {
  const keys = input?.keys;
  const okKey = (k: unknown) => typeof k === 'string' && REQ_KEY.test(k) && !isGroupKey(k);
  if (!Array.isArray(keys) || !keys.length || keys.length > ADD_MAX || !keys.every(okKey)) {
    return { ok: false, error: 'Malformed request' };
  }
  const placeKeys = input.placeKeys;
  if (placeKeys !== undefined && (!Array.isArray(placeKeys) || placeKeys.length > PLACE_MAX || !placeKeys.every(okKey))) {
    return { ok: false, error: 'Malformed request' };
  }
  const s = await plannerSeeder(input.entryId, { within: PLANNER_WEEKS, right: 'seed' });
  if (!s.ok) return s;
  // A meeting on the card plan (Meeting Plan IV): each requirement becomes a card with the scouts Suggestions
  // proposed it for; nothing goes into the groups.
  if ((await loadPlanModels(s.sb, [s.meeting.entryId])).get(s.meeting.entryId) === 'cards') {
    const board = await loadBoardDataCached(s.meeting.date, s.meeting.title);
    const scoutsOf = new Map(board.suggested.map((x) => [x.key, x.scoutIds]));
    const added: string[] = [];
    for (const key of [...new Set(keys)]) {
      const res = await applyPlanOp(s.sb, s.meeting.entryId, s.actorPersonId, { op: 'add_card', key, scouts: scoutsOf.get(key) ?? [], cluster: null });
      if (!res.ok) return res;
      added.push(key);
    }
    return { ok: true, stamp: await loadBoardStamp(s.sb, s.meeting.entryId), seeded: added, placement: { placed: [], already: [], kept: [] } };
  }
  // Into the groups (the meeting's "Suggestions" focus), then the engine's scouts into those groups (2026-12-06).
  // A Star, Life or Eagle requirement has no group on This week, so it stays a class of its own (seedMany).
  const wanted = [...new Set(keys)];
  const catalog = await loadAdvancementCatalog();
  const classOnly = wanted.filter((k) => {
    const rank = rankOfKey(k, catalog.ranks);
    return rank != null && !GROUP_RANKS.includes(rank.id);
  });
  const grouped = wanted.filter((k) => !classOnly.includes(k));
  const toPlace = (placeKeys ?? grouped).filter((k) => {
    const rank = rankOfKey(k, catalog.ranks);
    return rank == null || GROUP_RANKS.includes(rank.id);
  });
  const seeded: string[] = [];
  if (classOnly.length) {
    const res = await seedMany(s.sb, s.meeting.entryId, classOnly, s.actorPersonId);
    if (!res.ok) return res;
    seeded.push(...res.seeded);
  }
  let placement: SuggestPlacement = { placed: [], already: [], kept: [] };
  if (grouped.length) {
    const res = await addSuggested(s.sb, s.meeting.entryId, grouped, s.actorPersonId);
    if (!res.ok) return res;
    seeded.push(...res.added);
  }
  if (toPlace.length) {
    const placed = await placeSuggested(s.sb, s.meeting, [...new Set(toPlace)], s.actorPersonId, { lists: await loadPlannerLists(), catalog });
    if (!placed.ok) return placed;
    placement = placed.placement;
  }
  return { ok: true, stamp: await loadBoardStamp(s.sb, s.meeting.entryId), seeded, placement };
}

export type ReviewAddResult = { ok: true; stamp: string } | { ok: false; error: string };

/**
 * The lead list's Add (Patrick, 2026-10-29): put a scout's Scoutmaster conference and/or board of review on a meeting's
 * plan with the people sitting it. Everything is decided again here: the scout must still have only those left
 * (lib/planner-reviews), each item must be one they need, and its people must fit the rule (the Scoutmaster; two
 * scouts of the right rank; an adult and a First Class scout; two adults). The items go on through This week's own add,
 * the people sign up to teach them, the scout picks each, and is placed in the board (or the conference when that's
 * all) so This week lists them there.
 */
export async function suggestAddReviewAction(input: { entryId: number; personId: number; items: { key: string; reviewerIds: number[] }[] }): Promise<ReviewAddResult> {
  const items = input?.items;
  if (
    !Number.isInteger(input?.personId) ||
    !Array.isArray(items) ||
    !items.length ||
    items.length > 2 ||
    !items.every((i) => typeof i?.key === 'string' && Array.isArray(i.reviewerIds) && i.reviewerIds.length <= 4 && i.reviewerIds.every((n) => Number.isInteger(n)))
  ) {
    return { ok: false, error: 'Malformed request' };
  }
  const s = await plannerSeeder(input.entryId, { within: PLANNER_WEEKS, right: 'seed' });
  if (!s.ok) return s;
  const data = await loadReviewData(s.sb, input.personId);
  const who = data.candidates.find((c) => c.personId === input.personId);
  if (!who) return { ok: false, error: 'They have more than the conference and board of review left.' };
  for (const item of items) {
    const need = who.needs.find((n) => n.key === item.key);
    if (!need) return { ok: false, error: 'That isn’t something they still need.' };
    const rule = reviewRule(need.kind, who.rankId, data.ranks);
    if (!rule) return { ok: false, error: 'That board isn’t planned at troop meetings.' };
    const wrong = checkReviewers(rule, item.reviewerIds, data.pool, who.personId);
    if (wrong) return { ok: false, error: wrong };
  }
  const keys = items.map((i) => i.key);
  const seeded = await seedMany(s.sb, s.meeting.entryId, keys, s.actorPersonId);
  if (!seeded.ok) return seeded;
  for (const item of items) {
    for (const id of item.reviewerIds) {
      const res = await teachTopic(s.sb, { personId: id, actorPersonId: s.actorPersonId, leader: true }, [s.meeting.entryId], { key: item.key }, null);
      if (!res.ok) return res;
    }
  }
  const [scout] = await loadBoardScouts(s.sb, [who.personId]);
  if (scout) {
    const board = await loadScoutBoard(s.sb, s.meeting, scout, await loadAdvancementCatalog(), { viewerPersonId: s.actorPersonId });
    const writer = { entryId: s.meeting.entryId, personId: who.personId, actorPersonId: s.actorPersonId, leader: true, carry: board.hasOwnList ? null : board.picks };
    for (const key of keys) {
      if (board.picks.some((p) => p.key === key && !p.later)) continue;
      const res = await addMeetingPick(s.sb, writer, key, { later: false, markComing: false });
      if (!res.ok) return res;
      writer.carry = null;
    }
  }
  const place = keys.find((k) => /-bor$/i.test(k)) ?? keys[0];
  const { error } = await s.sb
    .from('meeting_scout_roles')
    .upsert({ calendar_entry_id: s.meeting.entryId, person_id: who.personId, role: 'request', ref_key: place, set_by_person_id: s.actorPersonId, set_at: new Date().toISOString() }, { onConflict: 'calendar_entry_id,person_id' });
  if (error) return { ok: false, error: 'Couldn’t place them. Try again.' };
  return { ok: true, stamp: await loadBoardStamp(s.sb, s.meeting.entryId) };
}
