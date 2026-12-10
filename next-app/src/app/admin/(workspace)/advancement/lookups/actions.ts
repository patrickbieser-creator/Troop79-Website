'use server';

import { revalidatePath, updateTag } from 'next/cache';
import { requireCapability } from '@/lib/require-capability';
import { createAdminClient } from '@/lib/supabase/server';
import { SUFFIX_MAX, writePersonDemographics } from '@/lib/write-person-demographics';
import { recordAudit, type AuditDetail } from '@/lib/audit';
import { auditLedgerBulk } from '@/lib/ledger-audit';
import { gradeFromGradYear, gradeLabel, SWIM_CLASS_LABEL } from '@/lib/demographics';
import type { LedgerKind } from '@/lib/supabase/types';

import { cascadeLibraryReqRename } from '@/lib/library-data';
import {
  CATEGORY_TEMPLATES,
  FALLBACK_CATEGORY_TEMPLATE,
  type CategoryTemplate
} from '@/lib/calendar-categories';
import { ARTICLE_TOKENS, isValidTokenValue } from '@/lib/article-tokens';
import { SITE_TEXT_KEYS } from '@/lib/site-text';
import { PAY_TO_KEYS } from '@/lib/event-pay/options';
import { SEO_KEYS } from '@/lib/seo';
import { saveTeachingSkills, undoTeachingSkillChange, markTeachingSkillChangeReviewed } from '@/lib/teaching-skills';
import { parseTeachMinutes } from '@/lib/meeting-board-picklist';
import { normalizeClassCodes } from '@/lib/requirement-class';
import { expireMeetingCategories, expirePeopleLists } from '@/lib/people-lists';
import { suggestInitials } from '@/lib/sign-off-initials';
import { schoolNameById } from '@/lib/schools';
import { loadHouseholdAdults } from '@/lib/household-adults';
import { readHouseholdLinks } from '@/lib/household-links';

/** The event-tab kinds an event can be classified as — Day Outing/Fundraiser
 *  have no natural quantity of their own, Camping/Hiking are implied by
 *  Nights/Miles but still get a stored default so the Type never needs
 *  re-picking for a recurring event. */
const VALID_EVENT_KINDS: ReadonlySet<LedgerKind> = new Set<LedgerKind>([
  'camping_nights',
  'hiking_miles',
  'day_outing',
  'fundraiser'
]);

/**
 * Lookups & Admin write paths. Same pattern as the ledger actions: leader
 * session cookie gates the route, mutations use the service-role client. RLS
 * tightening (Phase 4) will move enforcement to the DB.
 */

interface Result {
  ok: boolean;
  error?: string;
}

interface ScoutDemoFields {
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  phone: string | null;
  email: string | null;
  health_form_date: string | null;
  birthdate: string | null;
  /** Freeform: allergies/medical/special needs. Shared by scouts and leaders,
   *  same as every other field readDemoFields returns (D-014 supersede). */
  things_we_should_know: string | null;
}

/** A person, or a non-person source such as Summer Camp by its leader code (the DB trigger checks it is one). */
type CounselorInput = { person_id: number } | { leader_code: string };

function readDemoFields(formData: FormData): ScoutDemoFields {
  const str = (k: string) => {
    const v = String(formData.get(k) ?? '').trim();
    return v === '' ? null : v;
  };
  return {
    address_line1: str('address_line1'),
    address_line2: str('address_line2'),
    city: str('city'),
    state: str('state'),
    zip: str('zip'),
    phone: str('phone'),
    email: str('email'),
    health_form_date: str('health_form_date'),
    birthdate: str('birthdate'),
    things_we_should_know: str('things_we_should_know')
  };
}

function schoolIdOf(raw: string | null): number | null {
  const n = Number(raw);
  return raw && Number.isInteger(n) && n > 0 ? n : null;
}

/** Scout-only demographics (Scoutbook parity, 2026-07-13). */
function readScoutExtras(formData: FormData) {
  const str = (k: string) => {
    const v = String(formData.get(k) ?? '').trim();
    return v === '' ? null : v;
  };
  const gradYearRaw = str('graduation_year');
  const jl = str('junior_leader_override');
  return {
    gender: str('gender'),
    // schools.id from the school picker; blank = no school. scouts.school (text) is retired.
    school_id: schoolIdOf(str('school_id')),
    graduation_year: gradYearRaw ? Number(gradYearRaw) : null,
    swim_class: str('swim_class'),
    // Junior Leader override for event sign-ups (Plans/Participant-
    // Classification.md): 'yes' | 'no' | null (auto, grades 9–12).
    junior_leader_override: jl === 'yes' || jl === 'no' ? jl : null
  };
}

/** The record page's per-section scout inputs (Person Editor Rethink,
 *  Phase 2) — see updateScoutIdentity / updateScoutFields below. Declared up
 *  here, away from updateScout, because tests/scout-people-demographics
 *  .test.ts scans updateScout's source up to the next exported function for
 *  demographic keys written outside writePersonDemographics(). */
export interface ScoutIdentityInput {
  first_name: string;
  last_name: string;
  /** What the scout goes by; blank = none. Optional so older callers keep working. */
  nickname?: string;
  /** "Jr.", "Sr.", "III"; blank = none. Absent = leave the stored suffix alone. */
  suffix?: string;
  patrol: string;
  bsa_member_id: string;
}

export interface ScoutFieldsInput {
  /** schools.id; null = no school. */
  school_id?: number | null;
  graduation_year?: number | null;
  swim_class?: string | null;
  junior_leader_override?: 'yes' | 'no' | null;
}

const SWIM_CLASSES = new Set(['swimmer', 'beginner', 'nonswimmer']);

function gradeValue(gradYear: number | null): string {
  if (gradYear == null) return '—';
  return `${gradeLabel(gradeFromGradYear(gradYear))} · class of ${gradYear}`;
}

function jlValue(v: string | null): string {
  return v === 'yes' ? 'Yes (override)' : v === 'no' ? 'No (override)' : 'Derived from grade';
}

