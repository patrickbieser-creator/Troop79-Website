import type { SupabaseClient } from '@supabase/supabase-js';
import type { SignupWriteVerdict } from '@/lib/family-access';

/**
 * What families have offered to bring: the notes written beside the items of a sign-up's bring list ("Main Dish:
 * Lasagna"), read for the sign-up page so the next family sees what is already covered (Patrick, 2026-12-07).
 *
 * GATE-ONLY: this carries family names and words families typed. It is loaded for a visitor who may write a
 * sign-up (a verified adult or a leader), never by loadEventDetail, which also serves signed-out visitors.
 *
 * Only the attendance form's bring list is shared this way. A job board's note ("can only stay until noon") is
 * for the organizers and stays with them.
 */
export interface SlotOffer {
  /** What the family wrote. */
  text: string;
  /** The family: the household's name, or the person's surname when they have no stored household. */
  by: string | null;
}

/**
 * Who is sent the offers, and when. They carry other families' names and words, which a family's page otherwise
 * never receives (signup-context pins a family to its own household), so the rule is one function with tests:
 * only a visitor who may write a sign-up (a leader, or a verified adult: never the troop password alone, never a
 * scout), only on the attendance form's bring list, and only once a household is on screen or sign-up has closed.
 */
export function mayReadSlotOffers(v: { verdict: SignupWriteVerdict; slotFirst: boolean; slotCount: number; locked: boolean; hasHousehold: boolean }): boolean {
  return v.verdict === 'ok' && !v.slotFirst && v.slotCount > 0 && (v.locked || v.hasHousehold);
}

interface OfferRow {
  slot_id: number;
  signup_entry_id: number;
  comment: string;
  household_id: number | null;
  person_id: number | null;
}

/**
 * One line per family per item: a household's members who take the same item share one note, which is stored on
 * each of their claims. Rows arrive oldest first and keep that order. Pure.
 */
export function slotOffersFrom(rows: readonly OfferRow[], familyOf: (row: OfferRow) => string | null): Record<number, SlotOffer[]> {
  const out: Record<number, SlotOffer[]> = {};
  const seen = new Set<string>();
  for (const r of rows) {
    const text = r.comment.trim();
    if (!text) continue;
    const party = r.household_id != null ? `h${r.household_id}` : r.person_id != null ? `p${r.person_id}` : `e${r.signup_entry_id}`;
    const key = `${r.slot_id}|${party}|${text.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    (out[r.slot_id] ??= []).push({ text, by: familyOf(r) });
  }
  return out;
}

/**
 * The offers on one sign-up, by slot id. Live sign-ups only (status 'yes'). `exceptEntryIds` are the asking
 * family's own entries: their note is already in their own box.
 *
 * A note a leader typed on a family's item (Admin, the sign-up roster) is that family's offer too: it shows here.
 * Not paginated: one sign-up's noted claims are a few dozen rows, far under PostgREST's 1,000-row cap.
 */
export async function loadSlotOffers(sb: SupabaseClient, signupId: number, opts: { exceptEntryIds?: readonly number[] } = {}): Promise<Record<number, SlotOffer[]>> {
  const { data, error } = await sb
    .from('signup_slot_claims')
    .select('slot_id, signup_entry_id, comment, created_at, signup_entries!inner(event_signup_id, status, household_id, person_id)')
    .eq('signup_entries.event_signup_id', signupId)
    .eq('signup_entries.status', 'yes')
    .not('comment', 'is', null)
    .order('created_at')
    .order('signup_entry_id');
  if (error) throw new Error(`slot offers read failed: ${error.message}`);

  type Joined = { household_id: number | null; person_id: number | null };
  type Raw = { slot_id: number; signup_entry_id: number; comment: string; signup_entries: Joined | Joined[] };
  const except = new Set(opts.exceptEntryIds ?? []);
  const rows: OfferRow[] = ((data ?? []) as unknown as Raw[])
    .filter((r) => !except.has(r.signup_entry_id))
    .map((r) => {
      const e = Array.isArray(r.signup_entries) ? r.signup_entries[0] : r.signup_entries;
      return { slot_id: r.slot_id, signup_entry_id: r.signup_entry_id, comment: r.comment, household_id: e?.household_id ?? null, person_id: e?.person_id ?? null };
    });
  if (!rows.length) return {};

  const householdIds = [...new Set(rows.map((r) => r.household_id).filter((v): v is number => v != null))];
  const personIds = [...new Set(rows.filter((r) => r.household_id == null).map((r) => r.person_id).filter((v): v is number => v != null))];
  const [households, people] = await Promise.all([
    householdIds.length ? sb.from('households').select('id, label').in('id', householdIds) : null,
    personIds.length ? sb.from('people').select('id, last_name').in('id', personIds) : null
  ]);
  if (households?.error) throw new Error(`slot offers households read failed: ${households.error.message}`);
  if (people?.error) throw new Error(`slot offers people read failed: ${people.error.message}`);
  const householdLabel = new Map(((households?.data ?? []) as { id: number; label: string }[]).map((h) => [h.id, h.label]));
  const surname = new Map(((people?.data ?? []) as { id: number; last_name: string | null }[]).map((p) => [p.id, p.last_name]));

  return slotOffersFrom(rows, (r) => (r.household_id != null ? householdLabel.get(r.household_id) : r.person_id != null ? surname.get(r.person_id) : null) || null);
}
