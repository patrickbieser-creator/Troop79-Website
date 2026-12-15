/**
 * Secret Santa data access (Plans/Secret-Santa.md). Every function takes the service-role client: the tables
 * are closed to everyone else, so WHO MAY CALL WHAT is decided by the callers (the server actions and pages),
 * never here.
 *
 * The one rule this file keeps for them: who has whom (ss_assignments) reaches the app in exactly two places.
 *   loadMatch()        one giver's own match, and only once matches are revealed
 *   showMatches()      the audited break-glass list (through ss_show_matches)
 *   loadPastSeason()   a CLOSED exchange's list, also through ss_show_matches, so it is audited too
 * runDraw() writes it (through ss_draw) and reads nothing back; ss_reveal only counts it. Counts, admin lists
 * and the View-as (proxy) card never touch it.
 *
 * The database keeps the draw honest, not this file: a trigger on ss_participants and ss_exclusions locks the
 * exchange, clears a draw that a roster change has made wrong, and refuses a roster change after the reveal
 * (migration 20270120100000). So two requests arriving together cannot leave a scout without a match.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { datedEntries } from '@/lib/dated-entries';
import { publicScoutName } from '@/lib/scout-name';
import { drawLoop } from '@/lib/secret-santa-draw';
import {
  AVOID_MAX,
  REASON_MIN,
  WISHLIST_MAX,
  cleanText,
  joinIsOpen,
  matchesAreOut,
  rosterIsOpen,
  wishlistIsEditable,
  type Exchange,
  type ExchangeStatus,
  type ParticipantStatus,
  type Party,
  type SantaEmailKind,
  type SantaWording
} from '@/lib/secret-santa-shared';
import { cleanWording, defaultWording, sameWording, wordingProblem } from '@/lib/secret-santa-wording';
import { YOUTH_SCOUTS_FILTER } from '@/lib/youth';

/** A refusal with a sentence a family or leader can read. Anything else thrown is a fault. */
export class SecretSantaError extends Error {}
function refuse(message: string): never {
  throw new SecretSantaError(message);
}
const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};
/** A roster write: the database refuses one that arrives after the reveal, whatever this request loaded earlier. */
const mustRoster = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error && /SS_ROSTER_CLOSED/.test(r.error.message)) refuse('Matches are revealed: who is taking part can no longer change.');
  return must(r);
};
/** The most a gift budget can be: a typo guard, not a policy. */
const BUDGET_MAX_CENTS = 100_000;

// ── the exchange ──────────────────────────────────────────────────────────────────────────────────────────

const EXCHANGE_COLS = 'id, name, post_id, budget_min_cents, budget_max_cents, join_closes_at, reveal_at, status, drawn_at, revealed_at, join_subject, join_body, ready_subject, ready_body';
type ExchangeRow = {
  id: number; name: string; post_id: number | null; budget_min_cents: number; budget_max_cents: number;
  join_closes_at: string; reveal_at: string | null; status: ExchangeStatus; drawn_at: string | null; revealed_at: string | null;
  join_subject: string | null; join_body: string | null; ready_subject: string | null; ready_body: string | null;
};
const wordingOf = (subject: string | null, body: string | null): SantaWording | null => (subject != null && body != null ? { subject, body } : null);
const toExchange = (r: ExchangeRow): Exchange => ({
  id: r.id, name: r.name, postId: r.post_id, budgetMinCents: r.budget_min_cents, budgetMaxCents: r.budget_max_cents,
  joinClosesAt: r.join_closes_at, revealAt: r.reveal_at, status: r.status, drawnAt: r.drawn_at, revealedAt: r.revealed_at,
  wording: { join: wordingOf(r.join_subject, r.join_body), ready: wordingOf(r.ready_subject, r.ready_body) }
});

/** The exchange: the newest one that is not closed, or null. */
export async function loadCurrentExchange(sb: SupabaseClient): Promise<Exchange | null> {
  const row = must(await sb.from('ss_exchanges').select(EXCHANGE_COLS).neq('status', 'closed').order('id', { ascending: false }).limit(1).maybeSingle()) as ExchangeRow | null;
  return row ? toExchange(row) : null;
}

export async function loadExchange(sb: SupabaseClient, id: number): Promise<Exchange | null> {
  const row = must(await sb.from('ss_exchanges').select(EXCHANGE_COLS).eq('id', id).maybeSingle()) as ExchangeRow | null;
  return row ? toExchange(row) : null;
}