function readCounselors(formData: FormData): CounselorInput[] {
  const raw = String(formData.get('counselors') ?? '[]');
  try {
    const arr = JSON.parse(raw) as { person_id?: unknown; leader_code?: unknown }[];
    if (!Array.isArray(arr)) return [];
    // One row per person or source: a repeat would fail the unique key and, after the wipe, lose them all.
    const seen = new Set<string>();
    const out: CounselorInput[] = [];
    for (const c of arr) {
      if (!c) continue;
      const pid = c.person_id;
      const code = typeof c.leader_code === 'string' ? c.leader_code.trim() : '';
      const item: CounselorInput | null = typeof pid === 'number' && Number.isInteger(pid) && pid > 0 ? { person_id: pid } : code ? { leader_code: code } : null;
      if (!item) continue;
      const key = 'person_id' in item ? `p:${item.person_id}` : `c:${item.leader_code}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  } catch {
    return [];
  }
}

interface ReqInput {
  id?: number;
  originalCode?: string;
  code: string;
  label: string;
  complete_rule: 'all' | 'any' | 'n-of';
  complete_n: number | null;
  children: ReqInput[];
}

function readReqTree(formData: FormData): ReqInput[] | null {
  const raw = formData.get('reqTree');
  if (raw === null) return null; // tree not submitted — don't touch
  try {
    const arr = JSON.parse(String(raw)) as ReqInput[];
    if (!Array.isArray(arr)) return null;
    return arr;
  } catch {
    return null;
  }
}

function revalidateAll() {
  revalidatePath('/admin/advancement/lookups');
  // Scout/adult management moved to the Roster in v1.12 — without this, an
  // edit made there redirects back to a cached, stale table.
  revalidatePath('/admin/advancement/roster');
  revalidatePath('/admin');
  revalidatePath('/admin/advancement/ledger');
  revalidatePath('/admin/advancement/fast-entry');
  revalidatePath('/advancement');
}

// ── Scouts ────────────────────────────────────────────────────────────────
//
// Contact/demographic fields (address, phone, email, birthdate, gender, BSA
// member id, health form date, things-we-should-know) live on `people`, via
// the scout's `person_id` link — `scouts` keeps only patrol/rank/school-shaped
// facts (Plans/Retire-Roster-Contact-Columns.md). writePersonDemographics()
// is the one writer, shared with the adult editor
// (roster/person-actions.ts's updatePersonDemographics).
//
// createLeader/updateLeader/deleteLeader were removed here (2026-08-26,
// same change): the leader edit form that called them was retired
// 2026-08-17 (adults are edited on the people spine from the Roster's
// PersonEditor instead — see change-request-actions.ts / person-actions.ts),
// and grep found zero remaining callers.

export async function createScout(formData: FormData): Promise<Result> {
  // The planner caches the roster and teacher pool (lib/people-lists); expired when this action ends.
  expirePeopleLists();
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const id = String(formData.get('id') ?? '').trim();
  const firstName = String(formData.get('first_name') ?? '').trim();
  const lastName = String(formData.get('last_name') ?? '').trim();
  const patrol = String(formData.get('patrol') ?? '').trim() || null;
  // current_rank is intentionally not read from the form — it's computed
  // from rank_award ledger entries via trigger (see the insert below).
  const bsaMemberId = String(formData.get('bsa_member_id') ?? '').trim() || null;
  // A Webelos (Plans/Webelos-On-The-Roster.md) is created inactive with no reason: not yet a scout.
  const isWebelos = formData.get('is_webelos') === 'true';
  const active = !isWebelos && (formData.get('active') === 'on' || formData.get('active') === 'true');
  const inactiveReasonRaw = String(formData.get('inactive_reason') ?? '').trim();
  const VALID_REASONS = new Set(['dropped_out', 'transferred', 'moved_away', 'aged_out', 'other']);
  const inactiveReason = active || isWebelos ? null : (inactiveReasonRaw || null);
  if (!active && !isWebelos && !inactiveReason) {
    return { ok: false, error: 'A reason is required when marking the scout inactive.' };
  }
  if (inactiveReason && !VALID_REASONS.has(inactiveReason)) {
    return { ok: false, error: `Invalid inactive reason: ${inactiveReason}` };
  }

  if (!id) return { ok: false, error: 'Scout ID is required' };
  if (!firstName || !lastName) {
    return { ok: false, error: 'First name and last name are required' };
  }

  const supabase = createAdminClient();
  const demo = readDemoFields(formData);
  const extras = readScoutExtras(formData);

  // The household, and how each adult in it who is not already a parent there relates to the new youth: answered
  // before anything is created (lib/household-adults). Parents of a scout already in the household are linked by
  // the database when the membership lands.
  const householdRaw = String(formData.get('household_id') ?? '').trim();
  const householdId = householdRaw ? Number(householdRaw) : null;
  if (householdId !== null && !Number.isInteger(householdId)) return { ok: false, error: 'Pick a household from the list.' };
  const householdAdults = householdId !== null ? ((await loadHouseholdAdults(supabase, [householdId])).get(householdId) ?? []) : [];
  const toAsk = householdAdults.filter((a) => !a.carer);
  const links = readHouseholdLinks((key) => formData.get(key), toAsk, (name) => `Say how ${name} is related to ${firstName}.`);
  if (!links.ok) return links;

  // No trigger creates a scout's person row — the spine was backfilled once
  // (20260720100000) and nothing has created one since, so this is the front
  // door: every new scout gets a `people` row before the `scouts` row that
  // points at it.
  const { data: person, error: personErr } = await supabase
    .from('people')
    .insert({
      first_name: firstName,
      last_name: lastName,
      display_name: `${firstName} ${lastName}`,
      active: true
    })
    .select('id')
    .single();
  if (personErr || !person) {
    return {
      ok: false,
      error: `Could not create the linked person record: ${personErr?.message ?? 'unknown error'}`
    };
  }
  const personId = (person as { id: number }).id;

  const { error } = await supabase.from('scouts').insert({
    id,
    first_name: firstName,
    last_name: lastName,
    display_name: `${firstName} ${lastName}`,
    patrol,
    current_rank: null, // computed from rank_award ledger entries via trigger
    active,
    inactive_reason: inactiveReason,
    is_webelos: isWebelos,
    person_id: personId,
    school_id: extras.school_id,
    graduation_year: extras.graduation_year,
    swim_class: extras.swim_class,
    junior_leader_override: extras.junior_leader_override
  });
  if (error) {
    // Nothing points at the person row yet — clean it up rather than leave
    // an orphan behind a failed scout create.
    await supabase.from('people').delete().eq('id', personId);
    return { ok: false, error: error.message };
  }

  const demoWrite = await writePersonDemographics(supabase, personId, {
    primary_email: demo.email,
    primary_phone: demo.phone,
    address_line1: demo.address_line1,
    address_line2: demo.address_line2,
    city: demo.city,
    state: demo.state,
    zip: demo.zip,
    birthdate: demo.birthdate,
    gender: extras.gender,
    bsa_member_id: bsaMemberId,
    health_form_date: demo.health_form_date,
    things_we_should_know: demo.things_we_should_know
  });
  if (demoWrite.error) {
    return { ok: false, error: `Scout created, but demographics failed to save: ${demoWrite.error}` };
  }

  // Household, then the links: best-effort follow-ups like createPerson's, since the scout already exists.
  if (householdId !== null) {
    const { error: hhErr } = await supabase.from('household_members').insert({ household_id: householdId, person_id: personId });
    if (hhErr) {
      revalidateAll();
      return { ok: false, error: `Scout created, but the household did not stick: ${hhErr.message}` };
    }
    await recordAudit({
      area: 'roster',
      action: 'update',
      entityType: 'household_membership',
      entityId: personId,
      summary: `Set household for person ${personId} to household ${householdId}`
    });
    if (links.links.length > 0) {
      const { error: relErr } = await supabase
        .from('relationships')
        .insert(links.links.map((l) => ({ person_id: l.personId, related_person_id: personId, type: l.type, is_guardian: false })));
      if (relErr) {
        revalidateAll();
        return { ok: false, error: `Scout created, but the parent links did not stick: ${relErr.message}` };
      }
      const adultName = new Map(toAsk.map((a) => [a.personId, a.name]));
      for (const l of links.links) {
        const phrase = l.type === 'parent_of' ? 'Parent of' : 'Guardian of';
        await recordAudit({
          area: 'roster',
          action: 'create',
          entityType: 'relationship',
          entityId: l.personId,
          subjects: [personId],
          summary: `Recorded relationship: ${adultName.get(l.personId) ?? `person ${l.personId}`} ${phrase} ${firstName} ${lastName}`,
          details: [{ field: `${phrase} ${firstName} ${lastName}`, from: 'not linked', to: 'linked' }]
        });
      }
    }
  }

  revalidateAll();
  return { ok: true };
}

export async function updateScout(formData: FormData): Promise<Result> {
  // The planner caches the roster and teacher pool (lib/people-lists); expired when this action ends.
  expirePeopleLists();
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const id = String(formData.get('id') ?? '').trim();
  if (!id) return { ok: false, error: 'Scout ID is required' };
  const firstName = String(formData.get('first_name') ?? '').trim();
  const lastName = String(formData.get('last_name') ?? '').trim();
  const patrol = String(formData.get('patrol') ?? '').trim() || null;
  const bsaMemberId = String(formData.get('bsa_member_id') ?? '').trim() || null;
  const active = formData.get('active') === 'on' || formData.get('active') === 'true';
  const inactiveReasonRaw = String(formData.get('inactive_reason') ?? '').trim();
  const VALID_REASONS = new Set(['dropped_out', 'transferred', 'moved_away', 'aged_out', 'other']);
  const inactiveReason = active ? null : (inactiveReasonRaw || null);
  if (!active && !inactiveReason) {
    return { ok: false, error: 'A reason is required when marking the scout inactive.' };
  }
  if (inactiveReason && !VALID_REASONS.has(inactiveReason)) {
    return { ok: false, error: `Invalid inactive reason: ${inactiveReason}` };
  }

  if (!firstName || !lastName) {
    return { ok: false, error: 'First name and last name are required' };
  }

  const supabase = createAdminClient();
  const demo = readDemoFields(formData);
  const extras = readScoutExtras(formData);

  const { data: existing, error: fetchErr } = await supabase
    .from('scouts')
    .select('person_id')
    .eq('id', id)
    .maybeSingle();
  if (fetchErr) return { ok: false, error: fetchErr.message };
  let personId = (existing as { person_id: number | null } | null)?.person_id ?? null;

  const { error } = await supabase
    .from('scouts')
    .update({
      first_name: firstName,
      last_name: lastName,
      display_name: `${firstName} ${lastName}`,
      patrol,
      // current_rank intentionally NOT updated here — the rank trigger keeps
      // it in sync with rank_award ledger rows.
      active,
      inactive_reason: inactiveReason,
      school_id: extras.school_id,
      graduation_year: extras.graduation_year,
      swim_class: extras.swim_class,
      junior_leader_override: extras.junior_leader_override
    })
    .eq('id', id);
  if (error) return { ok: false, error: error.message };

  // Defensive: every scout created through createScout above has a linked
  // person, but an older row might not. Create one rather than silently
  // dropping the demographics this save is trying to record.
  if (personId == null) {
    const { data: created, error: createErr } = await supabase
      .from('people')
      .insert({
        first_name: firstName,
        last_name: lastName,
        display_name: `${firstName} ${lastName}`,
        active: true
      })
      .select('id')
      .single();
    if (createErr || !created) {
      return {
        ok: false,
        error: `Scout saved, but could not link a person record: ${createErr?.message ?? 'unknown error'}`
      };
    }
    personId = (created as { id: number }).id;
    const { error: linkErr } = await supabase.from('scouts').update({ person_id: personId }).eq('id', id);
    if (linkErr) return { ok: false, error: `Scout saved, but could not link the new person record: ${linkErr.message}` };
  }

  const demoWrite = await writePersonDemographics(supabase, personId, {
    first_name: firstName,
    last_name: lastName,
    display_name: `${firstName} ${lastName}`,
    primary_email: demo.email,
    primary_phone: demo.phone,
    address_line1: demo.address_line1,
    address_line2: demo.address_line2,
    city: demo.city,
    state: demo.state,
    zip: demo.zip,
    birthdate: demo.birthdate,
    gender: extras.gender,
    bsa_member_id: bsaMemberId,
    health_form_date: demo.health_form_date,
    things_we_should_know: demo.things_we_should_know
  });
  if (demoWrite.error) {
    return { ok: false, error: `Scout saved, but demographics failed to save: ${demoWrite.error}` };
  }

  revalidateAll();
  return { ok: true };
}

// ── Scout record page: per-section writes (Person Editor Rethink, Phase 2) ─
//
// updateScout above saves the whole dialog at once. The record page
// (roster/[personId]) edits one section at a time, and a section's Save must
// send ONLY its own fields, so the whole-form action is split by section:
//
//   updateScoutIdentity  Identity — name, patrol (scouts) + name, BSA id (people)
//   updateScoutFields    Details  — school, grade, swim class, JL override (scouts only;
//                        birthdate/gender/health/notes go through updatePersonDemographics)
//
// Same capability gate and revalidation fan-out as updateScout; each reads
// the row before writing so its audit row carries the field-level from→to
// in `details` (values never reach the summary — D-257). updateScout itself
// stays until the old dialog editor retires (Phase 6).

export async function updateScoutIdentity(scoutId: string, input: ScoutIdentityInput): Promise<Result> {
  // The planner caches the roster and teacher pool (lib/people-lists); expired when this action ends.
  expirePeopleLists();
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const id = scoutId.trim();
  if (!id) return { ok: false, error: 'Scout ID is required' };
  const firstName = input.first_name.trim();
  const lastName = input.last_name.trim();
  if (!firstName || !lastName) {
    return { ok: false, error: 'First and last name are required.' };
  }
  const patrol = input.patrol.trim() || null;
  const bsaMemberId = input.bsa_member_id.trim() || null;
  const nickname = input.nickname?.trim() || null;
  const suffixSent = input.suffix !== undefined;
  const suffix = input.suffix?.trim() || null;
  if (suffix && suffix.length > SUFFIX_MAX) {
    return { ok: false, error: `A suffix is at most ${SUFFIX_MAX} characters (Jr., Sr., III).` };
  }

  const supabase = createAdminClient();
  const { data: existing, error: fetchErr } = await supabase
    .from('scouts')
    .select('first_name, last_name, patrol, person_id')
    .eq('id', id)
    .maybeSingle();
  if (fetchErr) return { ok: false, error: fetchErr.message };
  if (!existing) return { ok: false, error: 'Scout not found' };
  const was = existing as { first_name: string; last_name: string; patrol: string | null; person_id: number | null };
  if (was.person_id == null) {
    return { ok: false, error: 'This scout has no linked person record — save them from the roster dialog once first.' };
  }
  const { data: personRow } = await supabase
    .from('people')
    .select('bsa_member_id, nickname, suffix')
    .eq('id', was.person_id)
    .maybeSingle();
  const wasPerson = personRow as { bsa_member_id: string | null; nickname: string | null; suffix: string | null } | null;
  const wasBsa = wasPerson?.bsa_member_id ?? null;
  const wasNickname = wasPerson?.nickname ?? null;
  const wasSuffix = wasPerson?.suffix ?? null;
  const nextSuffix = suffixSent ? suffix : wasSuffix;

  // Matches what the people trigger derives (nickname-or-first + last + suffix); the scouts mirror follows people anyway.
  const displayName = [nickname ?? firstName, lastName, nextSuffix].filter(Boolean).join(' ');
  const { error } = await supabase
    .from('scouts')
    .update({ first_name: firstName, last_name: lastName, display_name: displayName, patrol })
    .eq('id', id);
  if (error) return { ok: false, error: error.message };

  const demoWrite = await writePersonDemographics(supabase, was.person_id, {
    first_name: firstName,
    last_name: lastName,
    nickname,
    ...(suffixSent ? { suffix } : {}),
    display_name: displayName,
    bsa_member_id: bsaMemberId
  });
  if (demoWrite.error) {
    return { ok: false, error: `Scout saved, but the person record failed to save: ${demoWrite.error}` };
  }

  const blank = (v: string | null) => v ?? '—';
  const details: AuditDetail[] = [];
  if (was.first_name !== firstName) details.push({ field: 'First name', from: was.first_name, to: firstName });
  if (was.last_name !== lastName) details.push({ field: 'Last name', from: was.last_name, to: lastName });
  if ((was.patrol ?? null) !== patrol) details.push({ field: 'Patrol', from: blank(was.patrol), to: blank(patrol) });
  if (wasSuffix !== nextSuffix) details.push({ field: 'Suffix', from: blank(wasSuffix), to: blank(nextSuffix) });
  if (wasNickname !== nickname) details.push({ field: 'Nickname', from: blank(wasNickname), to: blank(nickname) });
  if (wasBsa !== bsaMemberId) details.push({ field: 'BSA member ID', from: blank(wasBsa), to: blank(bsaMemberId) });

  await recordAudit({
    area: 'roster',
    action: 'update',
    entityType: 'scout',
    entityId: id,
    summary: `Updated scout ${id}'s identity — ${details.map((d) => d.field).join(', ') || 'no field changed'}`,
    details
  });

  revalidateAll();
  return { ok: true };
}

