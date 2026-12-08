/**
 * Meeting Plan IV (Plans/Meeting-Plan-IV.md): the card plan's reads and its one write. Server-only (service role);
 * callers gate access (the planner page, lib/meeting-planner-seeder in the actions).
 *
 *   loadPlanModels  which of these meetings are on the card plan (no meta row = Planner III's groups)
 *   loadPlanCards   a meeting's cards (key, cluster, the scouts on it) and its cluster labels
 *   loadBoardData   one Suggestions engine run shaped for the Board (lib/plan-iv-board)
 *   applyPlanOp     one Board change through plan_cards_apply (20270123100000)
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { unstable_cache } from 'next/cache';
import { loadEngineInput } from '@/lib/meeting-suggest/load-input';
import { buildMeetingPlan } from '@/lib/meeting-suggest/engine';
import { buildBoardData, type BoardData } from '@/lib/plan-iv-board';
import { isClusterLetter, type ClusterLetter, type PlanCard } from '@/lib/plan-iv';
import { clusterOfKey, type ClusterTeachersData } from '@/lib/plan-iv-teachers';
import { loadAdvancementCatalog } from '@/lib/advancement-catalog';
import { loadIntents } from '@/lib/meeting-board';
import { loadTeacherPeople } from '@/lib/meeting-board-supply';
import { loadTeacherAnswers, loadTeacherAsks } from '@/lib/this-week-db';
import type { PlannerLists } from '@/lib/people-lists';

export type PlanModel = 'groups' | 'cards';

export type PlanOp =
  | { op: 'set_model'; model: PlanModel }
  | { op: 'add_card'; key: string; scouts: number[]; cluster?: ClusterLetter | null }
  | { op: 'remove_card'; key: string }
  | { op: 'add_scout'; key: string; person: number }
  | { op: 'remove_scout'; key: string; person: number }
  | { op: 'move_scout'; person: number; from: string; to: string }
  | { op: 'set_cluster'; keys: string[]; cluster: ClusterLetter | null }
  | { op: 'label'; letter: ClusterLetter; label: string };

/** A requirement key as the engine keys it ('tenderfoot-3a', 'first-aid-2'); never a group, focus or freeform key. */
const KEY = /^[a-z0-9][a-z0-9.-]{0,118}[a-z0-9]$/;
const okKey = (k: unknown): k is string => typeof k === 'string' && KEY.test(k);
const okId = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;

/** The op as sent by a browser, checked field by field; null = malformed. The database checks it again. */
export function parsePlanOp(raw: unknown): PlanOp | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  switch (o.op) {
    case 'set_model':
      return o.model === 'groups' || o.model === 'cards' ? { op: 'set_model', model: o.model } : null;
    case 'add_card': {
      const scouts = o.scouts ?? [];
      if (!okKey(o.key) || !Array.isArray(scouts) || scouts.length > 200 || !scouts.every(okId)) return null;
      if (o.cluster != null && !isClusterLetter(o.cluster)) return null;
      return { op: 'add_card', key: o.key, scouts: scouts as number[], cluster: (o.cluster as ClusterLetter | null | undefined) ?? null };
    }
    case 'remove_card':
      return okKey(o.key) ? { op: 'remove_card', key: o.key } : null;
    case 'add_scout':
    case 'remove_scout':
      return okKey(o.key) && okId(o.person) ? { op: o.op, key: o.key, person: o.person } : null;
    case 'move_scout':
      return okKey(o.from) && okKey(o.to) && okId(o.person) ? { op: 'move_scout', person: o.person, from: o.from, to: o.to } : null;
    case 'set_cluster':
      if (!Array.isArray(o.keys) || !o.keys.length || o.keys.length > 200 || !o.keys.every(okKey)) return null;
      if (o.cluster !== null && !isClusterLetter(o.cluster)) return null;
      return { op: 'set_cluster', keys: o.keys as string[], cluster: o.cluster as ClusterLetter | null };
    case 'label':
      if (!isClusterLetter(o.letter) || typeof o.label !== 'string' || o.label.length > 60) return null;
      return { op: 'label', letter: o.letter, label: o.label };
    default:
      return null;
  }
}

/** Moving scouts is an editor's job; what is on the plan, its clusters and the switch are the planning team's. */
export function planOpRight(op: PlanOp): 'edit' | 'seed' {
  return op.op === 'add_scout' || op.op === 'remove_scout' || op.op === 'move_scout' ? 'edit' : 'seed';
}

export async function loadPlanModels(sb: SupabaseClient, entryIds: readonly number[]): Promise<Map<number, PlanModel>> {
  const out = new Map<number, PlanModel>(entryIds.map((id) => [id, 'groups']));
  if (!entryIds.length) return out;
  const { data, error } = await sb.from('meeting_plan_meta').select('calendar_entry_id, model').in('calendar_entry_id', [...entryIds]);
  if (error) throw new Error(error.message);
  for (const r of (data ?? []) as { calendar_entry_id: number; model: PlanModel }[]) out.set(r.calendar_entry_id, r.model);
  return out;
}