export async function loadParty(sb: SupabaseClient, postId: number | null): Promise<Party | null> {
  if (postId == null) return null;
  const row = must(await sb.from('calendar_entries').select('title, entry_date, start_time, end_time, location, slug').eq('id', postId).maybeSingle()) as
    | { title: string; entry_date: string; start_time: string | null; end_time: string | null; location: string | null; slug: string | null }
    | null;
  return row ? { title: row.title, date: row.entry_date, startTime: row.start_time, endTime: row.end_time, location: row.location, slug: row.slug } : null;
}

export interface ExchangeSetup {
  name: string;
  postId: number | null;
  budgetMinCents: number;
  budgetMaxCents: number;
  joinClosesAt: string;
  revealAt: string | null;
  /** The words of both emails. Left out = unchanged. */
  wording?: Record<SantaEmailKind, SantaWording>;
}

const EMAIL_NAME: Record<SantaEmailKind, string> = { join: 'Join email', ready: 'Match ready email' };

/** The columns for one email's wording: null when it is the default, so it keeps following the default. */
function wordingColumns(kind: SantaEmailKind, w: SantaWording): Record<string, string | null> {
  const problem = wordingProblem(w);
  if (problem) refuse(`${EMAIL_NAME[kind]}: ${problem}`);
  const isDefault = sameWording(w, defaultWording(kind, true)) || sameWording(w, defaultWording(kind, false));
  const c = cleanWording(w);
  return { [`${kind}_subject`]: isDefault ? null : c.subject, [`${kind}_body`]: isDefault ? null : c.body };
}

function checkSetup(s: ExchangeSetup): ExchangeSetup {
  const name = s.name.trim();
  if (!name) refuse('Give the exchange a name.');
  if (name.length > 80) refuse('The name is too long (80 characters at most).');
  if (!Number.isInteger(s.budgetMinCents) || !Number.isInteger(s.budgetMaxCents) || s.budgetMinCents < 0) refuse('The budget must be whole dollars or cents.');
  if (s.budgetMaxCents < s.budgetMinCents) refuse('The top of the budget is below the bottom.');
  if (s.budgetMaxCents > BUDGET_MAX_CENTS) refuse('The budget is too high: $1,000 at most.');
  if (s.postId != null && (!Number.isInteger(s.postId) || s.postId <= 0)) refuse('Pick the party from the list.');
  if (Number.isNaN(new Date(s.joinClosesAt).getTime())) refuse('Say when joining closes.');
  if (s.revealAt != null && Number.isNaN(new Date(s.revealAt).getTime())) refuse('The reveal date is not a date.');
  return { ...s, name };
}

/** Create the exchange (as a draft) when `current` is null, or change its settings. Refused once it is closed. */
export async function saveSetup(sb: SupabaseClient, current: Exchange | null, setup: ExchangeSetup): Promise<Exchange> {
  const s = checkSetup(setup);
  // The party is an event with a date: never a news story.
  if (s.postId != null && !must(await datedEntries(sb, 'id').eq('id', s.postId).maybeSingle())) refuse('That post no longer exists. Pick the party again.');
  const fields = {
    name: s.name, post_id: s.postId, budget_min_cents: s.budgetMinCents, budget_max_cents: s.budgetMaxCents,
    join_closes_at: s.joinClosesAt, reveal_at: s.revealAt,
    ...(s.wording ? { ...wordingColumns('join', s.wording.join), ...wordingColumns('ready', s.wording.ready) } : {})
  };
  const row = current
    ? must(await sb.from('ss_exchanges').update(fields).eq('id', current.id).neq('status', 'closed').select(EXCHANGE_COLS).single())
    : must(await sb.from('ss_exchanges').insert(fields).select(EXCHANGE_COLS).single());
  return toExchange(row as ExchangeRow);
}

/** Move the exchange from one status to another; false when it was not in `from` (someone else got there first). */
async function step(sb: SupabaseClient, id: number, from: ExchangeStatus[], to: ExchangeStatus, extra: Record<string, unknown> = {}): Promise<boolean> {
  const rows = must(await sb.from('ss_exchanges').update({ status: to, ...extra }).eq('id', id).in('status', from).select('id')) as { id: number }[];
  return rows.length === 1;
}

