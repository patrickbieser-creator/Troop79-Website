import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { adminClient } from './helpers/admin-client';
import { createTestScout, deleteTestScout, type TestScout } from './helpers/signup-fixtures';

/**
 * Add Scout / Add Webelos into a household asks how each adult there relates to the new youth (2026-12-09). The
 * 2026 Webelos families were set up parents-first, so no adult had a child to be linked to, the Webelos landed with
 * no parent link, and every family email skipped them. An adult already parent of a scout in the household is linked
 * by the database (link_household_relationships), not asked. Request glue mocked as in create-person-household-links.
 */
const actor = { kind: 'identity', label: 'ZZ Vitest Leader', personId: null, capabilities: new Set(['roster.manage']) };
vi.mock('@/lib/require-capability', () => ({ requireCapability: async () => actor }));
vi.mock('@/lib/admin-actor', () => ({ resolveAdminActor: async () => actor }));
vi.mock('@/lib/supabase/server', () => ({ createAdminClient: () => adminClient() }));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, updateTag: () => undefined, revalidateTag: () => undefined }));

import { createScout } from '../src/app/admin/(workspace)/advancement/lookups/actions';
import { loadHouseholdAdults } from '../src/lib/household-adults';

const admin = adminClient();
const LAST = 'ZZScoutLinks';
let sibling: TestScout;
let householdId = 0;
let newParent = 0; // in the household, linked to nobody yet
let siblingParent = 0; // parent of the scout already there
const scoutIds: string[] = [];
let n = 0;

async function adult(first: string): Promise<number> {
  const { data, error } = await admin.from('people').insert({ first_name: first, last_name: LAST, display_name: `${first} ${LAST}`, active: true }).select('id').single();
  if (error) throw new Error(error.message);
  return data!.id as number;
}

function form(entries: Record<string, string>): FormData {
  const id = `ZZSL${++n}`;
  scoutIds.push(id);
  const fd = new FormData();
  for (const [k, v] of Object.entries({ id, first_name: `Kid${n}`, last_name: LAST, is_webelos: 'true', active: 'false', inactive_reason: '', household_id: String(householdId), ...entries })) fd.set(k, v);
  return fd;
}

async function personOf(scoutId: string): Promise<number | null> {
  const { data } = await admin.from('scouts').select('person_id').eq('id', scoutId).maybeSingle();
  return (data as { person_id: number } | null)?.person_id ?? null;
}

async function parentsOf(personId: number): Promise<number[]> {
  const { data } = await admin.from('relationships').select('person_id').eq('related_person_id', personId).eq('type', 'parent_of');
  return ((data ?? []) as { person_id: number }[]).map((r) => r.person_id).sort((a, b) => a - b);
}

beforeAll(async () => {
  sibling = await createTestScout(admin, 'LinksSibling');
  const { data, error } = await admin.from('households').insert({ label: 'ZZVITEST Scout Links Household' }).select('id').single();
  if (error) throw new Error(error.message);
  householdId = data!.id;
  newParent = await adult('New');
  siblingParent = await adult('Sib');
  const { error: mErr } = await admin.from('household_members').insert([newParent, siblingParent, sibling.personId].map((person_id) => ({ household_id: householdId, person_id })));
  if (mErr) throw new Error(mErr.message);
  const { error: rErr } = await admin.from('relationships').insert({ person_id: siblingParent, related_person_id: sibling.personId, type: 'parent_of' });
  if (rErr) throw new Error(rErr.message);
});

afterAll(async () => {
  const { data: people } = await admin.from('people').select('id').eq('last_name', LAST);
  const ids = ((people ?? []) as { id: number }[]).map((p) => p.id);
  const all = [...ids, sibling.personId];
  await admin.from('audit_log').delete().in('entity_id', ids.map(String));
  await admin.from('relationships').delete().in('person_id', all);
  await admin.from('relationships').delete().in('related_person_id', all);
  await admin.from('household_members').delete().eq('household_id', householdId);
  await admin.from('households').delete().eq('id', householdId);
  await admin.from('scouts').delete().in('id', scoutIds);
  await admin.from('people').delete().in('id', ids);
  await deleteTestScout(admin, sibling);
});

describe('Add Scout / Add Webelos into a household', () => {
  it('HouseholdAdults_MarkTheSiblingsParentAsAlreadyLinked', async () => {
    const adults = (await loadHouseholdAdults(admin, [householdId])).get(householdId);
    expect(adults?.map((a) => [a.personId, a.carer])).toEqual([[newParent, false], [siblingParent, true]]);
  });

  it('Leader_LeavingAnAdultUnanswered_CreatesNobody', async () => {
    const fd = form({});
    const res = await createScout(fd);
    expect([res.ok, await personOf(String(fd.get('id')))]).toEqual([false, null]);
  });

  it('Leader_ChoosingNeither_LinksOnlyTheSiblingsParent', async () => {
    const fd = form({ [`relation_${newParent}`]: 'none' });
    await createScout(fd);
    expect(await parentsOf((await personOf(String(fd.get('id'))))!)).toEqual([siblingParent]);
  });

  it('NewScout_LandsInTheChosenHousehold', async () => {
    const fd = form({ [`relation_${newParent}`]: 'none' });
    await createScout(fd);
    const { data } = await admin.from('household_members').select('household_id').eq('person_id', (await personOf(String(fd.get('id'))))!);
    expect(data).toEqual([{ household_id: householdId }]);
  });

  // Last of the household cases: once New is a parent here, the database links them to every later youth.
  it('Leader_ChoosingParent_LinksThatAdult_AndTheSiblingsParentFollows', async () => {
    const fd = form({ [`relation_${newParent}`]: 'parent_of' });
    const res = await createScout(fd);
    const pid = await personOf(String(fd.get('id')));
    expect([res.ok, await parentsOf(pid!)]).toEqual([true, [newParent, siblingParent].sort((a, b) => a - b)]);
  });

  it('Leader_AddingWithNoHousehold_StillCreatesTheScout', async () => {
    const fd = form({ household_id: '' });
    const res = await createScout(fd);
    expect([res.ok, (await personOf(String(fd.get('id')))) != null]).toEqual([true, true]);
  });
});
