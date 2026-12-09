/** Meeting Plan IV: which plan a meeting is on, and its cards (no dependencies on the planner loaders: this-week-db reads them). */
import type { SupabaseClient } from '@supabase/supabase-js';
import { isClusterLetter, type ClusterLetter, type PlanCard } from '@/lib/plan-iv';

export type PlanModel = 'groups' | 'cards';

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

/** What families took off their scout's plan ("pid|key"): on the card plan, the Board marks those chips. */
export async function loadFamilyOffs(sb: SupabaseClient, entryId: number): Promise<string[]> {
  const { data, error } = await sb.from('meeting_scout_exclusions').select('person_id, topic_key').eq('calendar_entry_id', entryId);
  if (error) throw new Error(error.message);
  return ((data ?? []) as { person_id: number; topic_key: string }[]).map((r) => `${r.person_id}|${r.topic_key}`);
}

/**
 * Meeting Plan IV's cutover (Plans/Meeting-Plan-IV.md): cards start at the first meeting created after launch, with no
 * backfill. The app's create paths (a new post, a calendar import, a duplicate) call this with the new entries' ids;
 * each one that is a troop meeting starts on the card plan. A meeting that already has a model keeps it.
 */
export async function startNewMeetingsOnCards(sb: SupabaseClient, entryIds: readonly number[]): Promise<void> {
  if (!entryIds.length) return;
  const [entries, cats] = await Promise.all([
    sb.from('calendar_entries').select('id, category').in('id', entryIds),
    sb.from('calendar_categories').select('label').eq('behavior', 'meeting')
  ]);
  if (entries.error || cats.error) {
    console.error('new meetings on the card plan:', (entries.error ?? cats.error)!.message);
    return;
  }
  const meetingLabels = new Set(((cats.data ?? []) as { label: string }[]).map((c) => c.label));
  const rows = ((entries.data ?? []) as { id: number; category: string }[])
    .filter((e) => meetingLabels.has(e.category))
    .map((e) => ({ calendar_entry_id: e.id, model: 'cards' }));
  if (!rows.length) return;
  const { error } = await sb.from('meeting_plan_meta').upsert(rows, { onConflict: 'calendar_entry_id', ignoreDuplicates: true });
  // Not fatal: the meeting exists either way, and a planner can switch it to the card plan by hand.
  if (error) console.error('new meetings on the card plan:', error.message);
}