export async function openJoining(sb: SupabaseClient, e: Exchange): Promise<void> {
  if (!(await step(sb, e.id, ['draft'], 'open'))) refuse('Joining is already open, or the exchange has moved on.');
}

/**
 * Show families their matches. After this nothing is re-drawn. The database does it under a lock and refuses a
 * draw that does not cover exactly the scouts taking part (ss_reveal), so a join that slipped in beside the
 * draw cannot be revealed around.
 */
export async function reveal(sb: SupabaseClient, e: Exchange, actorPersonId: number | null): Promise<void> {
  const r = await sb.rpc('ss_reveal', { p_exchange_id: e.id, p_actor_person_id: actorPersonId });
  if (!r.error) return;
  if (/SS_REVEAL_NOT_DRAWN/.test(r.error.message)) refuse('There is no draw to reveal. Draw first.');
  if (/SS_REVEAL_STALE/.test(r.error.message)) refuse('Someone joined or left since the draw. Draw again, then reveal.');
  throw new Error(r.error.message);
}

export async function closeExchange(sb: SupabaseClient, e: Exchange): Promise<void> {
  if (!(await step(sb, e.id, ['draft', 'open', 'drawn', 'revealed'], 'closed'))) refuse('The exchange is already closed.');
}

// ── who may take part ─────────────────────────────────────────────────────────────────────────────────────

export interface PoolScout {
  personId: number;
  scoutId: string;
  /** The scout's full name: for leaders, and for the scout's own family. */
  name: string;
  /** "First L.": how a scout is named to the scout buying for them. */
  shortName: string;
  firstName: string;
}

type PersonNameRow = { first_name: string | null; last_name: string | null; nickname: string | null; display_name: string | null; is_test: boolean; merged_into_person_id: number | null };

/**
 * The scouts who may take part: youth (lib/youth: active scouts AND Webelos, never a scout who left) with a
 * person record, never a test person, never a record merged into another. Pass ids to narrow.
 */