export async function updateScoutFields(scoutId: string, input: ScoutFieldsInput): Promise<Result> {
  // The planner caches the roster and teacher pool (lib/people-lists); expired when this action ends.
  expirePeopleLists();
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const id = scoutId.trim();
  if (!id) return { ok: false, error: 'Scout ID is required' };

  // Only the keys present are written — an absent key leaves the column alone.
  const patch: Record<string, unknown> = {};
  if ('school_id' in input) {
    const sid = input.school_id ?? null;
    if (sid != null && (!Number.isInteger(sid) || sid <= 0)) return { ok: false, error: `Invalid school: ${sid}` };
    patch.school_id = sid;
  }
  if ('graduation_year' in input) {
    const y = input.graduation_year;
    if (y != null && (!Number.isInteger(y) || y < 1900 || y > 2200)) {
      return { ok: false, error: `Invalid graduation year: ${y}` };
    }
    patch.graduation_year = y ?? null;
  }
  if ('swim_class' in input) {
    const s = input.swim_class?.trim() || null;
    if (s && !SWIM_CLASSES.has(s)) return { ok: false, error: `Invalid swim class: ${s}` };
    patch.swim_class = s;
  }
  if ('junior_leader_override' in input) {
    const jl = input.junior_leader_override;
    patch.junior_leader_override = jl === 'yes' || jl === 'no' ? jl : null;
  }
  const keys = Object.keys(patch);
  if (keys.length === 0) return { ok: true };

  const supabase = createAdminClient();
  const { data: existing, error: fetchErr } = await supabase
    .from('scouts')
    .select(keys.join(', '))
    .eq('id', id)
    .maybeSingle();
  if (fetchErr) return { ok: false, error: fetchErr.message };
  if (!existing) return { ok: false, error: 'Scout not found' };
  const was = existing as unknown as Record<string, unknown>;

  const { error } = await supabase.from('scouts').update(patch).eq('id', id);
  if (error) return { ok: false, error: error.message };

  const details: AuditDetail[] = [];
  for (const k of keys) {
    if ((was[k] ?? null) === (patch[k] ?? null)) continue;
    if (k === 'school_id') {
      const [from, to] = await Promise.all([
        schoolNameById(supabase, (was[k] as number | null) ?? null),
        schoolNameById(supabase, (patch[k] as number | null) ?? null)
      ]);
      details.push({ field: 'School', from: from ?? '—', to: to ?? '—' });
    } else if (k === 'graduation_year') {
      details.push({ field: 'Grade', from: gradeValue(was[k] as number | null), to: gradeValue(patch[k] as number | null) });
    } else if (k === 'swim_class') {
      const label = (v: unknown) => (v ? (SWIM_CLASS_LABEL[String(v)] ?? String(v)) : '—');
      details.push({ field: 'Swim class', from: label(was[k]), to: label(patch[k]) });
    } else if (k === 'junior_leader_override') {
      details.push({ field: 'Junior leader', from: jlValue(was[k] as string | null), to: jlValue(patch[k] as string | null) });
    }
  }

  await recordAudit({
    area: 'roster',
    action: 'update',
    entityType: 'scout',
    entityId: id,
    summary: `Updated scout ${id}'s details — ${details.map((d) => d.field).join(', ') || 'no field changed'}`,
    details
  });

  revalidateAll();
  return { ok: true };
}

