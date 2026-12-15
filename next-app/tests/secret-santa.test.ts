import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient } from './helpers/admin-client';
import { TEST_PREFIX } from './helpers/signup-fixtures';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * Secret Santa (Plans/Secret-Santa.md): who may join for whom, when, and who can ever see a match. Real local
 * database; the family session and the admin actor are mocked. The file makes its own exchange (the newest one
 * that is not closed is "the exchange"), its own people, scouts, households and parents, and deletes exactly
 * those rows by id.
 */
const sb = adminClient();
const state = vi.hoisted(() => ({
  session: null as null | { personId: number; subjectKind: 'adult' | 'scout'; displayName: string },
  epochOk: true,
  /** Every message handed to the mailer, as the real send path built it. */
  mail: [] as { to: string[]; subject: string; html: string; text: string; confirm: boolean }[],
  /** Addresses the mail provider refuses on a confirmed send (null: the real, unconfigured mailer answers). */
  refuse: null as null | string[],
  /** What the Members page is told about the viewer (own family, or a leader viewing as one). */
  viewer: { kind: 'own', switchOptions: [] } as { kind: 'own'; switchOptions: [] } | { kind: 'proxy'; personId: number; name: string; switchOptions: [] },
  proxyFamily: [] as number[],
  /** Tables the page asked the database for. */
  tables: [] as string[],
  actor: null as null | { kind: string; label: string; personId: number | null; capabilities: Set<string>; legacyRole: null; subjectKind: 'adult' | 'scout' }
}));
vi.mock('@/lib/supabase/server', async () => {
  const { adminClient: make } = await import('./helpers/admin-client');
  // The same client, recording every table asked for: how the page tests prove what was never read.
  return {
    createAdminClient: () => {
      const client = make();
      return new Proxy(client, {
        get(target, key, receiver) {
          if (key === 'from') {
            return (table: string) => {
              state.tables.push(table);
              return target.from(table);
            };
          }
          const value = Reflect.get(target, key, receiver);
          return typeof value === 'function' ? value.bind(target) : value;
        }
      });
    }
  };
});
vi.mock('@/lib/email', async (orig) => {
  const real = await orig<typeof import('../src/lib/email')>();
  return {
    ...real,
    sendEmail: async (o: Parameters<typeof real.sendEmail>[0]) => {
      state.mail.push({ to: o.to, subject: o.subject, html: o.html, text: o.text, confirm: o.confirm === true });
      if (o.confirm && state.refuse) {
        const failed = o.to.filter((a) => state.refuse!.includes(a));
        return { status: 'sent' as const, to: o.to, failed, detail: `${o.to.length - failed.length} sent, ${failed.length} failed` };
      }
      return real.sendEmail(o);
    }
  };
});
vi.mock('@/lib/member-viewer', () => ({
  resolveMemberViewer: async () => state.viewer,
  loadProxyFamily: async () => ({ household: null, personIds: state.proxyFamily })
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/member/secret-santa' }));
vi.mock('@/lib/family-access', () => ({ getIdentitySessionIfValid: async () => state.session }));
vi.mock('@/lib/identity-session', () => ({ isEpochCurrent: async () => state.epochOk }));
vi.mock('@/lib/admin-actor', () => ({
  resolveAdminActor: async () => state.actor,
  actorHas: (a: { capabilities: Set<string> } | null, c: string) => a?.capabilities.has(c) ?? false
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), updateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }));

const family = () => import('../src/app/(public)/member/secret-santa/actions');
const admin = () => import('../src/app/admin/(workspace)/secret-santa/actions');
const lib = () => import('../src/lib/secret-santa');
const mail = () => import('../src/lib/secret-santa-email');

const FIRST = `${TEST_PREFIX}SS`;
const people: number[] = [];
const scoutIds: string[] = [];
const households: number[] = [];
let exchangeId = 0;

// One family with two scouts, one with a single scout, three scouts with no family on file, and the people
// who must never be in the pool.
let parentA = 0;
let sib1 = 0;
let sib2 = 0;
let parentB = 0;
let kidB = 0;
let solo1 = 0;
let solo2 = 0;
let solo3 = 0;
let inactive = 0;
let webelos = 0;
let parentC = 0;
let testScout = 0;
let leader = 0;

const ok = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};
async function person(last: string, o: Record<string, unknown> = {}): Promise<number> {
  const row = ok(await sb.from('people').insert({ display_name: `${FIRST} ${last}`, first_name: FIRST, last_name: last, ...o }).select('id').single());
  people.push(row!.id);
  return row!.id as number;
}
/** kind: a troop scout (default), a Webelos (inactive, not yet crossed over) or a scout who left the troop. */
async function scout(last: string, o: { kind?: 'active' | 'webelos' | 'left'; person?: Record<string, unknown> } = {}): Promise<number> {
  const pid = await person(last, o.person);
  const id = `vitest-ss-${pid}`;
  const kind = o.kind ?? 'active';
  ok(await sb.from('scouts').insert({ id, first_name: FIRST, last_name: last, display_name: `${FIRST} ${last}`, person_id: pid, active: kind === 'active', is_webelos: kind === 'webelos', inactive_reason: kind === 'left' ? 'moved_away' : null, current_rank: 'scout' }));
  scoutIds.push(id);
  return pid;
}
async function household(label: string, members: number[]): Promise<void> {
  const row = ok(await sb.from('households').insert({ label: `${TEST_PREFIX} SS ${label}` }).select('id').single());
  households.push(row!.id);
  ok(await sb.from('household_members').insert(members.map((person_id) => ({ household_id: row!.id, person_id }))));
}

const FUTURE = '2093-12-09T03:00:00Z';
const PAST = '2001-12-09T03:00:00Z';

/** Put the exchange in a known state with these scouts taking part. */
async function fresh(status: 'draft' | 'open' | 'drawn' | 'revealed', joined: number[] = [], joinClosesAt = FUTURE): Promise<void> {
  ok(await sb.from('ss_assignments').delete().eq('exchange_id', exchangeId));
  ok(await sb.from('ss_exclusions').delete().eq('exchange_id', exchangeId));
  ok(await sb.from('ss_participants').delete().eq('exchange_id', exchangeId));
  ok(await sb.from('ss_exchanges').update({ status: status === 'draft' ? 'draft' : 'open', join_closes_at: joinClosesAt, drawn_at: null, revealed_at: null, join_subject: null, join_body: null, ready_subject: null, ready_body: null }).eq('id', exchangeId));
  if (joined.length) ok(await sb.from('ss_participants').insert(joined.map((person_id) => ({ exchange_id: exchangeId, person_id, joined_by_person_id: person_id, wishlist: `wish of ${person_id}` }))));
  if (status === 'drawn' || status === 'revealed') {
    asLeader();
    const drawn = await (await admin()).drawAction();
    if (!drawn.ok || !drawn.outcome.ok) throw new Error(`fixture draw failed: ${JSON.stringify(drawn)}`);
  }
  if (status === 'revealed') {
    const shown = await (await admin()).revealAction();
    if (!shown.ok) throw new Error(`fixture reveal failed: ${shown.error}`);
  }
}
/** Close the test exchange as the leader's Close does; fresh() opens it again. */
async function closeForTest(): Promise<void> {
  ok(await sb.from('ss_exchanges').update({ status: 'closed' }).eq('id', exchangeId));
}
const exchange = async () =>(await (await lib()).loadExchange(sb, exchangeId))!;
const statusNow = async () => (await exchange()).status;
const participant = async (pid: number) =>
  ok(await sb.from('ss_participants').select('status, wishlist, avoid, needs_backup_gift, joined_by_person_id').eq('exchange_id', exchangeId).eq('person_id', pid).maybeSingle()) as
    | { status: string; wishlist: string; avoid: string; needs_backup_gift: boolean; joined_by_person_id: number | null }
    | null;
const assignments = async () =>
  ok(await sb.from('ss_assignments').select('giver_person_id, recipient_person_id').eq('exchange_id', exchangeId)) as { giver_person_id: number; recipient_person_id: number }[];

const asAdult = (pid: number) => (state.session = { personId: pid, subjectKind: 'adult', displayName: 'Adult' });
const asScout = (pid: number) => (state.session = { personId: pid, subjectKind: 'scout', displayName: 'Scout' });
const asLeader = (capabilities: string[] = ['secret_santa.manage']) =>
  (state.actor = { kind: 'person', label: 'Test Leader', personId: leader, capabilities: new Set(capabilities), legacyRole: null, subjectKind: 'adult' });

/** The same client, with a record of every table it was asked for. */
function watched(client: SupabaseClient): { client: SupabaseClient; tables: string[] } {
  const tables: string[] = [];
  const proxy = new Proxy(client, {
    get(target, key, receiver) {
      if (key === 'from') {
        return (table: string) => {
          tables.push(table);
          return target.from(table);
        };
      }
      const value = Reflect.get(target, key, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
  return { client: proxy, tables };
}

beforeAll(async () => {
  parentA = await person('Alder', { primary_email: `${FIRST.toLowerCase()}-parent-a@example.invalid` });
  sib1 = await scout('Alder1', { person: { primary_email: `${FIRST.toLowerCase()}-sib1@example.invalid` } });
  sib2 = await scout('Alder2');
  parentB = await person('Birch', { primary_email: `${FIRST.toLowerCase()}-parent-b@example.invalid` });
  kidB = await scout('Birch1');
  solo1 = await scout('Cedar');
  solo2 = await scout('Dogwood');
  solo3 = await scout('Elm');
  inactive = await scout('Fir', { kind: 'left' });
  parentC = await person('Juniper', { primary_email: `${FIRST.toLowerCase()}-parent-c@example.invalid` });
  webelos = await scout('Juniper1', { kind: 'webelos' });
  testScout = await scout('Gum', { person: { is_test: true } });
  leader = await person('Hazel');
  await household('A', [parentA, sib1, sib2]);
  await household('B', [parentB, kidB]);
  await household('C', [parentC, webelos]);
  ok(await sb.from('relationships').insert([
    { person_id: parentA, related_person_id: sib1, type: 'parent_of' },
    { person_id: parentA, related_person_id: sib2, type: 'parent_of' },
    { person_id: parentB, related_person_id: kidB, type: 'parent_of' },
    { person_id: parentC, related_person_id: webelos, type: 'parent_of' }
  ]));
  const row = ok(await sb.from('ss_exchanges').insert({ name: `${TEST_PREFIX} Secret Santa`, join_closes_at: FUTURE, status: 'open' }).select('id').single());
  exchangeId = row!.id as number;
});

beforeEach(() => {
  state.session = null;
  state.actor = null;
  state.epochOk = true;
  state.viewer = { kind: 'own', switchOptions: [] };
  state.proxyFamily = [];
  state.mail.length = 0;
  state.refuse = null;
});

/** /member/secret-santa as HTML, plus every table it read on the way. */
async function renderFamilyPage(viewScout?: string): Promise<{ html: string; tables: string[] }> {
  const { default: Page } = await import('../src/app/(public)/member/secret-santa/page');
  state.tables.length = 0;
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve(viewScout ? { viewScout } : {}) }));
  return { html, tables: [...state.tables] };
}

afterAll(async () => {
  if (exchangeId) {
    await sb.from('audit_log').delete().eq('entity_type', 'ss_exchange').eq('entity_id', String(exchangeId));
    await sb.from('ss_exchanges').delete().eq('id', exchangeId); // participants, exclusions and assignments go with it
  }
  await sb.from('relationships').delete().in('person_id', people);
  await sb.from('household_members').delete().in('household_id', households);
  await sb.from('households').delete().in('id', households);
  await sb.from('scouts').delete().in('id', scoutIds);
  await sb.from('person_emails').delete().in('person_id', people);
  await sb.from('people').delete().in('id', people);
});

describe('who may take part', () => {
  it('Pool_HoldsActiveScoutsAndWebelos_NeverLeftTestOrAdult', async () => {
    const ids = new Set((await (await lib()).loadPool(sb)).map((s) => s.personId));
    expect([sib1, sib2, kidB, solo1, webelos].every((id) => ids.has(id))).toBe(true);
    expect([inactive, testScout, parentA, leader].some((id) => ids.has(id))).toBe(false);
  });

  it('Pool_NamesAScoutByFirstNameAndLastInitial', async () => {
    const [s] = await (await lib()).loadPool(sb, [solo1]);
    expect(s.shortName).toBe(`${FIRST} C.`);
  });

  it('Adult_MayActOnlyForScoutsInTheirOwnHousehold', async () => {
    const mine = (await (await lib()).loadFamilyPool(sb, { subjectKind: 'adult', personId: parentA })).map((s) => s.personId).sort();
    expect(mine).toEqual([sib1, sib2].sort());
  });

  it('WebelosParent_MayActForTheirWebelos', async () => {
    const mine = (await (await lib()).loadFamilyPool(sb, { subjectKind: 'adult', personId: parentC })).map((s) => s.personId);
    expect(mine).toEqual([webelos]);
  });

  it('Scout_MayActOnlyForThemself', async () => {
    const mine = (await (await lib()).loadFamilyPool(sb, { subjectKind: 'scout', personId: sib1 })).map((s) => s.personId);
    expect(mine).toEqual([sib1]);
  });
});

describe('joining', () => {
  beforeEach(() => fresh('open'));

  it('FamilyPasswordOnly_CannotJoin_WithNoVerifiedSession', async () => {
    const r = await (await family()).saveSecretSantaAction({ scoutPersonId: sib1, wishlist: 'x', avoid: '' });
    expect(r).toEqual({ ok: false, error: 'Your sign-in has expired. Sign in again to save.' });
    expect(await participant(sib1)).toBeNull();
  });

  it('Family_CannotJoin_WhenTheirSignInWasRevoked', async () => {
    asScout(sib1);
    state.epochOk = false;
    const r = await (await family()).saveSecretSantaAction({ scoutPersonId: sib1, wishlist: 'x', avoid: '' });
    expect(r.ok).toBe(false);
    expect(await participant(sib1)).toBeNull();
  });

  it('Scout_CanJoinForThemself_WithAWishlist', async () => {
    asScout(sib1);
    const r = await (await family()).saveSecretSantaAction({ scoutPersonId: sib1, wishlist: '  Lego\r\nsocks  ', avoid: 'no candy' });
    expect(r).toEqual({ ok: true });
    expect(await participant(sib1)).toMatchObject({ status: 'active', wishlist: 'Lego\nsocks', avoid: 'no candy', joined_by_person_id: sib1 });
  });

  it('Scout_CannotJoinAnotherScout_EvenTheirSibling', async () => {
    asScout(sib1);
    const r = await (await family()).saveSecretSantaAction({ scoutPersonId: sib2, wishlist: '', avoid: '' });
    expect(r).toEqual({ ok: false, error: 'You can only join for yourself.' });
    expect(await participant(sib2)).toBeNull();
  });

  it('Adult_CanJoinTheirOwnScout_AndIsRecordedAsWhoJoinedThem', async () => {
    asAdult(parentA);
    const r = await (await family()).saveSecretSantaAction({ scoutPersonId: sib2, wishlist: 'a book', avoid: '' });
    expect(r).toEqual({ ok: true });
    expect(await participant(sib2)).toMatchObject({ status: 'active', joined_by_person_id: parentA });
  });

  it('Adult_CannotJoinAScoutFromAnotherHousehold', async () => {
    asAdult(parentA);
    const r = await (await family()).saveSecretSantaAction({ scoutPersonId: kidB, wishlist: '', avoid: '' });
    expect(r).toEqual({ ok: false, error: 'You can only join for the scouts in your household.' });
    expect(await participant(kidB)).toBeNull();
  });

  it('Adult_CannotBeAParticipantThemself', async () => {
    asAdult(parentA);
    const r = await (await family()).saveSecretSantaAction({ scoutPersonId: parentA, wishlist: '', avoid: '' });
    expect(r.ok).toBe(false);
    expect(await participant(parentA)).toBeNull();
  });

  it('Leader_CanAddAWebelos', async () => {
    asLeader();
    const r = await (await admin()).addScoutAction(webelos);
    expect([r.ok, (await participant(webelos))?.status]).toEqual([true, 'active']);
  });

  it('Leader_CannotAddAnAdultOrAScoutWhoLeft', async () => {
    asLeader();
    const a = await (await admin()).addScoutAction(parentA);
    const b = await (await admin()).addScoutAction(inactive);
    expect([a.ok, b.ok]).toEqual([false, false]);
    expect([await participant(parentA), await participant(inactive)]).toEqual([null, null]);
  });

  it('Leader_AddingAScoutAlreadyIn_LeavesTheirWishlistAlone', async () => {
    await fresh('open', [sib1]);
    asLeader();
    const r = await (await admin()).addScoutAction(sib1);
    expect(r).toEqual({ ok: false, error: 'That scout is already taking part.' });
    expect((await participant(sib1))?.wishlist).toBe(`wish of ${sib1}`);
  });

  it('Family_CannotJoin_BeforeALeaderOpensJoining', async () => {
    await fresh('draft');
    asScout(sib1);
    const r = await (await family()).saveSecretSantaAction({ scoutPersonId: sib1, wishlist: '', avoid: '' });
    expect(r).toEqual({ ok: false, error: 'Secret Santa isn’t open.' });
  });

  it('Family_CannotJoin_AfterJoiningCloses', async () => {
    await fresh('open', [], PAST);
    asScout(sib1);
    const r = await (await family()).saveSecretSantaAction({ scoutPersonId: sib1, wishlist: '', avoid: '' });
    expect(r).toEqual({ ok: false, error: 'Joining has closed. Ask a leader to add you.' });
    expect(await participant(sib1)).toBeNull();
  });

  it('Family_CanStillChangeTheirWishlist_AfterJoiningCloses', async () => {
    await fresh('open', [sib1], PAST);
    asScout(sib1);
    const r = await (await family()).saveSecretSantaAction({ scoutPersonId: sib1, wishlist: 'changed my mind', avoid: '' });
    expect(r).toEqual({ ok: true });
    expect((await participant(sib1))?.wishlist).toBe('changed my mind');
  });

  it('Family_CanWithdraw_WhileJoiningIsOpen', async () => {
    await fresh('open', [sib1]);
    asAdult(parentA);
    const r = await (await family()).withdrawSecretSantaAction({ scoutPersonId: sib1 });
    expect(r).toEqual({ ok: true });
    expect((await participant(sib1))?.status).toBe('withdrawn');
  });

  it('Family_CannotWithdraw_AfterJoiningCloses', async () => {
    await fresh('open', [sib1], PAST);
    asScout(sib1);
    const r = await (await family()).withdrawSecretSantaAction({ scoutPersonId: sib1 });
    expect(r.ok).toBe(false);
    expect((await participant(sib1))?.status).toBe('active');
  });

  it('Scout_CanRejoin_AfterWithdrawing', async () => {
    await fresh('open', [sib1]);
    asScout(sib1);
    await (await family()).withdrawSecretSantaAction({ scoutPersonId: sib1 });
    await (await family()).saveSecretSantaAction({ scoutPersonId: sib1, wishlist: 'back again', avoid: '' });
    expect(await participant(sib1)).toMatchObject({ status: 'active', wishlist: 'back again' });
  });
});

describe('the draw', () => {
  const everyone = () => [sib1, sib2, kidB, solo1, solo2, solo3];

  it('Leader_WithoutTheCapability_CannotDraw', async () => {
    await fresh('open', everyone());
    asLeader(['roster.manage', 'posts.write']);
    await expect((await admin()).drawAction()).rejects.toThrow(/requires/);
    expect(await assignments()).toEqual([]);
  });

  it('SignedOutVisitor_CannotDraw', async () => {
    await fresh('open', everyone());
    await expect((await admin()).drawAction()).rejects.toThrow('Not authenticated');
  });

  it('Leader_CanDraw_OneLoopWithEveryoneInIt', async () => {
    await fresh('drawn', everyone());
    const rows = await assignments();
    const next = new Map(rows.map((r) => [r.giver_person_id, r.recipient_person_id]));
    const seen = new Set<number>();
    for (let at = sib1; !seen.has(at); at = next.get(at)!) seen.add(at);
    expect([...seen].sort()).toEqual(everyone().sort());
    expect(await statusNow()).toBe('drawn');
  });

  it('Draw_NeverMatchesSiblings_OverManyDraws', async () => {
    await fresh('open', everyone());
    asLeader();
    for (let i = 0; i < 12; i++) {
      await (await admin()).drawAction();
      const bad = (await assignments()).filter((r) => [sib1, sib2].includes(r.giver_person_id) && [sib1, sib2].includes(r.recipient_person_id));
      expect(bad).toEqual([]);
    }
  });

  it('Draw_KeepsApartScoutsALeaderExcluded', async () => {
    await fresh('open', everyone());
    asLeader();
    await (await admin()).addExclusionAction(solo1, solo2);
    for (let i = 0; i < 12; i++) {
      await (await admin()).drawAction();
      const bad = (await assignments()).filter((r) => [solo1, solo2].includes(r.giver_person_id) && [solo1, solo2].includes(r.recipient_person_id));
      expect(bad).toEqual([]);
    }
  });

  it('Draw_TellsTheLeaderCounts_NeverWhoHasWhom', async () => {
    await fresh('open', everyone());
    asLeader();
    const r = await (await admin()).drawAction();
    expect(r).toEqual({ ok: true, outcome: { ok: true, participants: 6, exclusions: 1 } });
  });

  it('Draw_IsRefused_WithFewerThanThreeScouts', async () => {
    await fresh('open', [solo1, solo2]);
    asLeader();
    const r = await (await admin()).drawAction();
    expect(r).toEqual({ ok: true, outcome: { ok: false, reason: 'too_few', participants: 2 } });
    expect(await statusNow()).toBe('open');
  });

  it('Draw_NamesWhoIsStuck_WhenNoLoopExists', async () => {
    await fresh('open', [sib1, sib2, solo1]); // the siblings can only ever sit either side of the third scout
    asLeader();
    await (await admin()).addExclusionAction(sib1, solo1);
    const r = await (await admin()).drawAction();
    expect(r.ok && !r.outcome.ok && r.outcome.reason).toBe('impossible');
    expect(r.ok && !r.outcome.ok && r.outcome.reason === 'impossible' && r.outcome.stuck.length).toBeGreaterThan(0);
    expect(await assignments()).toEqual([]);
  });

  it('Leader_CanDrawAgain_BeforeTheReveal', async () => {
    await fresh('drawn', everyone());
    const r = await (await admin()).drawAction();
    expect(r.ok && r.outcome.ok).toBe(true);
    expect((await assignments()).length).toBe(6);
  });

  it('Leader_CannotDrawAgain_AfterTheReveal', async () => {
    await fresh('revealed', everyone());
    const before = await assignments();
    const r = await (await admin()).drawAction();
    expect(r).toEqual({ ok: false, error: 'Matches are revealed: there is no drawing again.' });
    expect(await assignments()).toEqual(before);
  });

  it('Database_RefusesADraw_AfterTheReveal_EvenCalledDirectly', async () => {
    await fresh('revealed', [solo1, solo2, solo3]);
    const pairs = [{ giver: solo1, recipient: solo3 }, { giver: solo3, recipient: solo2 }, { giver: solo2, recipient: solo1 }];
    const r = await sb.rpc('ss_draw', { p_exchange_id: exchangeId, p_pairs: pairs, p_household: [], p_actor_person_id: leader });
    expect(r.error?.message).toMatch(/SS_DRAW_NOT_ALLOWED/);
  });

  it('Database_RefusesADraw_ThatPairsSiblings', async () => {
    await fresh('open', [sib1, sib2, solo1]);
    const pairs = [{ giver: sib1, recipient: sib2 }, { giver: sib2, recipient: solo1 }, { giver: solo1, recipient: sib1 }];
    const [a, b] = sib1 < sib2 ? [sib1, sib2] : [sib2, sib1];
    const r = await sb.rpc('ss_draw', { p_exchange_id: exchangeId, p_pairs: pairs, p_household: [[a, b]], p_actor_person_id: leader });
    expect(r.error?.message).toMatch(/SS_DRAW_EXCLUDED/);
  });

  it('Database_RefusesADraw_ThatLeavesSomeoneOut', async () => {
    await fresh('open', everyone());
    const pairs = [{ giver: solo1, recipient: solo3 }, { giver: solo3, recipient: solo2 }, { giver: solo2, recipient: solo1 }];
    const r = await sb.rpc('ss_draw', { p_exchange_id: exchangeId, p_pairs: pairs, p_household: [], p_actor_person_id: leader });
    expect(r.error?.message).toMatch(/SS_DRAW_MISMATCH/);
  });

  it('Database_ClearsTheDraw_WhenAJoinLandsBesideIt', async () => {
    // What a request that loaded "open" just before the draw committed would write.
    await fresh('drawn', [sib1, kidB, solo1, solo2]);
    ok(await sb.from('ss_participants').insert({ exchange_id: exchangeId, person_id: solo3, joined_by_person_id: solo3 }));
    expect([await statusNow(), await assignments()]).toEqual(['open', []]);
  });

  it('Database_ClearsTheDraw_WhenAWithdrawalLandsBesideIt', async () => {
    await fresh('drawn', everyone());
    ok(await sb.from('ss_participants').update({ status: 'withdrawn' }).eq('exchange_id', exchangeId).eq('person_id', solo3));
    expect([await statusNow(), await assignments()]).toEqual(['open', []]);
  });

  it('Database_KeepsTheDraw_WhenOnlyAWishlistChanges', async () => {
    await fresh('drawn', everyone());
    asScout(solo1);
    await (await family()).saveSecretSantaAction({ scoutPersonId: solo1, wishlist: 'new idea', avoid: '' });
    expect([await statusNow(), (await assignments()).length]).toEqual(['drawn', 6]);
  });

  it('StaleRequest_CannotAddAScout_AfterTheReveal', async () => {
    await fresh('revealed', [sib1, kidB, solo1, solo2]);
    const stale = { ...(await exchange()), status: 'drawn' as const };
    await expect((await lib()).saveParticipation(sb, stale, { scoutPersonId: solo3, byPersonId: leader, wishlist: '', avoid: '', asLeader: true })).rejects.toThrow('Matches are revealed');
    expect(await participant(solo3)).toBeNull();
  });

  it('StaleRequest_CannotWithdrawAScout_AfterTheReveal', async () => {
    await fresh('revealed', [sib1, kidB, solo1, solo2]);
    const stale = { ...(await exchange()), status: 'drawn' as const };
    await expect((await lib()).withdraw(sb, stale, { scoutPersonId: solo1, asLeader: true })).rejects.toThrow('Matches are revealed');
    expect((await participant(solo1))?.status).toBe('active');
  });

  it('Leader_CannotReveal_ADrawThatDoesNotCoverEveryoneTakingPart', async () => {
    await fresh('drawn', everyone());
    ok(await sb.from('ss_assignments').delete().eq('exchange_id', exchangeId).eq('giver_person_id', solo1));
    const r = await (await admin()).revealAction();
    expect(r).toEqual({ ok: false, error: 'Someone joined or left since the draw. Draw again, then reveal.' });
    expect(await statusNow()).toBe('drawn');
  });

  it('LateJoin_ClearsTheDraw_SoALeaderDrawsAgain', async () => {
    await fresh('drawn', [sib1, kidB, solo1, solo2]);
    await (await admin()).addScoutAction(solo3);
    expect(await statusNow()).toBe('open');
    expect(await assignments()).toEqual([]);
  });

  it('RemovingAScout_ClearsTheDraw', async () => {
    await fresh('drawn', everyone());
    await (await admin()).removeScoutAction(solo3);
    expect(await statusNow()).toBe('open');
    expect(await assignments()).toEqual([]);
  });

  it('Leader_CannotReveal_BeforeDrawing', async () => {
    await fresh('open', everyone());
    asLeader();
    const r = await (await admin()).revealAction();
    expect(r).toEqual({ ok: false, error: 'There is no draw to reveal. Draw first.' });
  });
});

describe('who sees a match', () => {
  const everyone = () => [sib1, sib2, kidB, solo1, solo2, solo3];
  const cardsFor = async (viewer: { subjectKind: 'adult' | 'scout'; personId: number }, withMatches: boolean, client: SupabaseClient = sb) => {
    const l = await lib();
    return l.loadCards(client, await exchange(), await l.loadFamilyPool(sb, viewer), { withMatches });
  };

  it('Family_SeesNoMatch_WhileDrawnButNotRevealed', async () => {
    await fresh('drawn', everyone());
    const [card] = await cardsFor({ subjectKind: 'scout', personId: solo1 }, true);
    expect(card.match).toBeNull();
  });

  it('Scout_SeesTheirOwnMatch_AfterTheReveal_AsFirstNameAndInitial', async () => {
    await fresh('revealed', everyone());
    const mine = (await assignments()).find((r) => r.giver_person_id === solo1)!;
    const [card] = await cardsFor({ subjectKind: 'scout', personId: solo1 }, true);
    expect(card.match).toMatchObject({ wishlist: `wish of ${mine.recipient_person_id}`, recipientLeft: false });
    expect(card.match!.recipientName).toMatch(new RegExp(`^${FIRST} [A-Z]\\.$`));
  });

  it('Parent_SeesTheMatchOfEachOfTheirScouts_AndNobodyElses', async () => {
    await fresh('revealed', everyone());
    const cards = await cardsFor({ subjectKind: 'adult', personId: parentA }, true);
    expect(cards.map((c) => c.scout.personId).sort()).toEqual([sib1, sib2].sort());
    expect(cards.every((c) => c.match != null)).toBe(true);
  });

  it('ScoutNotTakingPart_SeesNoMatch', async () => {
    await fresh('revealed', [sib1, kidB, solo1, solo2]);
    const [card] = await cardsFor({ subjectKind: 'scout', personId: solo3 }, true);
    expect([card.participant, card.match]).toEqual([null, null]);
  });

  it('FamilyPage_ShowsAParentTheirScoutsMatches_AfterTheReveal', async () => {
    await fresh('revealed', everyone());
    asAdult(parentA);
    const { html, tables } = await renderFamilyPage();
    expect(html).toMatch(new RegExp(`is buying for <strong>${FIRST} [A-Z]\\.</strong>`));
    expect(tables).toContain('ss_assignments');
  });

  it('FamilyPage_InViewAsMode_ShowsNoMatch_AndNeverReadsTheMatches', async () => {
    await fresh('revealed', everyone());
    asAdult(parentA); // a leader with a family of their own, viewing as another family
    state.viewer = { kind: 'proxy', personId: kidB, name: 'x', switchOptions: [] };
    state.proxyFamily = [kidB, parentB];
    const { html, tables } = await renderFamilyPage(String(kidB));
    expect(html).toContain('The match is hidden in leader view.');
    expect(html).not.toContain('is buying for');
    expect(tables).not.toContain('ss_assignments');
  });

  it('FamilyPage_InViewAsMode_HidesWhatTheFamilyWrote', async () => {
    await fresh('open', [kidB]);
    state.viewer = { kind: 'proxy', personId: kidB, name: 'x', switchOptions: [] };
    state.proxyFamily = [kidB, parentB];
    const { html } = await renderFamilyPage(String(kidB));
    expect(html).not.toContain(`wish of ${kidB}`);
  });

  it('FamilyPage_AsksASignedOutVisitorToSignIn_AndReadsNothing', async () => {
    await fresh('revealed', everyone());
    const { html, tables } = await renderFamilyPage();
    expect(html).toContain('Sign in to join');
    expect(tables.filter((t) => t.startsWith('ss_'))).toEqual([]);
  });

  it('CardLoader_WithoutMatches_NeverReadsTheMatches', async () => {
    await fresh('revealed', everyone());
    const w = watched(sb);
    const cards = await cardsFor({ subjectKind: 'adult', personId: parentA }, false, w.client);
    expect(cards.map((c) => [c.participant?.status, c.match])).toEqual([['active', null], ['active', null]]);
    expect(w.tables).not.toContain('ss_assignments');
  });

  it('LeaderScreenLoader_NeverReadsTheMatches', async () => {
    await fresh('revealed', everyone());
    const w = watched(sb);
    const view = await (await lib()).loadAdminView(w.client, await exchange());
    expect(view.counts.joined).toBe(6);
    expect(w.tables).not.toContain('ss_assignments');
  });

  it('LeaderScreen_ListsThePairsALeaderKeepsApart', async () => {
    await fresh('open', everyone());
    asLeader();
    await (await admin()).addExclusionAction(solo2, solo1);
    const view = await (await lib()).loadAdminView(sb, await exchange());
    expect(view.manualExclusions.map((x) => [x.a.personId, x.b.personId].sort())).toEqual([[solo1, solo2].sort()]);
    expect(view.familyPairs).toBe(1);
  });

  it('Leader_CanRemoveAKeepApartPair', async () => {
    await fresh('open', everyone());
    asLeader();
    await (await admin()).addExclusionAction(solo1, solo2);
    await (await admin()).removeExclusionAction(solo2, solo1);
    expect((await (await lib()).loadAdminView(sb, await exchange())).manualExclusions).toEqual([]);
  });

  it('BreakGlass_IsRefused_WithoutAReason', async () => {
    await fresh('revealed', everyone());
    const r = await (await admin()).showMatchesAction('   ');
    expect(r).toEqual({ ok: false, error: 'Say why you need to see the matches.' });
  });

  it('BreakGlass_IsRefused_WithoutTheCapability', async () => {
    await fresh('revealed', everyone());
    asLeader(['roster.manage']);
    await expect((await admin()).showMatchesAction('a scout lost their slip')).rejects.toThrow(/requires/);
  });

  it('BreakGlass_ShowsEveryMatch_AndLeavesAnAuditRowWithTheReason', async () => {
    await fresh('revealed', everyone());
    await sb.from('audit_log').delete().eq('entity_type', 'ss_exchange').eq('entity_id', String(exchangeId)).eq('action', 'show_matches');
    const r = await (await admin()).showMatchesAction('a scout lost their slip');
    expect(r.ok && r.matches.length).toBe(6);
    const rows = ok(await sb.from('audit_log').select('actor_person_id, area, details').eq('entity_type', 'ss_exchange').eq('entity_id', String(exchangeId)).eq('action', 'show_matches'));
    expect(rows).toEqual([{ actor_person_id: leader, area: 'secret_santa', details: { reason: 'a scout lost their slip' } }]);
  });

  it('Database_RefusesTheMatchList_WithoutAReason_EvenCalledDirectly', async () => {
    await fresh('revealed', everyone());
    const r = await sb.rpc('ss_show_matches', { p_exchange_id: exchangeId, p_actor_person_id: leader, p_actor_label: 'x', p_reason: 'no' });
    expect(r.error?.message).toMatch(/SS_REASON_REQUIRED/);
  });
});

describe('after the reveal', () => {
  const everyone = () => [sib1, sib2, kidB, solo1, solo2, solo3];

  it('ScoutDropsOut_TheirRecipientIsMarkedForABackupGift_AndNobodyIsRedrawn', async () => {
    await fresh('revealed', everyone());
    const before = await assignments();
    const had = before.find((r) => r.giver_person_id === solo1)!.recipient_person_id;
    const r = await (await admin()).dropScoutAction(solo1);
    expect(r).toEqual({ ok: true });
    expect((await participant(solo1))?.status).toBe('dropped');
    expect((await participant(had))?.needs_backup_gift).toBe(true);
    expect(await assignments()).toEqual(before);
  });

  it('GiverOfADroppedScout_IsToldTheirScoutLeft', async () => {
    await fresh('revealed', everyone());
    const giver = (await assignments()).find((r) => r.recipient_person_id === solo2)!.giver_person_id;
    await (await admin()).dropScoutAction(solo2);
    const l = await lib();
    expect((await l.loadMatch(sb, await exchange(), giver))?.recipientLeft).toBe(true);
  });

  it('Leader_CannotAddOrRemoveScouts_AfterTheReveal', async () => {
    await fresh('revealed', [sib1, kidB, solo1, solo2]);
    const a = await (await admin()).addScoutAction(solo3);
    const b = await (await admin()).removeScoutAction(solo1);
    expect([a.ok, b.ok]).toEqual([false, false]);
    expect([await participant(solo3), (await participant(solo1))?.status]).toEqual([null, 'active']);
  });

  it('PastSeason_IsRefused_WhileTheExchangeIsNotClosed', async () => {
    await fresh('revealed', everyone());
    const l = await lib();
    await expect(l.loadPastSeason(sb, await exchange(), { personId: leader, label: 'Test Leader' })).rejects.toThrow(/not closed/);
  });

  it('PastSeason_ShowsEveryMatch_WithWhatTheRecipientAskedFor', async () => {
    await fresh('revealed', everyone());
    const pairs = await assignments();
    await closeForTest();
    const season = await (await lib()).loadPastSeason(sb, await exchange(), { personId: leader, label: 'Test Leader' });
    const solo1Gave = pairs.find((p) => p.giver_person_id === solo1)!.recipient_person_id;
    const row = season.matches.find((m) => m.giver.personId === solo1)!;
    expect([season.matches.length, row.recipient.personId, row.wishlist]).toEqual([6, solo1Gave, `wish of ${solo1Gave}`]);
  });

  it('PastSeason_MarksAScoutWhoDroppedOut', async () => {
    await fresh('revealed', everyone());
    await (await admin()).dropScoutAction(solo1);
    await closeForTest();
    const season = await (await lib()).loadPastSeason(sb, await exchange(), { personId: leader, label: 'Test Leader' });
    expect(season.matches.find((m) => m.giver.personId === solo1)?.giverDropped).toBe(true);
  });

  it('PastSeason_LeavesAnAuditRow', async () => {
    await fresh('revealed', everyone());
    await closeForTest();
    await sb.from('audit_log').delete().eq('entity_type', 'ss_exchange').eq('entity_id', String(exchangeId)).eq('action', 'show_matches');
    await (await lib()).loadPastSeason(sb, await exchange(), { personId: leader, label: 'Test Leader' });
    const rows = ok(await sb.from('audit_log').select('actor_person_id').eq('entity_type', 'ss_exchange').eq('entity_id', String(exchangeId)).eq('action', 'show_matches'));
    expect(rows).toEqual([{ actor_person_id: leader }]);
  });

  it('ClosedExchanges_ListsOnlyClosedOnes', async () => {
    await fresh('revealed', everyone());
    const l = await lib();
    const before = (await l.loadClosedExchanges(sb)).map((e) => e.id);
    await closeForTest();
    const after = (await l.loadClosedExchanges(sb)).map((e) => e.id);
    expect([before.includes(exchangeId), after.includes(exchangeId)]).toEqual([false, true]);
  });

  it('PastSeasonView_ListsWhoGaveToWhom', async () => {
    await fresh('revealed', everyone());
    await closeForTest();
    const season = await (await lib()).loadPastSeason(sb, await exchange(), { personId: leader, label: 'Test Leader' });
    const { PastSeasonView } = await import('../src/app/admin/(workspace)/secret-santa/past-season-view');
    const html = renderToStaticMarkup(PastSeasonView({ seasons: [season.exchange], season }));
    const m = season.matches[0];
    expect(html).toContain(`${m.giver.name}</td><td>${m.recipient.name}`);
  });

  it('DroppedScout_CannotRejoin', async () => {
    await fresh('revealed', everyone());
    await (await admin()).dropScoutAction(solo1);
    asScout(solo1);
    const r = await (await family()).saveSecretSantaAction({ scoutPersonId: solo1, wishlist: 'x', avoid: '' });
    expect(r.ok).toBe(false);
    expect((await participant(solo1))?.status).toBe('dropped');
  });
});

describe('the emails', () => {
  /** /admin/secret-santa as HTML. */
  async function renderLeaderScreen(params: { tab?: string; season?: string } = {}): Promise<string> {
    const { default: Page } = await import('../src/app/admin/(workspace)/secret-santa/page');
    return renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }));
  }

  it('LeaderScreen_PastSeasonsTab_ShowsAClosedSeasonsMatches', async () => {
    await fresh('revealed', [sib1, kidB, solo1, solo2]);
    await closeForTest();
    asLeader();
    const html = await renderLeaderScreen({ tab: 'past', season: String(exchangeId) });
    expect(html).toContain('Gave to');
  });

  it('LeaderScreen_ShowsTheTextOfBothEmails_BeforeEitherCanBeSent', async () => {
    await fresh('draft');
    asLeader();
    const html = await renderLeaderScreen();
    const texts = (await mail()).santaEmailTexts(await exchange(), null);
    // Line 3 of the plain text is the email's opening paragraph.
    const shown = (t: string) => html.includes(t.split(/\n/)[2]);
    expect([shown(texts.join.text), shown(texts.ready.text), html.includes(texts.join.subject), html.includes(texts.ready.subject)]).toEqual([true, true, true, true]);
  });

  it('EmailTextOnTheLeaderScreen_IsExactlyWhatTheMailerIsHanded', async () => {
    await fresh('open', [sib1]);
    asLeader();
    await (await admin()).emailAction('join', false);
    const e = await exchange();
    const texts = (await mail()).santaEmailTexts(e, await (await lib()).loadParty(sb, e.postId));
    expect([texts.join.subject, texts.join.text]).toEqual([state.mail.at(-1)!.subject, state.mail.at(-1)!.text]);
  });

  it('MatchReadyEmail_AsHandedToTheMailer_NamesNoScout', async () => {
    await fresh('revealed', [sib1, kidB, solo1, solo2]);
    asLeader();
    await (await admin()).emailAction('ready', false);
    const m = state.mail.at(-1)!;
    expect(`${m.subject}\n${m.html}\n${m.text}`).not.toContain(FIRST);
    expect([m.confirm, m.html.includes('/member/secret-santa')]).toEqual([false, true]);
  });

  it('JoinEmail_AsHandedToTheMailer_NamesNoScout', async () => {
    await fresh('open', [sib1]);
    asLeader();
    await (await admin()).emailAction('join', false);
    const m = state.mail.at(-1)!;
    expect(`${m.subject}\n${m.html}\n${m.text}`).not.toContain(FIRST);
  });

  it('JoinEmail_GoesToParentsAndToAScoutsOwnAddress', async () => {
    await fresh('open');
    const to = await (await mail()).santaAudience(sb, await exchange(), 'join');
    const mine = to.filter((a) => a.startsWith(FIRST.toLowerCase()));
    expect(mine).toEqual([`${FIRST.toLowerCase()}-parent-a@example.invalid`, `${FIRST.toLowerCase()}-parent-b@example.invalid`, `${FIRST.toLowerCase()}-parent-c@example.invalid`, `${FIRST.toLowerCase()}-sib1@example.invalid`]);
  });

  it('MatchReadyEmail_GoesOnlyToFamiliesTakingPart', async () => {
    await fresh('revealed', [kidB, solo1, solo2, solo3]);
    const to = await (await mail()).santaAudience(sb, await exchange(), 'ready');
    expect(to.filter((a) => a.startsWith(FIRST.toLowerCase()))).toEqual([`${FIRST.toLowerCase()}-parent-b@example.invalid`]);
  });

  it('Email_IsAPreview_UntilTheLeaderConfirms', async () => {
    await fresh('open');
    asLeader();
    const r = await (await admin()).emailAction('join', false);
    expect(r.ok && r.send.status).toBe('dry-run');
  });

  const parentA = () => `${FIRST.toLowerCase()}-parent-a@example.invalid`;
  const lastEmailRow = async () =>
    ok(await sb.from('audit_log').select('summary, details').eq('entity_type', 'ss_exchange').eq('entity_id', String(exchangeId)).eq('action', 'email').order('id', { ascending: false }).limit(1).single());

  it('PartlyFailedSend_IsLoggedWithTheAddressesItMissed', async () => {
    await fresh('open', [sib1]);
    asLeader();
    state.refuse = [parentA()];
    await (await admin()).emailAction('join', true);
    expect(((await lastEmailRow())!.details as { failed?: string[] }).failed).toEqual([parentA()]);
  });

  it('PartlyFailedSend_IsReportedAsAProblem_NotASuccess', async () => {
    await fresh('open', [sib1]);
    asLeader();
    state.refuse = [parentA()];
    const r = await (await admin()).emailAction('join', true);
    expect(r.ok && r.send.failed).toEqual([parentA()]);
  });

  it('SendToTheMissed_GoesOnlyToTheAddressesTheLastSendMissed', async () => {
    await fresh('open', [sib1]);
    asLeader();
    state.refuse = [parentA()];
    await (await admin()).emailAction('join', true);
    state.refuse = null;
    await (await admin()).emailAction('join', false, 'missed');
    expect(state.mail.at(-1)!.to).toEqual([parentA()]);
  });

  it('SendToTheMissed_IsRefused_WhenTheLastSendReachedEveryone', async () => {
    await fresh('open', [sib1]);
    asLeader();
    state.refuse = [];
    await (await admin()).emailAction('join', true);
    const r = await (await admin()).emailAction('join', false, 'missed');
    expect(r).toEqual({ ok: false, error: 'The last Join email reached everyone.' });
  });

  it('MissedAddresses_AreReadFromAnOlderLogNote', async () => {
    const { missedAddresses } = await mail();
    const note = '35 sent, 2 failed: a.b@x.org: Too many requests. You can only make 10 requests per second.; c@y.com: Too many requests.';
    expect(missedAddresses({ kind: 'join', note })).toEqual(['a.b@x.org', 'c@y.com']);
  });

  it('MatchReadyEmail_IsRefused_BeforeTheReveal', async () => {
    await fresh('drawn', [kidB, solo1, solo2, solo3]);
    asLeader();
    const r = await (await admin()).emailAction('ready', false);
    expect(r).toEqual({ ok: false, error: 'Reveal the matches before sending this email.' });
  });
});

