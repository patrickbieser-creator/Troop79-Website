import type { SupabaseClient } from '@supabase/supabase-js';
import { troopScoutName } from '@/lib/scout-name';

/**
 * The public side of the recap fork (Plans/Completed/Posts.md decisions 8 and 12). An archived promo links "Read the recap →"
 * once its recap is published; the recap links "Planning page →" back, and shows who went, read from the original's
 * attendance: adults by full name, scouts (and guests, who may be youth) as troopScoutName gives them ("First L." to a
 * visitor, full to a signed-in troop member). Test people never show.
 */

export interface PostLink {
  slug: string;
  title: string;
}

export interface AttendeeRow {
  display_name: string;
  first_name: string | null;
  last_name: string | null;
  nickname: string | null;
  is_test: boolean;
  /** On the scout roster (Webelos included), or a guest: named the youth way. */
  youth: boolean;
}

export interface WhoWent {
  adults: string[];
  scouts: string[];
}

/** Pure: the names as the recap shows them, each list alphabetical. */
export function whoWentNames(rows: readonly AttendeeRow[], signedIn: boolean): WhoWent {
  const adults: string[] = [];
  const scouts: string[] = [];
  for (const r of rows) {
    if (r.is_test) continue;
    if (r.youth) {
      scouts.push(
        troopScoutName(
          { first_name: r.first_name ?? r.display_name, last_name: r.last_name ?? '', nickname: r.nickname, display_name: r.display_name },
          signedIn
        )
      );
    } else adults.push(r.display_name);
  }
  const byName = (a: string, b: string) => a.localeCompare(b);
  return { adults: adults.sort(byName), scouts: scouts.sort(byName) };
}

/** This post's published recap, if any (shown on the archived promo). */
export async function loadPublishedRecap(sb: SupabaseClient, postId: number): Promise<PostLink | null> {
  const { data } = await sb
    .from('calendar_entries')
    .select('slug, title')
    .eq('recap_of', postId)
    .eq('status', 'published')
    .maybeSingle();
  return (data as PostLink | null) ?? null;
}

/** The post a recap recaps, if it is published (archived is fine: its page still opens). */
export async function loadRecapOriginal(sb: SupabaseClient, recapOf: number | null): Promise<(PostLink & { id: number }) | null> {
  if (recapOf == null) return null;
  const { data } = await sb
    .from('calendar_entries')
    .select('id, slug, title')
    .eq('id', recapOf)
    .eq('status', 'published')
    .maybeSingle();
  return (data as (PostLink & { id: number }) | null) ?? null;
}

/** Who attended a post, as rows for whoWentNames. */
export async function loadAttendees(sb: SupabaseClient, postId: number): Promise<AttendeeRow[]> {
  const { data: att, error } = await sb.from('event_attendance').select('person_id').eq('calendar_entry_id', postId);
  if (error) throw new Error(`recap attendance read failed: ${error.message}`);
  const ids = ((att ?? []) as { person_id: number }[]).map((a) => a.person_id);
  if (ids.length === 0) return [];
  const [{ data: people, error: pErr }, { data: scouts, error: sErr }] = await Promise.all([
    sb.from('people').select('id, display_name, first_name, last_name, nickname, is_test, guest_host_household_id').in('id', ids),
    sb.from('scouts').select('person_id').in('person_id', ids)
  ]);
  if (pErr) throw new Error(`recap people read failed: ${pErr.message}`);
  if (sErr) throw new Error(`recap scouts read failed: ${sErr.message}`);
  const scoutIds = new Set(((scouts ?? []) as { person_id: number }[]).map((s) => s.person_id));
  return (
    (people ?? []) as {
      id: number;
      display_name: string;
      first_name: string | null;
      last_name: string | null;
      nickname: string | null;
      is_test: boolean;
      guest_host_household_id: number | null;
    }[]
  ).map((p) => ({
    display_name: p.display_name,
    first_name: p.first_name,
    last_name: p.last_name,
    nickname: p.nickname,
    is_test: p.is_test,
    youth: scoutIds.has(p.id) || p.guest_host_household_id != null
  }));
}
