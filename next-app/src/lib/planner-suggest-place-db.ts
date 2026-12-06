/**
 * Suggestions' Add, step 2 (2026-12-06): once the requirements are columns of their groups (lib/meeting-focus-db
 * addSuggested), place the scouts the engine suggested them for (lib/planner-suggest-assign) as planners' hand
 * choices (meeting_scout_roles 'group'), the same row the Tonight drawer's Move writes, so Move and Unassign undo it.
 *
 * Who the engine suggested each requirement for comes from one engine run for the meeting (lib/meeting-suggest), the
 * same run the Suggestions screen shows. A scout keeps their own choice: a hand role, a family's help-teach answer or
 * pick, a station move, or "not coming". Server-only, service role; the action gates access.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AdvancementCatalog } from '@/lib/advancement-catalog';
import type { BoardMeeting } from '@/lib/meeting-board';
import type { PlannerLists } from '@/lib/people-lists';
import { boardName } from '@/lib/meeting-board-shared';
import { buildFocusPlan } from '@/lib/focus-plan';
import { focusInputOf } from '@/lib/this-week';
import { loadThisWeekData } from '@/lib/this-week-db';
import { assignSuggested } from '@/lib/planner-suggest-assign';
import { loadEngineInput } from '@/lib/meeting-suggest/load-input';
import { buildMeetingPlan } from '@/lib/meeting-suggest/engine';
import type { SuggestPlacement } from '@/lib/planner-suggest';

/** scoutId -> the requirement keys the engine suggests for them. */
export type SuggestedFor = ReadonlyMap<string, readonly string[]>;

export async function engineSuggestedFor(meeting: Pick<BoardMeeting, 'date' | 'title'>): Promise<SuggestedFor> {
  const res = await loadEngineInput(meeting.date, meeting.title);
  if (!res.ok) throw new Error(res.error);
  const out = new Map<string, string[]>();
  for (const row of buildMeetingPlan(res.input).byScout) {
    const keys = row.suggestions.flatMap((x) => (x.key ? [x.key] : []));
    if (keys.length) out.set(row.scout.id, keys);
  }
  return out;
}

export type { SuggestPlacement };

export async function placeSuggested(
  sb: SupabaseClient,
  meeting: Pick<BoardMeeting, 'entryId' | 'date' | 'title'>,
  keys: readonly string[],
  actorPersonId: number,
  deps: { lists: Pick<PlannerLists, 'pool'>; catalog?: AdvancementCatalog; suggestedFor?: SuggestedFor }
): Promise<{ ok: true; placement: SuggestPlacement } | { ok: false; error: string }> {
  const [{ input }, engine] = await Promise.all([
    loadThisWeekData(sb, meeting, deps.lists, deps.catalog),
    deps.suggestedFor ?? engineSuggestedFor(meeting)
  ]);
  const added = new Set(keys);
  const suggested = new Map<number, string[]>();
  for (const s of input.scouts) {
    const mine = (engine.get(s.scoutId) ?? []).filter((k) => added.has(k));
    if (mine.length) suggested.set(s.personId, mine);
  }
  if (!suggested.size) return { ok: true, placement: { placed: [], already: [], kept: [] } };

  const keep = new Set<number>();
  for (const s of input.scouts) {
    if (
      input.roles.has(s.personId) ||
      input.helpers?.has(s.personId) ||
      input.rotationMoves?.has(s.personId) ||
      input.catchUpMoves?.has(s.personId) ||
      s.intent === 'not_coming' ||
      s.picks.some((p) => !p.later)
    ) {
      keep.add(s.personId);
    }
  }
  const plan = buildFocusPlan(focusInputOf(input));
  const { moves, already } = assignSuggested({ plan, suggested, keep });
  const { moves: wouldMove } = assignSuggested({ plan, suggested, keep: new Set() });
  const nameOf = new Map(input.scouts.map((s) => [s.personId, boardName(s.name)]));
  const labelOf = new Map(plan.groups.map((g) => [g.key, g.label]));

  if (moves.size) {
    const at = new Date().toISOString();
    const { error } = await sb.from('meeting_scout_roles').upsert(
      [...moves].map(([personId, key]) => ({ calendar_entry_id: meeting.entryId, person_id: personId, role: 'group', ref_key: key, set_by_person_id: actorPersonId, set_at: at })),
      { onConflict: 'calendar_entry_id,person_id' }
    );
    if (error) return { ok: false, error: 'The requirements are on the plan, but placing the scouts didn’t save. Try Add again.' };
  }
  const entry = (personId: number, key: string) => ({ name: nameOf.get(personId) ?? String(personId), group: labelOf.get(key) ?? key });
  return {
    ok: true,
    placement: {
      placed: [...moves].map(([p, k]) => entry(p, k)),
      already: already.map((p) => entry(p, plan.rows.find((r) => r.personId === p)!.groupKey!)),
      kept: [...wouldMove].filter(([p]) => keep.has(p)).map(([p, k]) => entry(p, k))
    }
  };
}
