'use server';

/**
 * Meeting Plan IV's writes (Plans/Meeting-Plan-IV.md): every Board change is one operation (lib/plan-iv-db), checked
 * here for shape and right, then again by plan_cards_apply under the meeting's guard.
 *
 *   planOpAction                    one Board change. Moving scouts needs Edit; cards, clusters and the switch Seed.
 *   planStartFromSuggestionsAction  puts what Suggestions proposes on an empty card plan, card by card, with scouts.
 *
 * Each returns the board stamp so the page can tell its own writes from someone else's.
 */
import { loadBoardStamp } from '@/lib/meeting-board';
import { plannerSeeder } from '@/lib/meeting-planner-seeder';
import { PLANNER_WEEKS } from '@/lib/this-week';
import { applyPlanOp, loadBoardDataCached, loadPlanCards, parsePlanOp, planOpRight } from '@/lib/plan-iv-db';

export type PlanWriteResult = { ok: true; stamp: string } | { ok: false; error: string };

export async function planOpAction(input: { entryId: number; op: unknown }): Promise<PlanWriteResult> {
  const op = parsePlanOp(input?.op);
  if (!op) return { ok: false, error: 'Malformed request' };
  const s = await plannerSeeder(input.entryId, { within: PLANNER_WEEKS, right: planOpRight(op) });
  if (!s.ok) return s;
  const res = await applyPlanOp(s.sb, s.meeting.entryId, s.actorPersonId, op);
  if (!res.ok) return res;
  return { ok: true, stamp: await loadBoardStamp(s.sb, s.meeting.entryId) };
}

export async function planStartFromSuggestionsAction(input: { entryId: number }): Promise<PlanWriteResult> {
  const s = await plannerSeeder(input?.entryId, { within: PLANNER_WEEKS, right: 'seed' });
  if (!s.ok) return s;
  const { cards } = await loadPlanCards(s.sb, s.meeting.entryId);
  if (cards.length) return { ok: false, error: 'This plan already has requirements on it.' };
  const data = await loadBoardDataCached(s.meeting.date, s.meeting.title);
  for (const sug of data.suggested) {
    const res = await applyPlanOp(s.sb, s.meeting.entryId, s.actorPersonId, { op: 'add_card', key: sug.key, scouts: sug.scoutIds, cluster: null });
    if (!res.ok) return res;
  }
  return { ok: true, stamp: await loadBoardStamp(s.sb, s.meeting.entryId) };
}
