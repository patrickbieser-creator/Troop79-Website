/**
 * Meeting Plan IV (Plans/Meeting-Plan-IV.md): the Board's view of the troop, from ONE Suggestions engine run. Pure.
 *
 *   scouts        active scouts with a person row, roster order, with the rank they work on
 *   requirements  every card the plan can hold: the four skill ranks' meeting requirements (class tags say "fits a
 *                 meeting"), any rank requirement Suggestions proposes, and every merit badge's top-level numbers
 *   needs / has   "personId|key": open for that scout / already signed off (a retake)
 *   suggested     what Suggestions proposes, card by card: the starting pile
 *
 * Ported from scripts/export-planner-prototype-data.ts (the prototype's data), keyed by person id instead of scout
 * id, because the plan tables hold people.
 */
import type { EngineInput, EngineMbReqRow, EngineRankReqRow, buildMeetingPlan } from '@/lib/meeting-suggest/engine';
import { buildReqTree, type ReqNode } from '@/lib/mb-helpers';
import { mbNodeSatisfied, openRankTops, rankNodeSatisfied } from '@/lib/rank-calculus';
import { planningState, topClasses } from '@/lib/requirement-class';
import type { CardRequirement } from '@/lib/plan-iv';

/** The troop's teaching time at a meeting, in minutes (the family page's budget, lib/group-split-proposal). */
export const PLAN_EVENING_MINUTES = 60;
/** Ranks whose requirements are taught at meetings; Star and up work on merit badges. */
const SKILL_RANKS = ['scout', 'tenderfoot', 'second-class', 'first-class'];
const RANK_ABBR: Record<string, string> = { scout: 'SC', tenderfoot: 'TF', 'second-class': '2C', 'first-class': '1C', star: 'Star', life: 'Life', eagle: 'Eagle' };
const DEFAULT_TEACH_MINUTES = 15;

export type BoardRequirement = CardRequirement & {
  /** 'TF 3a', 'First Aid 1' */
  display: string;
  /** 'Tenderfoot', 'First Aid' */
  source: string;
  label: string;
};

export type BoardScout = {
  personId: number;
  name: string;
  /** 'No rank', 'Scout', 'Tenderfoot' … */
  rankLabel: string;
  /** The rank they hold (null = none yet), for the chip's tint. */
  rankId: string | null;
  /** The rank they work on next. */
  workingOnRankId: string | null;
};

export type BoardData = {
  scouts: BoardScout[];
  requirements: BoardRequirement[];
  needs: string[];
  has: string[];
  suggested: { key: string; scoutIds: number[] }[];
};

type MinuteRow = { teach_minutes?: number | null };
type RankRow = EngineRankReqRow & MinuteRow;
type MbRow = EngineMbReqRow & MinuteRow;
type Payload = ReturnType<typeof buildMeetingPlan>;

/** A requirement with sub-requirements takes the sum of its leaves; otherwise its own (lib/meeting-board-picklist). */
function minutesOf<T extends MinuteRow & { id: number; parent_id: number | null; sort_order: number }>(node: ReqNode<T>): number {
  if (node.children.length === 0) return node.teach_minutes ?? DEFAULT_TEACH_MINUTES;
  return node.children.reduce((n, c) => n + minutesOf(c), 0);
}