export async function loadPool(sb: SupabaseClient, personIds?: readonly number[]): Promise<PoolScout[]> {
  let q = sb.from('scouts').select('id, person_id, display_name, people(first_name, last_name, nickname, display_name, is_test, merged_into_person_id)').or(YOUTH_SCOUTS_FILTER).not('person_id', 'is', null);
  if (personIds) {
    if (!personIds.length) return [];
    q = q.in('person_id', personIds as number[]);
  }
  type Row = { id: string; person_id: number; display_name: string; people: PersonNameRow | PersonNameRow[] | null };
  const rows = must(await q) as unknown as Row[];
  const out: PoolScout[] = [];
  for (const r of rows) {
    const p = Array.isArray(r.people) ? r.people[0] : r.people;
    if (!p || p.is_test || p.merged_into_person_id != null) continue;
    const parts = { first_name: p.first_name ?? '', last_name: p.last_name ?? '', nickname: p.nickname, display_name: p.display_name ?? r.display_name };
    const shortName = publicScoutName(parts);
    out.push({ personId: r.person_id, scoutId: r.id, name: p.display_name ?? r.display_name, shortName, firstName: shortName.split(' ')[0] || r.display_name });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The family households (never a system household such as the visitors') a person belongs to. */
async function householdIdsOf(sb: SupabaseClient, personIds: readonly number[]): Promise<Map<number, number[]>> {
  const out = new Map<number, number[]>();
  if (!personIds.length) return out;
  const rows = must(await sb.from('household_members').select('household_id, person_id, households!inner(system_key)').in('person_id', personIds as number[]).is('households.system_key', null)) as unknown as { household_id: number; person_id: number }[];
  for (const r of rows) out.set(r.person_id, [...(out.get(r.person_id) ?? []), r.household_id]);
  return out;
}

/** The scouts an adult may enrol: those in the pool who share a family household with them. */
export async function loadHouseholdPool(sb: SupabaseClient, adultPersonId: number): Promise<PoolScout[]> {
  const households = (await householdIdsOf(sb, [adultPersonId])).get(adultPersonId) ?? [];
  if (!households.length) return [];
  const members = must(await sb.from('household_members').select('person_id').in('household_id', households)) as { person_id: number }[];
  const ids = [...new Set(members.map((m) => m.person_id))].filter((id) => id !== adultPersonId);
  return loadPool(sb, ids);
}

/** Who a signed-in family member may act for: a scout for themself, an adult for their household's scouts. */
export async function loadFamilyPool(sb: SupabaseClient, viewer: { subjectKind: 'adult' | 'scout'; personId: number }): Promise<PoolScout[]> {
  return viewer.subjectKind === 'scout' ? loadPool(sb, [viewer.personId]) : loadHouseholdPool(sb, viewer.personId);
}

// ── taking part ───────────────────────────────────────────────────────────────────────────────────────────

export interface Participant {
  personId: number;
  status: ParticipantStatus;
  wishlist: string;
  avoid: string;
  needsBackupGift: boolean;
  joinedByPersonId: number | null;
}
type ParticipantRow = { person_id: number; status: ParticipantStatus; wishlist: string; avoid: string; needs_backup_gift: boolean; joined_by_person_id: number | null };
const PARTICIPANT_COLS = 'person_id, status, wishlist, avoid, needs_backup_gift, joined_by_person_id';
const toParticipant = (r: ParticipantRow): Participant => ({
  personId: r.person_id, status: r.status, wishlist: r.wishlist, avoid: r.avoid, needsBackupGift: r.needs_backup_gift, joinedByPersonId: r.joined_by_person_id
});

export async function loadParticipants(sb: SupabaseClient, exchangeId: number, personIds?: readonly number[]): Promise<Participant[]> {
  let q = sb.from('ss_participants').select(PARTICIPANT_COLS).eq('exchange_id', exchangeId);
  if (personIds) {
    if (!personIds.length) return [];
    q = q.in('person_id', personIds as number[]);
  }
  return (must(await q) as ParticipantRow[]).map(toParticipant);
}

/**
 * Join, or change a wishlist. The caller has already decided this person may act for this scout.
 *   not taking part (or withdrawn) → joins, only while joining is open
 *   taking part                    → the wishlist changes, until the exchange closes
 */
export async function saveParticipation(
  sb: SupabaseClient,
  e: Exchange,
  input: { scoutPersonId: number; byPersonId: number | null; wishlist: unknown; avoid: unknown; now?: Date; asLeader?: boolean }
): Promise<'joined' | 'updated'> {
  const wishlist = cleanText(input.wishlist, WISHLIST_MAX);
  const avoid = cleanText(input.avoid, AVOID_MAX);
  const [existing] = await loadParticipants(sb, e.id, [input.scoutPersonId]);
  const stamp = new Date().toISOString();
  if (existing?.status === 'dropped') refuse('This scout left the exchange after matches were revealed.');
  // A leader's Add never touches what a family wrote (a stale tab, a second click).
  if (existing?.status === 'active' && input.asLeader) refuse('That scout is already taking part.');
  if (existing?.status === 'active') {
    if (!wishlistIsEditable(e)) refuse('The exchange is not open.');
    must(await sb.from('ss_participants').update({ wishlist, avoid, updated_at: stamp }).eq('exchange_id', e.id).eq('person_id', input.scoutPersonId).eq('status', 'active'));
    return 'updated';
  }
  // A leader may add a scout until matches are revealed; a family only while joining is open.
  if (input.asLeader ? !rosterIsOpen(e) : !joinIsOpen(e, input.now ?? new Date())) refuse(input.asLeader ? 'Matches are revealed: nobody can be added now.' : 'Joining has closed. Ask a leader to add you.');
  if (!(await loadPool(sb, [input.scoutPersonId])).length) refuse('Only scouts and Webelos can take part.');
  mustRoster(await sb.from('ss_participants').upsert(
    { exchange_id: e.id, person_id: input.scoutPersonId, joined_by_person_id: input.byPersonId, wishlist, avoid, status: 'active', needs_backup_gift: false, updated_at: stamp },
    { onConflict: 'exchange_id,person_id' }
  ));
  return 'joined';
}

/** Leave before the draw. A family may while joining is open; a leader until matches are revealed. */
export async function withdraw(sb: SupabaseClient, e: Exchange, input: { scoutPersonId: number; now?: Date; asLeader?: boolean }): Promise<void> {
  if (input.asLeader ? !rosterIsOpen(e) : !joinIsOpen(e, input.now ?? new Date())) refuse(input.asLeader ? 'Matches are revealed: use "Dropped out" instead.' : 'Joining has closed. Ask a leader to take you off the list.');
  const rows = mustRoster(await sb.from('ss_participants').update({ status: 'withdrawn', updated_at: new Date().toISOString() })
    .eq('exchange_id', e.id).eq('person_id', input.scoutPersonId).eq('status', 'active').select('person_id')) as { person_id: number }[];
  if (!rows.length) refuse('This scout is not taking part.');
}

/** A scout leaves after matches are revealed: nobody is re-drawn, and the scout they had gets a backup gift. */
export async function dropAfterReveal(sb: SupabaseClient, e: Exchange, scoutPersonId: number): Promise<void> {
  const r = await sb.rpc('ss_drop_after_reveal', { p_exchange_id: e.id, p_person_id: scoutPersonId });
  if (r.error) {
    if (/SS_DROP_NOT_ALLOWED/.test(r.error.message)) refuse('Matches are not revealed yet: remove the scout from the list instead.');
    if (/SS_NOT_TAKING_PART/.test(r.error.message)) refuse('This scout is not taking part.');
    throw new Error(r.error.message);
  }
}

// ── what a family sees ────────────────────────────────────────────────────────────────────────────────────

export interface Match {
  /** "First L." */
  recipientName: string;
  wishlist: string;
  avoid: string;
  /** The scout they drew left after the reveal: the gift goes to the backup pile. */
  recipientLeft: boolean;
}

/**
 * One giver's match. Null until a leader has revealed the matches, whatever the caller asks. Callers pass only
 * a scout the signed-in family may act for, and never call this in View-as (proxy) mode.
 */
export async function loadMatch(sb: SupabaseClient, e: Exchange, giverPersonId: number): Promise<Match | null> {
  if (!matchesAreOut(e)) return null;
  const a = must(await sb.from('ss_assignments').select('recipient_person_id').eq('exchange_id', e.id).eq('giver_person_id', giverPersonId).maybeSingle()) as { recipient_person_id: number } | null;
  if (!a) return null;
  const [who] = await loadNames(sb, [a.recipient_person_id]);
  const [p] = await loadParticipants(sb, e.id, [a.recipient_person_id]);
  return { recipientName: who?.shortName ?? 'a scout', wishlist: p?.wishlist ?? '', avoid: p?.avoid ?? '', recipientLeft: p?.status !== 'active' };
}

export interface FamilyCard {
  scout: PoolScout;
  /** Null when the scout has not joined (or withdrew). */
  participant: Participant | null;
  canJoin: boolean;
  canEdit: boolean;
  canWithdraw: boolean;
  /** Set only after the reveal, and only when `withMatches` was asked for. */
  match: Match | null;
}

/**
 * A card per scout. `withMatches: false` is the View-as (proxy) read: status only, and ss_assignments is not
 * queried at all.
 */
export async function loadCards(sb: SupabaseClient, e: Exchange, scouts: readonly PoolScout[], o: { withMatches: boolean; now?: Date }): Promise<FamilyCard[]> {
  const now = o.now ?? new Date();
  const byPerson = new Map((await loadParticipants(sb, e.id, scouts.map((s) => s.personId))).map((p) => [p.personId, p]));
  const cards: FamilyCard[] = [];
  for (const scout of scouts) {
    const row = byPerson.get(scout.personId) ?? null;
    const taking = row?.status === 'active';
    cards.push({
      scout,
      participant: row && row.status !== 'withdrawn' ? row : null,
      canJoin: !taking && row?.status !== 'dropped' && joinIsOpen(e, now),
      canEdit: taking && wishlistIsEditable(e),
      canWithdraw: taking && joinIsOpen(e, now),
      match: o.withMatches && taking ? await loadMatch(sb, e, scout.personId) : null
    });
  }
  return cards;
}

// ── names ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface NamedPerson {
  personId: number;
  name: string;
  shortName: string;
}

/** Names for people who may no longer be in the pool (a scout who went inactive, the parent who enrolled one). */
export async function loadNames(sb: SupabaseClient, personIds: readonly number[]): Promise<NamedPerson[]> {
  const ids = [...new Set(personIds)];
  if (!ids.length) return [];
  const rows = must(await sb.from('people').select('id, first_name, last_name, nickname, display_name').in('id', ids)) as
    { id: number; first_name: string | null; last_name: string | null; nickname: string | null; display_name: string | null }[];
  return rows.map((p) => ({
    personId: p.id,
    name: p.display_name ?? '',
    shortName: publicScoutName({ first_name: p.first_name ?? '', last_name: p.last_name ?? '', nickname: p.nickname, display_name: p.display_name ?? '' })
  }));
}

// ── exclusions and the draw ───────────────────────────────────────────────────────────────────────────────

export type ExclusionReason = 'household' | 'manual' | 'last_year';
export interface Exclusion {
  a: number;
  b: number;
  reason: ExclusionReason;
}
const ordered = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a]);

