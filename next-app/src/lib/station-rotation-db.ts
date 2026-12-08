/**
 * Station rotations, the database side (Plans/Planner-Station-Rotations.md; 20261231999000_station_rotations.sql): a
 * meeting's Stations switch and its station order. Server-only: every function takes the service-role client.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export interface MeetingStation {
  /** The focus set topic: 'fg:27'. */
  key: string;
  title: string;
  setId: number | null;
  /** The focus set's time goal (read live from the set, not snapshotted), or null. */
  goalMinutes: number | null;
}

export interface MeetingRotation {
  on: boolean;
  /** In station order. Kept while the switch is off. */
  stations: MeetingStation[];
  /** Station catch-up rounds: how many rounds the night runs; null = the full rotation (one round per station). */
  rounds?: number | null;
}

type One<T> = T | T[] | null;
const one = <T>(v: One<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);
type StationRow = {
  position: number;
  meeting_topics: One<{ topic_key: string; title: string | null; focus_set_id: number | null; focus_sets: One<{ goal_minutes: number | null }> }>;
};

export async function loadRotation(sb: SupabaseClient, entryId: number): Promise<MeetingRotation> {
  const [sw, rows] = await Promise.all([
    sb.from('meeting_rotations').select('stations_on, rounds').eq('calendar_entry_id', entryId).maybeSingle(),
    sb
      .from('meeting_rotation_stations')
      .select('position, meeting_topics(topic_key, title, focus_set_id, focus_sets(goal_minutes))')
      .eq('calendar_entry_id', entryId)
      .order('position')
  ]);
  if (sw.error) throw new Error(sw.error.message);
  if (rows.error) throw new Error(rows.error.message);
  const stations = ((rows.data ?? []) as unknown as StationRow[]).flatMap((r) => {
    const t = one(r.meeting_topics);
    return t ? [{ key: t.topic_key, title: t.title ?? t.topic_key, setId: t.focus_set_id, goalMinutes: one(t.focus_sets)?.goal_minutes ?? null }] : [];
  });
  const row = sw.data as { stations_on: boolean; rounds: number | null } | null;
  return { on: !!row?.stations_on, stations, rounds: row?.rounds ?? null };
}

/** The RPCs' own messages are written for people; anything else is not shown raw. */
const KNOWN = /^(Only a focus set on this meeting|A station is listed twice|That meeting|Rounds must be)/;
export type StationWrite = { ok: true } | { ok: false; error: string };
const result = ({ error }: { error: { message: string } | null }): StationWrite =>
  error ? { ok: false, error: KNOWN.test(error.message) ? error.message : 'Couldn’t save that. Try again.' } : { ok: true };

/** Turn Stations on or off. On with no stations yet makes every focus set on the night a station. */
export async function setStations(sb: SupabaseClient, entryId: number, on: boolean): Promise<StationWrite> {
  // Meeting Plan IV: a card-plan meeting never runs Stations (plan_cards_apply refuses the other order).
  if (on) {
    const { data, error } = await sb.from('meeting_plan_meta').select('model').eq('calendar_entry_id', entryId).maybeSingle();
    if (error) return { ok: false, error: 'Couldn’t save that. Try again.' };
    if ((data as { model: string } | null)?.model === 'cards') return { ok: false, error: 'This meeting is on the card plan, so it can’t run Stations.' };
  }
  return result(await sb.rpc('meeting_set_rotation', { p_entry: entryId, p_on: on }));
}

/** Replace the station list with these focus set topics, in this order. */
export async function orderStations(sb: SupabaseClient, entryId: number, keys: readonly string[]): Promise<StationWrite> {
  return result(await sb.rpc('meeting_order_stations', { p_entry: entryId, p_keys: keys }));
}

/** Station catch-up rounds: how many rounds the night runs (null = the full rotation). */
export async function setRounds(sb: SupabaseClient, entryId: number, rounds: number | null): Promise<StationWrite> {
  return result(await sb.rpc('meeting_set_rounds', { p_entry: entryId, p_rounds: rounds }));
}

/** Station catch-up rounds: planners' moves, by personId, the station key for each round (1-based). */
export async function loadCatchUpMoves(sb: SupabaseClient, entryId: number): Promise<Map<number, Map<number, string>>> {
  const { data, error } = await sb.from('meeting_catchup_moves').select('person_id, round_number, meeting_topics(topic_key)').eq('calendar_entry_id', entryId);
  if (error) throw new Error(error.message);
  const out = new Map<number, Map<number, string>>();
  for (const r of (data ?? []) as unknown as { person_id: number; round_number: number; meeting_topics: One<{ topic_key: string }> }[]) {
    const key = one(r.meeting_topics)?.topic_key;
    if (!key) continue;
    if (!out.has(r.person_id)) out.set(r.person_id, new Map());
    out.get(r.person_id)!.set(r.round_number, key);
  }
  return out;
}

/** Step 4: planners' moves into rotation Group N, and "also" assignments, by personId. */
export async function loadMovesAndAlso(sb: SupabaseClient, entryId: number): Promise<{ moves: Map<number, number>; also: Map<number, string[]> }> {
  const [m, a] = await Promise.all([
    sb.from('meeting_rotation_moves').select('person_id, group_number').eq('calendar_entry_id', entryId),
    sb.from('meeting_scout_also').select('person_id, topic_key').eq('calendar_entry_id', entryId).order('set_at')
  ]);
  if (m.error) throw new Error(m.error.message);
  if (a.error) throw new Error(a.error.message);
  const also = new Map<number, string[]>();
  for (const r of (a.data ?? []) as { person_id: number; topic_key: string }[]) also.set(r.person_id, [...(also.get(r.person_id) ?? []), r.topic_key]);
  return { moves: new Map(((m.data ?? []) as { person_id: number; group_number: number }[]).map((r) => [r.person_id, r.group_number])), also };
}
