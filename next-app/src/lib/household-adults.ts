/**
 * The adults in each family household, as Add Scout / Add Webelos asks about them (2026-12-09).
 *
 * The other half of Add adult's question (lib/household-links): a youth placed in a household links to nobody, so
 * a parent who joined the household BEFORE any scout (how the 2026 Webelos families were set up) stayed unlinked,
 * and every family email (recipientsForScouts) skipped them. An adult who is already parent/guardian of a youth in
 * the household is linked to the new one by the database itself (link_household_relationships, on the
 * household_members insert), so `carer` adults are not asked: answering "Neither" for them would be overruled.
 *
 * Server only: the roster page reads every household at once, createScout re-reads the one it was given.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export interface HouseholdAdultOption {
  personId: number;
  name: string;
  /** Already parent/guardian of a youth in this household: linked to a new one automatically. */
  carer: boolean;
}

/** householdId → its adults (members with no scouts row), sorted by name. Family households only. */
export async function loadHouseholdAdults(sb: SupabaseClient, householdIds: readonly number[]): Promise<Map<number, HouseholdAdultOption[]>> {
  const out = new Map<number, HouseholdAdultOption[]>();
  if (!householdIds.length) return out;
  const { data: members, error } = await sb
    .from('household_members')
    .select('household_id, person_id, households!inner(system_key), people!inner(display_name, merged_into_person_id)')
    .in('household_id', householdIds as number[])
    .is('households.system_key', null);
  if (error) throw new Error(error.message);
  type Row = { household_id: number; person_id: number; people: { display_name: string; merged_into_person_id: number | null } };
  const rows = ((members ?? []) as unknown as Row[]).filter((r) => r.people.merged_into_person_id == null);
  const ids = [...new Set(rows.map((r) => Number(r.person_id)))];
  if (!ids.length) return out;

  const [scoutsRes, relsRes] = await Promise.all([
    sb.from('scouts').select('person_id').in('person_id', ids),
    sb.from('relationships').select('person_id, related_person_id').in('type', ['parent_of', 'guardian_of']).in('person_id', ids)
  ]);
  if (scoutsRes.error) throw new Error(scoutsRes.error.message);
  if (relsRes.error) throw new Error(relsRes.error.message);
  const youth = new Set(((scoutsRes.data ?? []) as { person_id: number }[]).map((s) => Number(s.person_id)));
  const householdOf = new Map<number, Set<number>>();
  for (const r of rows) {
    const set = householdOf.get(Number(r.person_id)) ?? new Set<number>();
    set.add(Number(r.household_id));
    householdOf.set(Number(r.person_id), set);
  }
  const carerIn = new Set<string>();
  for (const r of (relsRes.data ?? []) as { person_id: number; related_person_id: number }[]) {
    if (!youth.has(Number(r.related_person_id))) continue;
    for (const h of householdOf.get(Number(r.related_person_id)) ?? []) carerIn.add(`${h}:${r.person_id}`);
  }
  for (const r of rows) {
    const pid = Number(r.person_id);
    if (youth.has(pid)) continue;
    const h = Number(r.household_id);
    const list = out.get(h) ?? [];
    list.push({ personId: pid, name: r.people.display_name, carer: carerIn.has(`${h}:${pid}`) });
    out.set(h, list);
  }
  for (const list of out.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}