// ── Merit Badges ───────────────────────────────────────────────────────────

export async function updateMeritBadge(formData: FormData): Promise<Result> {
  // The planner caches the roster and teacher pool (lib/people-lists); expired when this action ends.
  expirePeopleLists();
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const id = String(formData.get('id') ?? '').trim();
  const name = String(formData.get('name') ?? '').trim();
  const eagle = formData.get('eagle') === 'on' || formData.get('eagle') === 'true';
  const scoutbookId = String(formData.get('scoutbook_id') ?? '').trim() || null;
  const bsaPageUrl = String(formData.get('bsa_page_url') ?? '').trim() || null;
  const workbookUrl = String(formData.get('workbook_url') ?? '').trim() || null;

  if (!id) return { ok: false, error: 'Merit Badge ID is required' };
  if (!name) return { ok: false, error: 'Name is required' };

  const supabase = createAdminClient();
  const counselors = readCounselors(formData);
  const reqTree = readReqTree(formData);

  // Code-rename safety: if any leaf code in the new tree differs from its
  // originalCode (existing id present), check whether the original code is
  // still referenced by an active ledger row. If so, refuse the save.
  if (reqTree) {
    const renames = collectRenames(reqTree);
    for (const { from, to } of renames) {
      const { count } = await supabase
        .from('ledger_active')
        .select('id', { count: 'exact', head: true })
        .eq('code', `${id}-${from}`);
      if ((count ?? 0) > 0) {
        return {
          ok: false,
          error: `Can't rename "${from}" → "${to}" — ${count} active ledger row${count === 1 ? '' : 's'} reference "${id}-${from}". Archive those entries first.`
        };
      }
    }
  }

  const { error } = await supabase
    .from('merit_badges')
    .update({
      name,
      eagle,
      scoutbook_id: scoutbookId,
      bsa_page_url: bsaPageUrl,
      workbook_url: workbookUrl
    })
    .eq('id', id);
  if (error) return { ok: false, error: error.message };

  // Replace-on-save: wipe existing counselors for this MB, then re-insert in
  // the requested order.
  await supabase.from('merit_badge_counselors').delete().eq('mb_id', id);
  if (counselors.length > 0) {
    const rows = counselors.map((c, i) => ({
      mb_id: id,
      ...('person_id' in c ? { person_id: c.person_id } : { leader_code: c.leader_code }),
      sort_order: i
    }));
    const { error: counselorError } = await supabase.from('merit_badge_counselors').insert(rows);
    if (counselorError) return { ok: false, error: `Counselors not saved: ${counselorError.message}` };
  }

  // Replace-on-save for the requirement tree: one Postgres function deletes and
  // re-inserts it in a single transaction, so a failure midway (a duplicate
  // code, a transient error) rolls back and the original tree stands. The
  // editor doesn't send teach_minutes or venue; the function carries them
  // through by code (the original code for a renamed requirement).
  if (reqTree) {
    const { error: treeErr } = await supabase.rpc('replace_merit_badge_requirements', { p_mb_id: id, p_tree: reqTree });
    if (treeErr) {
      const dup = treeErr.code === '23505';
      return {
        ok: false,
        error: dup
          ? 'Requirements not saved: two requirements share a code. The requirements are as they were; the badge’s other changes were saved.'
          : `Requirements not saved: ${treeErr.message}. The requirements are as they were; the badge’s other changes were saved.`
      };
    }
  }

  updateTag('advancement-catalog');
  revalidateAll();
  return { ok: true };
}

function collectRenames(
  tree: ReqInput[],
  acc: { from: string; to: string }[] = []
): { from: string; to: string }[] {
  for (const node of tree) {
    if (node.id && node.originalCode && node.originalCode !== node.code) {
      acc.push({ from: node.originalCode, to: node.code });
    }
    if (node.children?.length) collectRenames(node.children, acc);
  }
  return acc;
}

// ── Events (lookup for the Fast Entry Events tab) ───────────────────────────

/**
 * Creates an event, classified with a default_kind (Campout, Hike, Day
 * Outing, Fundraiser, ...) so Fast Entry can resolve the ledger kind
 * automatically every time this named event is picked again. Idempotent: a
 * duplicate name is treated as success (the event already exists, which is
 * the caller's goal — this lets the Fast Entry "+ New event" flow
 * fire-and-forget without error handling).
 */
export async function createEvent(formData: FormData): Promise<Result> {
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const name = String(formData.get('name') ?? '').trim();
  if (!name) return { ok: false, error: 'Event name is required' };
  const defaultKindRaw = String(formData.get('default_kind') ?? '').trim();
  if (defaultKindRaw && !VALID_EVENT_KINDS.has(defaultKindRaw as LedgerKind)) {
    return { ok: false, error: 'Invalid event type' };
  }
  const defaultKind = defaultKindRaw || null;
  const startDate = String(formData.get('start_date') ?? '').trim() || null;

  const supabase = createAdminClient();
  const { error } = await supabase
    .from('events')
    .insert({ name, default_kind: defaultKind, start_date: startDate });
  if (error) {
    if (error.code === '23505' || error.message.includes('duplicate key')) {
      return { ok: true }; // already exists — fine
    }
    return { ok: false, error: error.message };
  }
  revalidateAll();
  return { ok: true };
}

