import { describe, it, expect } from 'vitest';
import { buildMeetingPlan, type EngineInput, type EngineMbReqRow, type EngineRankReqRow } from '../src/lib/meeting-suggest/engine';
import { buildBoardData } from '../src/lib/plan-iv-board';

/**
 * Meeting Plan IV: the Board's data from one engine run (lib/plan-iv-board). Pure; a small troop: two new scouts
 * working on Tenderfoot (3a, 3b with 3b split in two parts), one First Class scout with First Aid started.
 */
const ranks = [
  { id: 'scout', display_name: 'Scout', sort_order: 1 },
  { id: 'tenderfoot', display_name: 'Tenderfoot', sort_order: 2 },
  { id: 'second-class', display_name: 'Second Class', sort_order: 3 },
  { id: 'first-class', display_name: 'First Class', sort_order: 4 },
  { id: 'star', display_name: 'Star', sort_order: 5 }
];
type Min = { teach_minutes?: number };
const rankReq = (id: number, code: string, parent: number | null = null, minutes?: number): EngineRankReqRow & Min => ({
  id, rank_id: 'tenderfoot', parent_id: parent, code, label: `Req ${code}`, complete_rule: 'all', complete_n: null, sort_order: id, class_codes: [], skill_id: null,
  ...(minutes == null ? {} : { teach_minutes: minutes })
});
const mbReq = (id: number, code: string, parent: number | null): EngineMbReqRow => ({
  id, mb_id: 'first-aid', parent_id: parent, code, label: `First Aid ${code}`, complete_rule: 'all', complete_n: null, sort_order: id, class_codes: []
});
const scout = (id: string, personId: number | null, rank: string | null): EngineInput['scouts'][number] => ({
  id, display_name: `Scout ${id}`, patrol: null, current_rank: rank, person_id: personId, graduation_year: 2030, junior_leader_override: null
});

function input(over: Partial<EngineInput> = {}): EngineInput {
  return {
    meetingDate: '2026-12-13',
    title: 'Test meeting',
    generatedAt: '2026-12-08T00:00:00.000Z',
    scouts: [scout('a', 11, 'scout'), scout('b', 12, 'scout'), scout('c', 13, 'first-class'), scout('z', null, 'scout')],
    ranks,
    rankReqs: [rankReq(1, '3a', null, 10), rankReq(2, '3b'), rankReq(3, '3b.1', 2, 5), rankReq(4, '3b.2', 2, 20)],
    mbs: [{ id: 'first-aid', name: 'First Aid', eagle: true }],
    mbReqs: [mbReq(10, '1', null), mbReq(13, '2', null)],
    mbProgress: [{ mb_id: 'first-aid', scout_id: 'c', awarded: false, has_any_req: true }],
    rankReqLedger: [{ scout_id: 'b', code: 'tenderfoot-3a' }],
    mbReqLedger: [{ scout_id: 'c', code: 'first-aid-1' }],
    skills: [],
    adults: [],
    teachingSkills: [],
    counselors: [],
    ...over
  } as EngineInput;
}
const board = (inp = input()) => buildBoardData(inp, buildMeetingPlan(inp));

describe('buildBoardData', () => {
  it('Scouts_AreKeyedByPersonId_OnesWithoutAPersonLeftOut', () => {
    expect(board().scouts.map((s) => s.personId)).toEqual([11, 12, 13]);
  });

  it('AScout_WorksOnTheNextRank', () => {
    expect(board().scouts.find((s) => s.personId === 11)?.workingOnRankId).toBe('tenderfoot');
  });

  it('ARequirementWithParts_TakesTheSumOfTheirMinutes', () => {
    expect(board().requirements.find((r) => r.key === 'tenderfoot-3b')?.minutes).toBe(25);
  });

  it('ARankRequirement_ReadsAsAbbreviationAndCode', () => {
    expect(board().requirements.find((r) => r.key === 'tenderfoot-3a')?.display).toBe('TF 3a');
  });

  it('EveryMeritBadgeTopLevelNumber_CanGoOnThePlan', () => {
    expect(board().requirements.filter((r) => r.kind === 'mb').map((r) => r.key)).toEqual(['first-aid-1', 'first-aid-2']);
  });

  it('ASignedOffRequirement_IsHad_NotNeeded', () => {
    const b = board();
    expect([b.has.includes('12|tenderfoot-3a'), b.needs.includes('12|tenderfoot-3a')]).toEqual([true, false]);
  });

  it('AStartedBadgesOpenNumber_IsNeeded', () => {
    expect(board().needs.includes('13|first-aid-2')).toBe(true);
  });

  it('Suggested_CarriesPersonIds', () => {
    const s = board().suggested.find((x) => x.key === 'tenderfoot-3a');
    expect(s?.scoutIds).toEqual([11]);
  });
});