describe('setup', () => {
  const setup = { name: 'x', postId: null as number | null, budgetMin: '20', budgetMax: '25', joinDate: '2093-12-08', joinTime: '21:00', revealDate: '', revealTime: '' };

  it('Leader_IsToldInWords_WhenTheBudgetIsATypo', async () => {
    asLeader();
    const r = await (await admin()).saveSetupAction({ ...setup, budgetMax: '250000' });
    expect(r).toEqual({ ok: false, error: 'The budget is too high: $1,000 at most.' });
  });

  it('Leader_IsToldInWords_WhenThePartyPostIsGone', async () => {
    asLeader();
    const r = await (await admin()).saveSetupAction({ ...setup, postId: 2147483000 });
    expect(r).toEqual({ ok: false, error: 'That post no longer exists. Pick the party again.' });
  });

  const wording = async () => {
    const { defaultWording } = await import('../src/lib/secret-santa-wording');
    return { join: defaultWording('join', false), ready: defaultWording('ready', false) };
  };
  const columns = async () => ok(await sb.from('ss_exchanges').select('join_subject, join_body, ready_subject, ready_body').eq('id', exchangeId).single());

  it('LeadersOwnWording_IsWhatTheMailerIsHanded', async () => {
    await fresh('open', [sib1]);
    asLeader();
    const w = await wording();
    await (await admin()).saveSetupAction({ ...setup, wording: { ...w, join: { subject: 'Gifts! Budget {budget}', body: 'Come join.\n\n{button}' } } });
    await (await admin()).emailAction('join', false);
    expect([state.mail.at(-1)!.subject, state.mail.at(-1)!.text.split('\n')[2]]).toEqual(['Gifts! Budget $20–$25', 'Come join.']);
  });

  it('WordingLeftAsTheDefault_IsStoredAsNone', async () => {
    await fresh('open');
    asLeader();
    await (await admin()).saveSetupAction({ ...setup, wording: await wording() });
    expect(await columns()).toEqual({ join_subject: null, join_body: null, ready_subject: null, ready_body: null });
  });

  it('SavingTheDefaultAgain_ClearsALeadersOwnWording', async () => {
    await fresh('open');
    asLeader();
    const w = await wording();
    await (await admin()).saveSetupAction({ ...setup, wording: { ...w, ready: { subject: 'Ready', body: 'Go look.' } } });
    await (await admin()).saveSetupAction({ ...setup, wording: w });
    expect((await columns())!.ready_subject).toBeNull();
  });

  it('Leader_IsToldInWords_WhenTheWordingHasAnUnknownPlaceholder', async () => {
    await fresh('open');
    asLeader();
    const w = await wording();
    const r = await (await admin()).saveSetupAction({ ...setup, wording: { ...w, ready: { subject: 'Ready', body: 'Hi {name}' } } });
    expect(r).toEqual({ ok: false, error: 'Match ready email: The site doesn’t know {name}. Fix or remove it.' });
  });

  it('Leader_WithoutTheCapability_CannotChangeTheSetup', async () => {
    asLeader(['posts.write']);
    await expect((await admin()).saveSetupAction(setup)).rejects.toThrow(/requires/);
  });
});