export async function updateEvent(formData: FormData): Promise<Result> {
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const id = Number(formData.get('id'));
  const name = String(formData.get('name') ?? '').trim();
  if (!Number.isFinite(id) || id <= 0) return { ok: false, error: 'Invalid event id' };
  if (!name) return { ok: false, error: 'Event name is required' };
  const defaultKindRaw = String(formData.get('default_kind') ?? '').trim();
  if (defaultKindRaw && !VALID_EVENT_KINDS.has(defaultKindRaw as LedgerKind)) {
    return { ok: false, error: 'Invalid event type' };
  }
  const defaultKind = defaultKindRaw || null;
  // start_date is only touched when the caller sends it — picker.tsx's
  // auto-heal-classification call only sends id/name/default_kind, and
  // must not silently wipe an event's date out from under it.
  const update: { name: string; default_kind: string | null; start_date?: string | null } = {
    name,
    default_kind: defaultKind
  };
  if (formData.has('start_date')) {
    update.start_date = String(formData.get('start_date') ?? '').trim() || null;
  }

  const supabase = createAdminClient();
  const { error } = await supabase.from('events').update(update).eq('id', id);
  if (error) {
    if (error.code === '23505' || error.message.includes('duplicate key')) {
      return { ok: false, error: `An event named "${name}" already exists.` };
    }
    return { ok: false, error: error.message };
  }
  revalidateAll();
  return { ok: true };
}

/**
 * Removes an event from the lookup. Safe: events aren't a foreign key for the
 * ledger, so existing entries keep their recorded label — this only drops the
 * name from the Fast Entry pull-down.
 */
export async function deleteEvent(formData: FormData): Promise<Result> {
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const id = Number(formData.get('id'));
  if (!Number.isFinite(id) || id <= 0) return { ok: false, error: 'Invalid event id' };

  const supabase = createAdminClient();
  const { error } = await supabase.from('events').delete().eq('id', id);
  if (error) return { ok: false, error: error.message };
  revalidateAll();
  return { ok: true };
}

// ── Service projects + Leadership positions (name-only lookups) ─────────────
//
// Same idempotent create / rename / delete shape as events, shared across both
// tables via helpers. Neither is a foreign key for the ledger.

async function insertNamedLookup(
  table: 'service_projects' | 'leadership_positions',
  formData: FormData
): Promise<Result> {
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const name = String(formData.get('name') ?? '').trim();
  if (!name) return { ok: false, error: 'Name is required' };
  const supabase = createAdminClient();
  const { error } = await supabase.from(table).insert({ name });
  if (error) {
    if (error.code === '23505' || error.message.includes('duplicate key')) {
      return { ok: true }; // already exists — fine
    }
    return { ok: false, error: error.message };
  }
  revalidateAll();
  return { ok: true };
}

async function updateNamedLookup(
  table: 'service_projects' | 'leadership_positions',
  formData: FormData
): Promise<Result> {
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const id = Number(formData.get('id'));
  const name = String(formData.get('name') ?? '').trim();
  if (!Number.isFinite(id) || id <= 0) return { ok: false, error: 'Invalid id' };
  if (!name) return { ok: false, error: 'Name is required' };
  const supabase = createAdminClient();
  const { error } = await supabase.from(table).update({ name }).eq('id', id);
  if (error) {
    if (error.code === '23505' || error.message.includes('duplicate key')) {
      return { ok: false, error: `"${name}" already exists.` };
    }
    return { ok: false, error: error.message };
  }
  revalidateAll();
  return { ok: true };
}

async function deleteNamedLookup(
  table: 'service_projects' | 'leadership_positions',
  formData: FormData
): Promise<Result> {
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const id = Number(formData.get('id'));
  if (!Number.isFinite(id) || id <= 0) return { ok: false, error: 'Invalid id' };
  const supabase = createAdminClient();
  const { error } = await supabase.from(table).delete().eq('id', id);
  if (error) return { ok: false, error: error.message };
  revalidateAll();
  return { ok: true };
}

export async function createServiceProject(formData: FormData): Promise<Result> {
  return insertNamedLookup('service_projects', formData);
}
export async function updateServiceProject(formData: FormData): Promise<Result> {
  return updateNamedLookup('service_projects', formData);
}
export async function deleteServiceProject(formData: FormData): Promise<Result> {
  return deleteNamedLookup('service_projects', formData);
}

export async function createLeadershipPosition(formData: FormData): Promise<Result> {
  return insertNamedLookup('leadership_positions', formData);
}
export async function updateLeadershipPosition(formData: FormData): Promise<Result> {
  return updateNamedLookup('leadership_positions', formData);
}
export async function deleteLeadershipPosition(formData: FormData): Promise<Result> {
  return deleteNamedLookup('leadership_positions', formData);
}

// ── Skills & teaching (Meeting Plan) ──────────────────────────────────────