export async function loadExclusions(sb: SupabaseClient, exchangeId: number): Promise<Exclusion[]> {
  const rows = must(await sb.from('ss_exclusions').select('person_a, person_b, reason').eq('exchange_id', exchangeId)) as { person_a: number; person_b: number; reason: ExclusionReason }[];
  return rows.map((r) => ({ a: r.person_a, b: r.person_b, reason: r.reason }));
}

/**
 * Pairs who are family, worked out fresh each time: they share a family household, share a parent or guardian
 * (half-siblings in two homes), or are recorded as siblings. Only pairs among `personIds`.
 */
export async function familyPairs(sb: SupabaseClient, personIds: readonly number[]): Promise<Array<[number, number]>> {
  const ids = [...new Set(personIds)];
  if (ids.length < 2) return [];
  const taking = new Set(ids);
  const groups = new Map<string, number[]>();
  const add = (key: string, id: number) => groups.set(key, [...(groups.get(key) ?? []), id]);

  for (const [personId, households] of await householdIdsOf(sb, ids)) for (const h of households) add(`h${h}`, personId);
  const parents = must(await sb.from('relationships').select('person_id, related_person_id').in('type', ['parent_of', 'guardian_of']).in('related_person_id', ids)) as { person_id: number; related_person_id: number }[];
  for (const r of parents) add(`p${r.person_id}`, r.related_person_id);

  const pairs = new Map<string, [number, number]>();
  const put = (x: number, y: number) => {
    if (x === y || !taking.has(x) || !taking.has(y)) return;
    const p = ordered(x, y);
    pairs.set(p.join('-'), p);
  };
  for (const members of groups.values()) for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) put(members[i], members[j]);
  const siblings = must(await sb.from('relationships').select('person_id, related_person_id').eq('type', 'sibling_of').in('person_id', ids)) as { person_id: number; related_person_id: number }[];
  for (const r of siblings) put(r.person_id, r.related_person_id);
  return [...pairs.values()];
}

