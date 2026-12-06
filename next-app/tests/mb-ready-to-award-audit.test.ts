import { describe, it, expect } from 'vitest';
import { findReadyBadges, type MbCatalog } from '@/app/admin/(workspace)/advancement/audits/checks/mb-ready-to-award';
import type { AuditInput, AuditLedgerRow } from '@/app/admin/(workspace)/advancement/audits/audit-input';

/**
 * Merit badges ready to award (Patrick, 2026-12-06): "all requirements for a merit badge have been completed, but the
 * merit badge is not yet marked as completed" — a dozen scouts finished every Climbing requirement and nothing
 * flagged it. Completeness follows the catalog tree's complete_rule, the same evaluator the Library's progress grid
 * uses. Pure: the check reads an in-memory snapshot and an injected catalog.
 */

const S = 'zz-mbready';
let nextId = 1;
const row = (kind: AuditLedgerRow['kind'], code: string, date: string, by: string | null = 'KPD'): AuditLedgerRow => ({
  id: nextId++,
  scout_id: S,
  kind,
  code,
  label: null,
  date,
  by,
  qty: 1,
  unit: 'complete',
  notes: null,
  entered_by: 'vitest',
  entered_at: `${date}T12:00:00Z`,
  calendar_entry_id: null
});
const req = (code: string, date = '2026-11-08', by: string | null = 'KPD') => row('merit_badge_requirement', code, date, by);
const award = (mbId: string) => row('merit_badge_award', `MB:${mbId}`, '2026-11-20');

// zz-knots: 1 (all of 1a, 1b), 2 (any 1 of 2a, 2b), 3 (single).
// zz-first-aid: a dashed id, so the code split must use the last dash.
let reqId = 1;
const r = (mb_id: string, code: string, parent_id: number | null, complete_rule: 'all' | 'any' | 'n-of' = 'all', complete_n: number | null = null) => ({
  id: reqId++,
  mb_id,
  parent_id,
  code,
  label: `Label ${code}`,
  complete_rule,
  complete_n,
  sort_order: reqId
});
const k1 = r('zz-knots', '1', null);
const k2 = r('zz-knots', '2', null, 'any');
// zz-arch: requirement codes with their own dash (Archery's 5a-a), so the badge id is the longest catalog match.
const a5 = r('zz-arch', '5a', null);
const catalog: MbCatalog = {
  badges: [
    { id: 'zz-arch', name: 'ZZ Archery', eagle: false },
    { id: 'zz-knots', name: 'ZZ Knots', eagle: false },
    { id: 'zz-first-aid', name: 'ZZ First Aid', eagle: true }
  ],
  requirements: [
    k1,
    r('zz-knots', '1a', k1.id),
    r('zz-knots', '1b', k1.id),
    k2,
    r('zz-knots', '2a', k2.id),
    r('zz-knots', '2b', k2.id),
    r('zz-knots', '3', null),
    r('zz-first-aid', '1', null),
    r('zz-first-aid', '2', null),
    a5,
    r('zz-arch', '5a-a', a5.id),
    r('zz-arch', '5a-b', a5.id)
  ]
};

function input(ledger: AuditLedgerRow[], active = true): AuditInput {
  return {
    supabase: null as unknown as AuditInput['supabase'],
    scouts: [{ id: S, display_name: 'ZZ Ready', active, person_id: null }],
    rankRequirements: [],
    ledger
  };
}
const knotsDone = () => [req('zz-knots-1a'), req('zz-knots-1b'), req('zz-knots-2b'), req('zz-knots-3', '2026-11-15', 'LMP')];
const flagged = (ledger: AuditLedgerRow[], active = true) =>
  findReadyBadges(input(ledger, active), catalog).flatMap((f) => f.missing.map((m) => m.code)).sort();

describe('merit badges ready to award', () => {
  it('MbReady_FlagsABadge_WhenEveryRequirementIsMetAndNoAward', () => {
    expect(flagged(knotsDone())).toEqual(['MB:zz-knots']);
  });

  it('MbReady_SkipsABadge_ThatIsAlreadyAwarded', () => {
    expect(flagged([...knotsDone(), award('zz-knots')])).toEqual([]);
  });

  it('MbReady_SkipsABadge_WithARequirementStillOpen', () => {
    expect(flagged([req('zz-knots-1a'), req('zz-knots-2a'), req('zz-knots-3')])).toEqual([]);
  });

  it('MbReady_CountsAParentSignedOffAsAWhole', () => {
    expect(flagged([req('zz-knots-1'), req('zz-knots-2'), req('zz-knots-3')])).toEqual(['MB:zz-knots']);
  });

  it('MbReady_SplitsDashedBadgeIdsOnTheLastDash', () => {
    expect(flagged([req('zz-first-aid-1'), req('zz-first-aid-2')])).toEqual(['MB:zz-first-aid']);
  });

  it('MbReady_ReadsRequirementCodesThatContainADash', () => {
    expect(flagged([req('zz-arch-5a-a'), req('zz-arch-5a-b')])).toEqual(['MB:zz-arch']);
  });

  it('MbReady_AppliesANestedChoiceRule', () => {
    // zz-nest 1 = all of {1a, 1b (any 2 of x, y, z)}
    const n1 = r('zz-nest', '1', null);
    const n1b = r('zz-nest', '1b', n1.id, 'n-of', 2);
    const nested: MbCatalog = {
      badges: [{ id: 'zz-nest', name: 'ZZ Nest', eagle: false }],
      requirements: [n1, r('zz-nest', '1a', n1.id), n1b, r('zz-nest', 'x', n1b.id), r('zz-nest', 'y', n1b.id), r('zz-nest', 'z', n1b.id)]
    };
    const ready = (codes: string[]) => findReadyBadges(input(codes.map((c) => req(`zz-nest-${c}`))), nested).length;
    expect([ready(['1a', 'x']), ready(['1a', 'x', 'z'])]).toEqual([0, 1]);
  });

  it('MbReady_SkipsInactiveScouts', () => {
    expect(flagged(knotsDone(), false)).toEqual([]);
  });

  it('MbReady_DefaultsTheAwardDateToTheLastRequirementDate', () => {
    expect(findReadyBadges(input(knotsDone()), catalog)[0].qualifyingDate).toBe('2026-11-15');
  });

  it('MbReady_MarksTheFillInAsAMeritBadgeAward', () => {
    expect(findReadyBadges(input(knotsDone()), catalog)[0].missing[0].kind).toBe('merit_badge_award');
  });

  it('MbReady_LabelsTheAwardAsFastEntryDoes_WithAStarWhenEagleRequired', () => {
    const labels = [findReadyBadges(input(knotsDone()), catalog), findReadyBadges(input([req('zz-first-aid-1'), req('zz-first-aid-2')]), catalog)].map((f) => f[0].missing[0].label);
    expect(labels).toEqual(['ZZ Knots — Merit Badge Earned', 'ZZ First Aid — Merit Badge Earned ★']);
  });

  it('MbReady_NamesWhoSignedTheRequirements', () => {
    expect(findReadyBadges(input(knotsDone()), catalog)[0].detailLines).toEqual(['Requirements signed by KPD, LMP']);
  });
});