function slugifySkillId(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export async function createSkill(formData: FormData): Promise<Result> {
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const name = String(formData.get('name') ?? '').trim();
  if (!name) return { ok: false, error: 'Skill name is required' };
  const id = slugifySkillId(name);
  if (!id) return { ok: false, error: 'Skill name must contain letters' };
  const youthTeachable = String(formData.get('youth_teachable') ?? '') === 'true';

  const supabase = createAdminClient();
  const { data: maxRow } = await supabase
    .from('skills')
    .select('sort_order')
    .order('sort_order', { ascending: false })
    .limit(1);
  const sortOrder = ((maxRow?.[0]?.sort_order as number | undefined) ?? 0) + 10;
  const { error } = await supabase
    .from('skills')
    .insert({ id, name, youth_teachable: youthTeachable, sort_order: sortOrder });
  if (error) {
    if (error.code === '23505' || error.message.includes('duplicate key')) {
      return { ok: false, error: 'That skill already exists' };
    }
    return { ok: false, error: error.message };
  }
  updateTag('advancement-catalog');
  revalidateAll();
  return { ok: true };
}

export async function updateSkill(formData: FormData): Promise<Result> {
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const id = String(formData.get('id') ?? '').trim();
  const name = String(formData.get('name') ?? '').trim();
  if (!id || !name) return { ok: false, error: 'Skill id and name are required' };
  const youthTeachable = String(formData.get('youth_teachable') ?? '') === 'true';

  const supabase = createAdminClient();
  const { error } = await supabase
    .from('skills')
    .update({ name, youth_teachable: youthTeachable })
    .eq('id', id);
  if (error) return { ok: false, error: error.message };
  updateTag('advancement-catalog');
  revalidateAll();
  return { ok: true };
}

export async function deleteSkill(formData: FormData): Promise<Result> {
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const id = String(formData.get('id') ?? '').trim();
  if (!id) return { ok: false, error: 'Missing skill id' };

  const supabase = createAdminClient();
  // rank_requirements.skill_id has no ON DELETE rule, so clear references
  // first (teaching_skills cascades on its own).
  const { error: reqErr } = await supabase
    .from('rank_requirements')
    .update({ skill_id: null })
    .eq('skill_id', id);
  if (reqErr) return { ok: false, error: reqErr.message };
  const { error } = await supabase.from('skills').delete().eq('id', id);
  if (error) return { ok: false, error: error.message };
  updateTag('advancement-catalog');
  revalidateAll();
  return { ok: true };
}

function readSkillIds(formData: FormData): string[] | null {
  try {
    const arr = JSON.parse(String(formData.get('skill_ids') ?? '[]')) as unknown;
    if (!Array.isArray(arr)) return null;
    return arr.filter((s): s is string => typeof s === 'string' && s.trim() !== '');
  } catch {
    return null;
  }
}

/**
 * Sets what one person can teach (Plans/Meeting-Requests-And-Teaching-Offers.md): teaching_skills is keyed to people,
 * so one action serves adults, parents with no leader code, and scouts. The set_teaching_skills RPC diffs instead of
 * deleting and re-inserting, so a failure part-way can never wipe someone's skills, and an unchanged row keeps who
 * authorized it and when. A scout only ever teaches a youth-teachable skill: checked there, and again by the engine.
 */
export async function setTeachingSkills(formData: FormData): Promise<Result> {
  const session = await (async () => {
    try {
      return await requireCapability('roster.manage');
    } catch {
      return null;
    }
  })();
  if (!session) return { ok: false, error: 'Not authenticated' };

  const personId = Number(formData.get('person_id'));
  const skillIds = readSkillIds(formData);
  if (!Number.isInteger(personId) || personId <= 0 || skillIds === null) return { ok: false, error: 'Malformed payload' };
  const wanted = [...new Set(skillIds)];

  // One diffing writer for admin and the member page (Phase 0b): it guards merged people, unknown skills and the youth
  // rule, and logs each add/remove (admin rows start reviewed) in the same transaction.
  const res = await saveTeachingSkills(createAdminClient(), personId, wanted, 'admin', { personId: session.personId, label: session.label ?? null });
  if (!res.ok) return { ok: false, error: res.error };
  revalidatePath('/admin/advancement/lookups');
  return { ok: true };
}

/**
 * Promotes a scout who has turned 18 to adult status (Patrick, 2026-07-12).
 *
 * One source of truth, no age flag: a youth leader is a `leaders` row whose
 * person_id matches an ACTIVE scout's person_id (leaders.scout_id retired,
 * Plans/Retire-Roster-Contact-Columns.md). Promotion therefore just (1) marks
 * the scout inactive with reason 'aged_out' (ledger history and clipboard are
 * preserved), and (2) ensures a linked leaders row exists so their initials
 * keep working for sign-offs — which now count as an ADULT everywhere (Leader
 * Skills picker, Meeting Plan teacher pool, leader Roll Call).
 *
 * Caveat surfaced in the UI: Fast Entry lists active scouts only, so record
 * any outstanding requirement sign-offs (e.g. an Eagle Board of Review still
 * inside the six-month window) BEFORE promoting, or temporarily re-activate.
 */
export async function promoteScoutToAdult(formData: FormData): Promise<Result> {
  // The planner caches the roster and teacher pool (lib/people-lists); expired when this action ends.
  expirePeopleLists();
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const scoutId = String(formData.get('scout_id') ?? '').trim();
  if (!scoutId) return { ok: false, error: 'Missing scout id.' };

  const supabase = createAdminClient();
  const { data: scout, error: scoutErr } = await supabase
    .from('scouts')
    .select('id, display_name, first_name, last_name, active, person_id')
    .eq('id', scoutId)
    .maybeSingle();
  if (scoutErr) return { ok: false, error: scoutErr.message };
  if (!scout) return { ok: false, error: 'Scout not found.' };
  if (scout.person_id == null) {
    return { ok: false, error: 'This scout has no linked person record — cannot promote to adult.' };
  }

  // 1. Age the scout out (idempotent).
  const { error: updErr } = await supabase
    .from('scouts')
    .update({ active: false, inactive_reason: 'aged_out' })
    .eq('id', scoutId);
  if (updErr) return { ok: false, error: updErr.message };

  // 2. Ensure a linked leaders row so their initials exist as an adult: their own code if they have one (a retired
  //    one comes back), else a new one from their name. Through the initials RPCs (Plans/Sign-Off-Initials.md) so the
  //    lock and the uniqueness rules are the person record's; a refusal (SQLSTATE T7901) is a sentence, anything
  //    else is logged and reported generically.
  const { data: linked } = await supabase
    .from('leaders')
    .select('code, retired_at')
    .eq('person_id', scout.person_id)
    .maybeSingle();
  let leaderCode = linked?.code as string | undefined;
  const initialsFailed = (err: { code?: string; message: string }) => {
    if (err.code === 'T7901') return { ok: false, error: err.message };
    console.error('promote: initials RPC failed:', err.code ?? 'unknown');
    return { ok: false, error: 'Couldn’t set up their sign-off initials. Try again.' };
  };
  if (leaderCode && linked?.retired_at) {
    const { error } = await supabase.rpc('set_leader_initials_retired', { p_person_id: scout.person_id, p_retired: false });
    if (error) return initialsFailed(error);
  }

  if (!leaderCode) {
    const { data: existing } = await supabase.from('leaders').select('code');
    const candidate = suggestInitials(scout.first_name, scout.last_name, (existing ?? []).map((r) => r.code as string));
    const { error } = await supabase.rpc('add_leader_initials', {
      p_person_id: scout.person_id,
      p_code: candidate,
      p_can_login: true
    });
    if (error) return initialsFailed(error);
    leaderCode = candidate;
  }

  // History (Person Editor Rethink, Phase 4): keyed on the scout row like
  // the other scout actions; values in details, field names in the summary.
  await recordAudit({
    area: 'roster',
    action: 'promote',
    entityType: 'scout',
    entityId: scoutId,
    summary: `Promoted scout ${scoutId} to adult — Status, Reason, Leader code`,
    details: [
      { field: 'Status', from: scout.active ? 'Active' : 'Inactive', to: 'Inactive' },
      { field: 'Reason', from: '—', to: 'Aged out' },
      { field: 'Leader code', from: linked?.code ? String(linked.code) : '—', to: leaderCode ?? '—' }
    ]
  });

  revalidateAll();
  return { ok: true };
}

// ── Tags ── gone (2026-08-21): news shares the ONE taxonomy with the
// calendar — manage categories above; a story's category is calendar_entries.category.

// ── Internal Requirement Codes (top-level rows) ─────────────────────────────

/**
 * Edits a top-level rank/MB requirement's code + label. ledger_entries.code
 * stores `<parentId>-<code>` for these (Fast Entry's picker and the award-
 * gating check in fast-entry/actions.ts both match on that composite), so a
 * code rename cascades to every ledger row already recorded under the old
 * composite — otherwise already-completed requirements would silently stop
 * counting toward the rank/MB.
 */
export async function updateReqCode(formData: FormData): Promise<Result> {
  // The planner caches the roster and teacher pool (lib/people-lists); expired when this action ends.
  expirePeopleLists();
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const id = Number(formData.get('id'));
  const source = String(formData.get('source') ?? '');
  const parentId = String(formData.get('parent_id') ?? '').trim();
  const originalCode = String(formData.get('original_code') ?? '').trim();
  const code = String(formData.get('code') ?? '').trim();
  const label = String(formData.get('label') ?? '').trim();
  const officialText = String(formData.get('official_text') ?? '').trim();
  // Absent for a requirement with sub-requirements: its time is theirs (T-3).
  const rawMinutes = formData.get('teach_minutes');
  const teachMinutes = rawMinutes == null ? null : parseTeachMinutes(String(rawMinutes));
  if (rawMinutes != null && teachMinutes == null) return { ok: false, error: 'Minutes to teach is a whole number from 1 to 240' };
  if (!Number.isFinite(id) || id <= 0) return { ok: false, error: 'Invalid row id' };
  if (source !== 'rank' && source !== 'mb') return { ok: false, error: 'Invalid source' };
  if (!code) return { ok: false, error: 'Code is required' };
  if (!label) return { ok: false, error: 'Label is required' };
  // Class tags (Plans/Requirement-Classification.md): absent = leave them as they are.
  const rawClasses = formData.get('class_codes');
  let classCodes: string[] | null = null;
  if (rawClasses != null) {
    try {
      classCodes = normalizeClassCodes(JSON.parse(String(rawClasses)));
    } catch {
      classCodes = null;
    }
    if (!classCodes) return { ok: false, error: 'Invalid class tags' };
  }

  const table = source === 'rank' ? 'rank_requirements' : 'merit_badge_requirements';
  const parentField = source === 'rank' ? 'rank_id' : 'mb_id';
  const kind: LedgerKind = source === 'rank' ? 'rank_requirement' : 'merit_badge_requirement';

  const supabase = createAdminClient();

  if (classCodes) {
    // A tag must exist; a retired one may stay where it already is but can't be added.
    const [{ data: known }, { data: current }] = await Promise.all([
      supabase.from('requirement_classes').select('code, retired_at'),
      supabase.from(table).select('class_codes').eq('id', id).maybeSingle()
    ]);
    const byCode = new Map(((known ?? []) as { code: string; retired_at: string | null }[]).map((k) => [k.code, k.retired_at]));
    const had = new Set(((current as { class_codes?: string[] } | null)?.class_codes ?? []) as string[]);
    const unknown = classCodes.find((c) => !byCode.has(c));
    if (unknown) return { ok: false, error: `${unknown} isn't a requirement class` };
    const retired = classCodes.find((c) => byCode.get(c) && !had.has(c));
    if (retired) return { ok: false, error: `${retired} is retired, so it can't be added` };
  }

  if (code !== originalCode) {
    const { data: clash } = await supabase
      .from(table)
      .select('id')
      .eq(parentField, parentId)
      .eq('code', code)
      .neq('id', id)
      .maybeSingle();
    if (clash) {
      return { ok: false, error: `Code "${code}" is already used elsewhere in this ${source === 'rank' ? 'rank' : 'merit badge'}` };
    }
  }

  const { error } = await supabase
    .from(table)
    .update({ code, label, ...(teachMinutes != null ? { teach_minutes: teachMinutes } : {}), ...(classCodes ? { class_codes: classCodes } : {}) })
    .eq('id', id);
  if (error) return { ok: false, error: error.message };

  if (code !== originalCode) {
    // Counted, not returned (qa-lead B10a #5): a returned id list would cap at 1000 rows and undercount the audit.
    const { count: renamedCount, error: cascadeErr } = await supabase
      .from('ledger_entries')
      .update({ code: `${parentId}-${code}` }, { count: 'exact' })
      .eq('kind', kind)
      .eq('code', `${parentId}-${originalCode}`);
    if (cascadeErr) {
      return {
        ok: false,
        error: `Catalog renamed, but couldn't update matching ledger entries: ${cascadeErr.message}`
      };
    }
    // A bulk system change: one summarised ledger audit row, not one per ledger row (qa-lead, 2026-10-22).
    const n = renamedCount ?? 0;
    if (n) {
      await auditLedgerBulk({
        action: 'update',
        entityType: 'requirement',
        entityId: `${parentId}-${code}`,
        summary: `Renamed requirement code ${parentId}-${originalCode} → ${parentId}-${code} on ${n} ledger ${n === 1 ? 'row' : 'rows'}`,
        details: [{ field: 'code', from: `${parentId}-${originalCode}`, to: `${parentId}-${code}` }]
      });
    }

    // Resource Library rides the same composite codes (Plans/Resource-Library.md)
    // — placements, narratives, and proof submissions keyed to the old code
    // follow the rename, or requirement pages would silently orphan their
    // content (the exact bug class D-019 exists to prevent). NOTE: if
    // sub-requirement renaming ever ships (top-level only today), it must
    // carry this same cascade.
    const libErr = await cascadeLibraryReqRename(supabase, source, parentId, originalCode, code);
    if (libErr) {
      return {
        ok: false,
        error: `Catalog and ledger renamed, but couldn't update Resource Library rows: ${libErr}`
      };
    }

    // Official text rides the same composite key — follow the rename so a
    // pasted-in requirement doesn't silently orphan under the old code.
    await supabase
      .from('requirement_official_text')
      .update({ code })
      .eq('source', source)
      .eq('parent_id', parentId)
      .eq('code', originalCode);
  }

  if (officialText) {
    const { error: textErr } = await supabase
      .from('requirement_official_text')
      .upsert(
        { source, parent_id: parentId, code, official_text: officialText },
        { onConflict: 'source,parent_id,code' }
      );
    if (textErr) {
      return { ok: false, error: `Catalog saved, but official text failed to save: ${textErr.message}` };
    }
  } else {
    await supabase
      .from('requirement_official_text')
      .delete()
      .eq('source', source)
      .eq('parent_id', parentId)
      .eq('code', code);
  }

  updateTag('advancement-catalog');
  revalidateAll();
  return { ok: true };
}

// Resource Library superuser access ("view the Library as any active scout")
// moved to /admin/access as a `library.proxy_view` person_capabilities grant
// (Plans/Unified-Identity-And-Capabilities.md). This used to write a bespoke
// `library_superusers` table that lib/library-viewer.ts no longer reads —
// grant/revoke it from /admin/access instead.

// ── Calendar categories (D-082) ─────────────────────────────────────────────
//
// The calendar's vocabulary, editable without a deploy. Unlike the name-only
// lookups above, `label` IS the key: calendar_entries and photo_albums store
// the text and reference it by FK, so a rename here cascades to every entry
// and album (that is the rename tool), and an in-use category cannot be
// deleted. Categories carrying a behavior flag are undeletable outright — the
// DB trigger enforces it; this only translates the error.

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

/** Every surface that renders a category name or color. */
function revalidateCategories() {
  revalidatePath('/admin/advancement/lookups');
  revalidatePath('/admin/calendar');
  revalidatePath('/admin/news/photo-albums');
  revalidatePath('/events');
  revalidatePath('/photos');
  revalidatePath('/calendar.ics');
  revalidatePath('/');
}

interface CategoryFields {
  label: string;
  color: string;
  sortOrder: number;
  template: CategoryTemplate;
}

function readCategoryFields(formData: FormData): CategoryFields {
  const raw = String(formData.get('template') ?? '').trim();
  return {
    label: String(formData.get('label') ?? '').trim(),
    color: String(formData.get('color') ?? '').trim(),
    sortOrder: Number(formData.get('sort_order')),
    // A template the form didn't send, or one this deploy doesn't know, lands
    // on the widest template rather than writing a value the CHECK would reject.
    template: (CATEGORY_TEMPLATES as string[]).includes(raw)
      ? (raw as CategoryTemplate)
      : FALLBACK_CATEGORY_TEMPLATE
  };
}

function validateCategory(f: CategoryFields): string | null {
  if (!f.label) return 'Name is required';
  if (!HEX_RE.test(f.color)) return 'Pick a color';
  if (!Number.isFinite(f.sortOrder)) return 'Invalid sort order';
  return null;
}

export async function createCalendarCategory(formData: FormData): Promise<Result> {
  // The planner caches which categories are meetings (lib/people-lists); expired when this action ends.
  expireMeetingCategories();
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const f = readCategoryFields(formData);
  const problem = validateCategory(f);
  if (problem) return { ok: false, error: problem };

  const supabase = createAdminClient();
  const { error } = await supabase
    .from('calendar_categories')
    .insert({ label: f.label, color: f.color, sort_order: f.sortOrder, template: f.template });
  if (error) {
    if (error.code === '23505') return { ok: false, error: `"${f.label}" already exists.` };
    return { ok: false, error: error.message };
  }
  revalidateCategories();
  return { ok: true };
}

/**
 * Rename / recolor / reorder. The label is the primary key, so `original` is
 * how the row is found — the new label may differ, and Postgres cascades the
 * change into calendar_entries and photo_albums as part of the same statement.
 */
export async function updateCalendarCategory(formData: FormData): Promise<Result> {
  // The planner caches which categories are meetings (lib/people-lists); expired when this action ends.
  expireMeetingCategories();
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const original = String(formData.get('original_label') ?? '').trim();
  if (!original) return { ok: false, error: 'Invalid category' };
  const f = readCategoryFields(formData);
  const problem = validateCategory(f);
  if (problem) return { ok: false, error: problem };

  const supabase = createAdminClient();
  const { error } = await supabase
    .from('calendar_categories')
    .update({ label: f.label, color: f.color, sort_order: f.sortOrder, template: f.template })
    .eq('label', original);
  if (error) {
    if (error.code === '23505') return { ok: false, error: `"${f.label}" already exists.` };
    return { ok: false, error: error.message };
  }
  revalidateCategories();
  return { ok: true };
}

export async function deleteCalendarCategory(formData: FormData): Promise<Result> {
  // The planner caches which categories are meetings (lib/people-lists); expired when this action ends.
  expireMeetingCategories();
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const label = String(formData.get('label') ?? '').trim();
  if (!label) return { ok: false, error: 'Invalid category' };

  const supabase = createAdminClient();
  const { error } = await supabase.from('calendar_categories').delete().eq('label', label);
  if (error) {
    // 23503 = FK violation: entries or albums still carry this category.
    if (error.code === '23503') {
      return {
        ok: false,
        error: `"${label}" is still used by events or photo albums. Move them to another category first, or rename this one.`
      };
    }
    // The behavior guard (P0001) already explains itself.
    return { ok: false, error: error.message };
  }
  revalidateCategories();
  return { ok: true };
}

// ── Article typography tokens ───────────────────────────────────────────────

/**
 * Save the prose styling values.
 *
 * VALUES ONLY, NEVER RULES. Each is checked against its token's type and a
 * failure refuses the whole save rather than storing a bad value — that gate,
 * plus the identical one in tokensToCss() at render time, is what lets these be
 * user-editable at all. A blank field DELETES the row, which restores the
 * stylesheet's own default rather than freezing today's default into the
 * database where it could later drift from the CSS.
 */
export async function saveArticleTokens(formData: FormData): Promise<Result> {
  let session;
  try {
    session = await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }

  const supabase = createAdminClient();
  const upserts: { token: string; value: string; updated_by: string }[] = [];
  const clears: string[] = [];

  for (const def of ARTICLE_TOKENS) {
    const raw = String(formData.get(def.key) ?? '').trim();
    if (raw === '') {
      clears.push(def.key);
      continue;
    }
    if (!isValidTokenValue(def, raw)) {
      return {
        ok: false,
        error:
          def.type === 'keyword'
            ? `${def.label}: pick one of ${(def.options ?? []).join(', ')}.`
            : def.type === 'number'
              ? `${def.label}: use a plain number like ${def.fallback}.`
              : `${def.label}: use a number with a unit, like ${def.fallback}.`
      };
    }
    upserts.push({ token: def.key, value: raw, updated_by: session.label });
  }

  if (clears.length) {
    const { error } = await supabase.from('article_style_tokens').delete().in('token', clears);
    if (error) return { ok: false, error: error.message };
  }
  if (upserts.length) {
    const { error } = await supabase
      .from('article_style_tokens')
      .upsert(upserts, { onConflict: 'token' });
    if (error) return { ok: false, error: error.message };
  }

  // Every surface that renders prose: updateTag expires the tagged DATA read
  // (lib/article-tokens-server.ts); the layout purge drops the rendered PAGES
  // that embedded the old values. Both are needed — neither covers the other.
  updateTag('article-tokens');
  revalidatePath('/', 'layout');
  return { ok: true };
}

// ── Editable site text (reminder email etc.) ────────────────────────────────
// Patrick, 2026-08-21: the event-reminder follow-up email "should be in the
// lookups section of the admin so that text can be edited". Same contract as
// article typography: blank = built-in default (row deleted), value otherwise.
export async function saveSiteText(formData: FormData): Promise<Result> {
  let session;
  try {
    session = await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const supabase = createAdminClient();
  const upserts: { key: string; value: string; updated_by: string }[] = [];
  const clears: string[] = [];
  for (const def of SITE_TEXT_KEYS) {
    const raw = String(formData.get(def.key) ?? '').trim();
    if (raw === '') clears.push(def.key);
    else upserts.push({ key: def.key, value: raw.slice(0, 2000), updated_by: session.label });
  }
  if (clears.length) {
    const { error } = await supabase.from('site_settings').delete().in('key', clears);
    if (error) return { ok: false, error: error.message };
  }
  if (upserts.length) {
    const { error } = await supabase.from('site_settings').upsert(upserts, { onConflict: 'key' });
    if (error) return { ok: false, error: error.message };
  }
  updateTag('site-settings');
  revalidatePath('/admin/advancement/lookups');
  return { ok: true };
}

// ── Payment details (where families send event fees) ────────────────────────
// Patrick, 2026-11-13: one troop-wide setting instead of a sentence typed per event. Blank deletes the row; a
// blank Venmo or PayPal value takes that method off every sign-up (lib/event-pay/options offeredChoices).
export async function savePayTo(formData: FormData): Promise<Result> {
  let session;
  try {
    session = await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const supabase = createAdminClient();
  const upserts: { key: string; value: string; updated_by: string }[] = [];
  const clears: string[] = [];
  for (const key of PAY_TO_KEYS) {
    const raw = String(formData.get(key) ?? '').trim();
    if (raw === '') clears.push(key);
    else upserts.push({ key, value: raw.slice(0, 200), updated_by: session.label });
  }
  if (clears.length) {
    const { error } = await supabase.from('site_settings').delete().in('key', clears);
    if (error) return { ok: false, error: error.message };
  }
  if (upserts.length) {
    const { error } = await supabase.from('site_settings').upsert(upserts, { onConflict: 'key' });
    if (error) return { ok: false, error: error.message };
  }
  updateTag('site-settings');
  revalidatePath('/admin/advancement/lookups');
  return { ok: true };
}

// ── Search & AI visibility (robots.txt, sitemap, JSON-LD) ───────────────────
// Patrick, 2026-08-22: "implement and make available editing of the
// robots.txt". Same site_settings contract as the reminder email — blank
// clears the row and falls back to the built-in default in lib/seo.ts.
//
// The robots.txt body gets a bigger cap than site text (8000 vs 2000): it is a
// whole file, and a truncated robots.txt is a live SEO defect rather than an
// awkward sentence.
export async function saveSeoSettings(formData: FormData): Promise<Result> {
  let session;
  try {
    session = await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  const supabase = createAdminClient();
  const upserts: { key: string; value: string; updated_by: string }[] = [];
  const clears: string[] = [];
  for (const def of SEO_KEYS) {
    const raw = String(formData.get(def.key) ?? '').trim();
    const cap = def.key === 'seo.robots_txt' ? 8000 : 500;
    if (raw === '') clears.push(def.key);
    else upserts.push({ key: def.key, value: raw.slice(0, cap), updated_by: session.label });
  }
  if (clears.length) {
    const { error } = await supabase.from('site_settings').delete().in('key', clears);
    if (error) return { ok: false, error: error.message };
  }
  if (upserts.length) {
    const { error } = await supabase.from('site_settings').upsert(upserts, { onConflict: 'key' });
    if (error) return { ok: false, error: error.message };
  }
  revalidatePath('/admin/advancement/lookups');
  // Both crawler-facing routes read site_settings at request time, but the
  // public layout's Organization block is part of every rendered page.
  updateTag('site-settings');
  revalidatePath('/robots.txt');
  revalidatePath('/sitemap.xml');
  revalidatePath('/', 'layout');
  return { ok: true };
}

/**
 * Recent teaching-skill changes (Phase 0b): Undo reverses one change and is logged; Mark reviewed clears it from the
 * admin-home count without changing anything. Both need the same right as editing skills here.
 */
export async function undoTeachingSkillChangeAction(changeId: number): Promise<Result & { message?: string }> {
  let actor;
  try {
    actor = await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  if (!Number.isInteger(changeId) || changeId <= 0) return { ok: false, error: 'Malformed payload' };
  const res = await undoTeachingSkillChange(createAdminClient(), changeId, { personId: actor.personId, label: actor.label ?? null });
  if (!res.ok) return { ok: false, error: res.error };
  revalidatePath('/admin/advancement/lookups');
  revalidatePath('/admin');
  if (res.outcome === 'missing') return { ok: false, error: 'That change is gone. Reload to see the current list.' };
  if (res.outcome === 'already') return { ok: true, message: 'Already undone.' };
  if (res.outcome === 'superseded') return { ok: true, message: 'Nothing to undo: it was already changed back. Marked reviewed.' };
  return { ok: true, message: 'Undone.' };
}

export async function markTeachingSkillChangeReviewedAction(changeId: number): Promise<Result> {
  try {
    await requireCapability('roster.manage');
  } catch {
    return { ok: false, error: 'Not authenticated' };
  }
  if (!Number.isInteger(changeId) || changeId <= 0) return { ok: false, error: 'Malformed payload' };
  const res = await markTeachingSkillChangeReviewed(createAdminClient(), changeId);
  if (!res.ok) return { ok: false, error: res.error ?? 'Not saved' };
  revalidatePath('/admin/advancement/lookups');
  revalidatePath('/admin');
  return { ok: true };
}