/** A leader keeps two scouts apart (before the reveal). A draw already made is cleared. */
export async function addManualExclusion(sb: SupabaseClient, e: Exchange, x: number, y: number): Promise<void> {
  if (!rosterIsOpen(e)) refuse('Matches are revealed: exclusions can no longer change.');
  if (x === y) refuse('Pick two different scouts.');
  const [a, b] = ordered(x, y);
  must(await sb.from('ss_exclusions').upsert({ exchange_id: e.id, person_a: a, person_b: b, reason: 'manual' }, { onConflict: 'exchange_id,person_a,person_b', ignoreDuplicates: true }));
}

export async function removeManualExclusion(sb: SupabaseClient, e: Exchange, x: number, y: number): Promise<void> {
  if (!rosterIsOpen(e)) refuse('Matches are revealed: exclusions can no longer change.');
  const [a, b] = ordered(x, y);
  must(await sb.from('ss_exclusions').delete().eq('exchange_id', e.id).eq('person_a', a).eq('person_b', b).eq('reason', 'manual'));
}

export type DrawOutcome =
  | { ok: true; participants: number; exclusions: number }
  | { ok: false; reason: 'too_few'; participants: number }
  | { ok: false; reason: 'impossible'; stuck: string[] };

/**
 * Draw (or draw again, before the reveal). Family pairs are worked out now and stored with the draw; the loop
 * is checked again inside the database. Returns counts, never who has whom.
 */