type CardRow = { cluster: string | null; meeting_topics: { topic_key: string } | null; meeting_plan_card_scouts: { person_id: number; set_at: string }[] | null };

export async function loadPlanCards(sb: SupabaseClient, entryId: number): Promise<{ cards: PlanCard[]; labels: Partial<Record<ClusterLetter, string>> }> {
  const [cardsRes, labelsRes] = await Promise.all([
    sb.from('meeting_plan_cards').select('cluster, meeting_topics(topic_key), meeting_plan_card_scouts(person_id, set_at)').eq('calendar_entry_id', entryId).order('id'),
    sb.from('meeting_plan_clusters').select('letter, label').eq('calendar_entry_id', entryId)
  ]);
  if (cardsRes.error) throw new Error(cardsRes.error.message);
  if (labelsRes.error) throw new Error(labelsRes.error.message);
  const cards = ((cardsRes.data ?? []) as unknown as CardRow[])
    .filter((r) => r.meeting_topics)
    .map((r) => ({
      key: r.meeting_topics!.topic_key,
      cluster: isClusterLetter(r.cluster) ? r.cluster : null,
      // Chips keep the order scouts were put on the card.
      scoutIds: [...(r.meeting_plan_card_scouts ?? [])].sort((a, b) => a.set_at.localeCompare(b.set_at) || a.person_id - b.person_id).map((s) => s.person_id)
    }));
  const labels: Partial<Record<ClusterLetter, string>> = {};
  for (const r of (labelsRes.data ?? []) as { letter: string; label: string | null }[]) if (isClusterLetter(r.letter) && r.label) labels[r.letter] = r.label;
  return { cards, labels };
}

export async function loadBoardData(meetingDate: string, title: string): Promise<BoardData> {
  const res = await loadEngineInput(meetingDate, title);
  if (!res.ok) throw new Error(res.error);
  return buildBoardData(res.input, buildMeetingPlan(res.input));
}

/** The engine's whole-ledger read, cached two minutes per meeting (as Suggestions is). JSON-only values. */
export const loadBoardDataCached = unstable_cache(async (meetingDate: string, title: string) => loadBoardData(meetingDate, title), ['plan-iv-board'], { revalidate: 120 });

/** The database's own words for a refusal it means a person to read; anything else is a plain "didn't save". */
const SAYABLE = /card plan|requirement the plan can hold|isn’t on the plan|A to L|passed|no longer exists|isn’t taking sign-ups|Unknown plan model/;

export async function applyPlanOp(sb: SupabaseClient, entryId: number, actorPersonId: number, op: PlanOp): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await sb.rpc('plan_cards_apply', { p_entry: entryId, p_actor: actorPersonId, p_op: op });
  if (!error) return { ok: true };
  if (SAYABLE.test(error.message)) return { ok: false, error: error.message };
  console.error('plan_cards_apply failed:', error.message);
  return { ok: false, error: 'That didn’t save. Try again.' };
}

/** P2: the clusters' teachers, their answers and asks, and who may teach (lib/plan-iv-teachers). */
export async function loadClusterTeachers(sb: SupabaseClient, meeting: { entryId: number; date: string }, lists: Pick<PlannerLists, 'pool'>): Promise<ClusterTeachersData> {
  const catalog = await loadAdvancementCatalog();
  const [people, slotsRes, answers, asks, intents] = await Promise.all([
    loadTeacherPeople(sb, 'all', meeting.date, catalog, { pool: lists.pool }),
    sb.from('meeting_topic_teachers').select('person_id, created_at, meeting_topics!inner(topic_key, kind)').eq('calendar_entry_id', meeting.entryId).eq('meeting_topics.kind', 'plan_cluster'),
    loadTeacherAnswers(sb, meeting.entryId),
    loadTeacherAsks(sb, meeting.entryId),
    loadIntents(sb, meeting.entryId)
  ]);
  if (slotsRes.error) throw new Error(slotsRes.error.message);
  const slots = ((slotsRes.data ?? []) as unknown as { person_id: number; created_at: string; meeting_topics: { topic_key: string } }[]).flatMap((r) => {
    const letter = clusterOfKey(r.meeting_topics.topic_key);
    return letter ? [{ letter, personId: r.person_id, since: r.created_at }] : [];
  });
  const pool = [...people.values()]
    .filter((p) => p.eligible !== false || slots.some((s) => s.personId === p.personId))
    .map((p) => ({ personId: p.personId, name: p.displayName, kind: p.kind }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    pool,
    slots,
    answers: answers.flatMap((a) => {
      const letter = clusterOfKey(a.key);
      return letter ? [{ letter, personId: a.personId, answer: { answer: a.answer, answeredAt: a.answeredAt, plan: a.plan, note: a.note, enteredBy: a.enteredBy } }] : [];
    }),
    asks: asks.flatMap((a) => {
      const letter = clusterOfKey(a.group);
      return letter ? [{ letter, personId: a.personId, at: a.at }] : [];
    }),
    away: [...intents].filter(([, i]) => i === 'not_coming').map(([id]) => id)
  };
}