export function buildBoardData(input: EngineInput, payload: Payload): BoardData {
  const ranksSorted = [...input.ranks].sort((a, b) => a.sort_order - b.sort_order);
  const rankSort = new Map(ranksSorted.map((r) => [r.id, r.sort_order]));
  const rankName = new Map(ranksSorted.map((r) => [r.id, r.display_name]));
  const rankReqs = input.rankReqs as RankRow[];
  const mbReqs = input.mbReqs as MbRow[];
  const scouts = input.scouts.filter((s): s is typeof s & { person_id: number } => s.person_id != null);
  const personOf = new Map(scouts.map((s) => [s.id, s.person_id]));

  const rankTrees = new Map<string, ReqNode<RankRow>[]>();
  for (const r of ranksSorted) rankTrees.set(r.id, buildReqTree(rankReqs.filter((q) => q.rank_id === r.id)));

  const codesByScout = new Map<string, Set<string>>();
  for (const row of [...input.rankReqLedger, ...input.mbReqLedger]) {
    if (!codesByScout.has(row.scout_id)) codesByScout.set(row.scout_id, new Set());
    codesByScout.get(row.scout_id)!.add(row.code);
  }
  const codesOf = (id: string) => codesByScout.get(id) ?? new Set<string>();

  const requirements = new Map<string, BoardRequirement>();
  const rankTopByKey = new Map<string, { rankId: string; node: ReqNode<RankRow> }>();
  const mbTopByKey = new Map<string, { mbId: string; node: ReqNode<MbRow> }>();
  const addRank = (rankId: string, top: ReqNode<RankRow>) => {
    const key = `${rankId}-${top.code}`;
    requirements.set(key, {
      key,
      kind: 'rank',
      rankId,
      code: top.code,
      minutes: minutesOf(top),
      display: `${RANK_ABBR[rankId] ?? rankId} ${top.code}`,
      source: rankName.get(rankId) ?? rankId,
      label: top.label
    });
    rankTopByKey.set(key, { rankId, node: top });
  };

  for (const rankId of SKILL_RANKS) {
    for (const top of rankTrees.get(rankId) ?? []) {
      if (top.code.toLowerCase() === 'bor') continue;
      if (planningState(topClasses(top), 'meeting') !== 'fits') continue;
      addRank(rankId, top);
    }
  }

  // What Suggestions proposes: every group session, and every one-scout suggestion that made no group.
  const suggestedByKey = new Map<string, Set<number>>();
  const addSuggested = (key: string | undefined, scoutId: string) => {
    const personId = personOf.get(scoutId);
    if (!key || personId == null) return;
    if (!suggestedByKey.has(key)) suggestedByKey.set(key, new Set());
    suggestedByKey.get(key)!.add(personId);
  };
  for (const session of payload.sessions) for (const s of session.scouts) addSuggested(session.key, s.id);
  for (const row of payload.byScout) for (const s of row.suggestions) addSuggested(s.key, row.scout.id);

  // Every merit badge's top-level requirements, so + Requirement can put any of them on the plan.
  const mbRowsByMb = new Map<string, MbRow[]>();
  for (const row of mbReqs) mbRowsByMb.set(row.mb_id, [...(mbRowsByMb.get(row.mb_id) ?? []), row]);
  for (const mb of input.mbs) {
    for (const top of buildReqTree(mbRowsByMb.get(mb.id) ?? [])) {
      const key = `${mb.id}-${top.code}`;
      if (requirements.has(key)) continue;
      requirements.set(key, { key, kind: 'mb', mbId: mb.id, mbName: mb.name, code: top.code, minutes: minutesOf(top), display: `${mb.name} ${top.code}`, source: mb.name, label: top.label });
      mbTopByKey.set(key, { mbId: mb.id, node: top });
    }
  }

  // A suggested rank requirement outside the four skill ranks (Star and up).
  for (const key of suggestedByKey.keys()) {
    if (requirements.has(key)) continue;
    const rankId = ranksSorted.map((r) => r.id).filter((id) => key.startsWith(`${id}-`)).sort((a, b) => b.length - a.length)[0];
    const top = rankId ? (rankTrees.get(rankId) ?? []).find((t) => `${rankId}-${t.code}` === key) : undefined;
    if (rankId && top) addRank(rankId, top);
  }

  const startedByScout = new Map<string, Set<string>>();
  const awardedByScout = new Map<string, Set<string>>();
  for (const p of input.mbProgress) {
    const into = p.awarded ? awardedByScout : p.has_any_req ? startedByScout : null;
    if (!into) continue;
    if (!into.has(p.scout_id)) into.set(p.scout_id, new Set());
    into.get(p.scout_id)!.add(p.mb_id);
  }
  const nextRankOf = (current: string | null): string | null => {
    if (!current) return ranksSorted[0]?.id ?? null;
    const i = ranksSorted.findIndex((r) => r.id === current);
    return i >= 0 && i + 1 < ranksSorted.length ? ranksSorted[i + 1].id : null;
  };

  const needs: string[] = [];
  const has: string[] = [];
  for (const scout of scouts) {
    const codes = codesOf(scout.id);
    const pid = scout.person_id;
    const earned = scout.current_rank ? (rankSort.get(scout.current_rank) ?? -1) : -1;
    const next = nextRankOf(scout.current_rank);
    const openNext = new Set(next ? openRankTops(rankTrees.get(next) ?? [], next, codes).meeting.map((t) => `${next}-${t.code}`) : []);
    for (const [key, { rankId, node }] of rankTopByKey) {
      const done = (rankSort.get(rankId) ?? 0) <= earned || rankNodeSatisfied(node, rankId, codes);
      if (done) has.push(`${pid}|${key}`);
      else if (rankId === next ? openNext.has(key) : (rankSort.get(rankId) ?? 0) > earned && SKILL_RANKS.includes(rankId)) needs.push(`${pid}|${key}`);
    }
    const started = startedByScout.get(scout.id);
    const awarded = awardedByScout.get(scout.id);
    for (const [key, { mbId, node }] of mbTopByKey) {
      if (awarded?.has(mbId) || mbNodeSatisfied(node, mbId, codes)) has.push(`${pid}|${key}`);
      else if (started?.has(mbId) || suggestedByKey.get(key)?.has(pid)) needs.push(`${pid}|${key}`);
    }
  }

  return {
    scouts: scouts.map((s) => {
      const next = nextRankOf(s.current_rank);
      return { personId: s.person_id, name: s.display_name, rankLabel: s.current_rank ? (rankName.get(s.current_rank) ?? s.current_rank) : 'No rank', rankId: s.current_rank, workingOnRankId: next };
    }),
    requirements: [...requirements.values()],
    needs,
    has,
    suggested: [...suggestedByKey.entries()].filter(([key]) => requirements.has(key)).map(([key, ids]) => ({ key, scoutIds: [...ids] }))
  };
}