export async function runDraw(sb: SupabaseClient, e: Exchange, actorPersonId: number | null): Promise<DrawOutcome> {
  if (e.status !== 'open' && e.status !== 'drawn') refuse(e.status === 'draft' ? 'Open joining first.' : 'Matches are revealed: there is no drawing again.');
  const ids = (await loadParticipants(sb, e.id)).filter((p) => p.status === 'active').map((p) => p.personId);
  const household = await familyPairs(sb, ids);
  const kept = (await loadExclusions(sb, e.id)).filter((x) => x.reason !== 'household').map((x) => [x.a, x.b] as [number, number]);
  const result = drawLoop({ participants: ids, exclusions: [...household, ...kept] });
  if (!result.ok) {
    if (result.reason === 'too_few') return { ok: false, reason: 'too_few', participants: ids.length };
    const names = new Map((await loadNames(sb, result.stuck)).map((n) => [n.personId, n.name]));
    return { ok: false, reason: 'impossible', stuck: result.stuck.map((id) => names.get(id) ?? `person ${id}`) };
  }
  const r = await sb.rpc('ss_draw', { p_exchange_id: e.id, p_pairs: result.pairs, p_household: household, p_actor_person_id: actorPersonId });
  if (r.error) {
    if (/SS_DRAW_NOT_ALLOWED/.test(r.error.message)) refuse('The exchange changed while drawing. Reload and look again.');
    if (/SS_DRAW_MISMATCH|SS_TOO_FEW/.test(r.error.message)) refuse('Someone joined or left while drawing. Draw again.');
    throw new Error(r.error.message);
  }
  const all = new Set([...household, ...kept].map((p) => ordered(p[0], p[1]).join('-')));
  return { ok: true, participants: ids.length, exclusions: all.size };
}

// ── break-glass ───────────────────────────────────────────────────────────────────────────────────────────

export interface ShownMatch {
  giver: string;
  recipient: string;
}

/**
 * The full list of matches, for a leader with a reason. The database writes the audit row in the same
 * transaction as the read (ss_show_matches), so there is no list without a record of who asked and why.
 */
export async function showMatches(sb: SupabaseClient, e: Exchange, actor: { personId: number | null; label: string }, reason: string): Promise<ShownMatch[]> {
  const why = reason.trim();
  if (why.length < REASON_MIN) refuse('Say why you need to see the matches.');
  const r = await sb.rpc('ss_show_matches', { p_exchange_id: e.id, p_actor_person_id: actor.personId, p_actor_label: actor.label, p_reason: why });
  if (r.error) throw new Error(r.error.message);
  const rows = (r.data ?? []) as { giver_person_id: number; recipient_person_id: number }[];
  const names = new Map((await loadNames(sb, rows.flatMap((x) => [x.giver_person_id, x.recipient_person_id]))).map((n) => [n.personId, n.name]));
  return rows
    .map((x) => ({ giver: names.get(x.giver_person_id) ?? `person ${x.giver_person_id}`, recipient: names.get(x.recipient_person_id) ?? `person ${x.recipient_person_id}` }))
    .sort((a, b) => a.giver.localeCompare(b.giver));
}

// ── a past season ─────────────────────────────────────────────────────────────────────────────────────────

/** Closed exchanges, newest first: the Past seasons tab. Settings only, never a match. */
export async function loadClosedExchanges(sb: SupabaseClient): Promise<Exchange[]> {
  const rows = must(await sb.from('ss_exchanges').select(EXCHANGE_COLS).eq('status', 'closed').order('id', { ascending: false })) as ExchangeRow[];
  return rows.map(toExchange);
}

/** The reason the audit row carries when a leader opens a closed season. */
export const PAST_SEASON_REASON = 'Looked back at a closed season';

export interface PastMatch {
  giver: NamedPerson;
  recipient: NamedPerson;
  /** What the recipient asked for, as it stood at close. */
  wishlist: string;
  avoid: string;
  /** The giver dropped out after the reveal: their recipient got a backup gift. */
  giverDropped: boolean;
}

export interface PastSeason {
  exchange: Exchange;
  party: Party | null;
  matches: PastMatch[];
}

/**
 * Who gave to whom in a closed exchange (Patrick, 2026-12-06: matches are kept at close and are not confidential
 * after the party). Still read through ss_show_matches, so every look leaves an audit row; the reason is fixed
 * because the season is over. Refused for an exchange that is not closed: the current one keeps break-glass.
 */
export async function loadPastSeason(sb: SupabaseClient, e: Exchange, actor: { personId: number | null; label: string }): Promise<PastSeason> {
  if (e.status !== 'closed') refuse('This exchange is not closed: its matches stay behind Show matches.');
  const r = await sb.rpc('ss_show_matches', { p_exchange_id: e.id, p_actor_person_id: actor.personId, p_actor_label: actor.label, p_reason: PAST_SEASON_REASON });
  if (r.error) throw new Error(r.error.message);
  const pairs = (r.data ?? []) as { giver_person_id: number; recipient_person_id: number }[];
  const ids = pairs.flatMap((p) => [p.giver_person_id, p.recipient_person_id]);
  const [names, participants, party] = await Promise.all([loadNames(sb, ids), loadParticipants(sb, e.id, ids), loadParty(sb, e.postId)]);
  const byName = new Map(names.map((n) => [n.personId, n]));
  const byPart = new Map(participants.map((p) => [p.personId, p]));
  const named = (id: number): NamedPerson => byName.get(id) ?? { personId: id, name: `person ${id}`, shortName: `person ${id}` };
  const matches = pairs
    .map((p) => ({
      giver: named(p.giver_person_id),
      recipient: named(p.recipient_person_id),
      wishlist: byPart.get(p.recipient_person_id)?.wishlist ?? '',
      avoid: byPart.get(p.recipient_person_id)?.avoid ?? '',
      giverDropped: byPart.get(p.giver_person_id)?.status === 'dropped'
    }))
    .sort((a, b) => a.giver.name.localeCompare(b.giver.name));
  return { exchange: e, party, matches };
}

// ── the leader's screen ───────────────────────────────────────────────────────────────────────────────────

export interface AdminRow {
  scout: NamedPerson;
  status: ParticipantStatus;
  joinedBy: string | null;
  wishlist: string;
  avoid: string;
  needsBackupGift: boolean;
}

export interface AdminView {
  exchange: Exchange;
  party: Party | null;
  /** Everyone who has a row, taking part first. Wishlists are here so a leader can read what youth wrote; matches are not. */
  rows: AdminRow[];
  /** Scouts in the pool who are not taking part: who a leader can add. */
  notJoined: PoolScout[];
  counts: { pool: number; joined: number; wishlists: number; needBackup: number };
  manualExclusions: { a: NamedPerson; b: NamedPerson }[];
  /** Family pairs among those taking part right now (the draw recomputes them). */
  familyPairs: number;
}

export async function loadAdminView(sb: SupabaseClient, e: Exchange): Promise<AdminView> {
  const [pool, participants, exclusions, party] = await Promise.all([loadPool(sb), loadParticipants(sb, e.id), loadExclusions(sb, e.id), loadParty(sb, e.postId)]);
  const manual = exclusions.filter((x) => x.reason === 'manual');
  const names = new Map((await loadNames(sb, [
    ...participants.map((p) => p.personId),
    ...participants.map((p) => p.joinedByPersonId).filter((v): v is number => v != null),
    ...manual.flatMap((x) => [x.a, x.b])
  ])).map((n) => [n.personId, n]));
  const named = (id: number): NamedPerson => names.get(id) ?? { personId: id, name: `person ${id}`, shortName: `person ${id}` };
  const order: Record<ParticipantStatus, number> = { active: 0, dropped: 1, withdrawn: 2 };
  const rows = participants
    .map((p) => ({
      scout: named(p.personId), status: p.status, wishlist: p.wishlist, avoid: p.avoid, needsBackupGift: p.needsBackupGift,
      joinedBy: p.joinedByPersonId == null ? null : p.joinedByPersonId === p.personId ? 'themself' : named(p.joinedByPersonId).name
    }))
    .sort((a, b) => order[a.status] - order[b.status] || a.scout.name.localeCompare(b.scout.name));
  const active = participants.filter((p) => p.status === 'active');
  const taking = new Set(active.map((p) => p.personId));
  return {
    exchange: e,
    party,
    rows,
    notJoined: pool.filter((s) => !taking.has(s.personId) && participants.find((p) => p.personId === s.personId)?.status !== 'dropped'),
    counts: { pool: pool.length, joined: active.length, wishlists: active.filter((p) => p.wishlist.trim()).length, needBackup: active.filter((p) => p.needsBackupGift).length },
    manualExclusions: manual.map((x) => ({ a: named(x.a), b: named(x.b) })),
    familyPairs: (await familyPairs(sb, [...taking])).length
  };
}
