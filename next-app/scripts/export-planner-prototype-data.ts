/**
 * Writes prototypes/meeting-plan-IV/data.local.js: the real troop, as the Suggestions engine sees it today, in the
 * prototype's PLAN_DATA shape, so Patrick can try the Meeting Plan IV prototypes on scouts he knows.
 *
 *   npx tsx --env-file=.env.local scripts/export-planner-prototype-data.ts
 *
 * Read-only, and it refuses any database that is not the local one. The output holds scouts' names: it is gitignored
 * (the repository is public) and must never be committed.
 */

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { buildMeetingPlan, type EngineInput, type EngineMbReqRow, type EngineRankReqRow } from '../src/lib/meeting-suggest/engine';
import { buildReqTree, type ReqNode } from '../src/lib/mb-helpers';
import { mbNodeSatisfied, openRankTops, rankNodeSatisfied } from '../src/lib/rank-calculus';
import { planningState, topClasses } from '../src/lib/requirement-class';

const OUT = resolve(__dirname, '../../prototypes/meeting-plan-IV/data.local.js');
const MEETING_MINUTES = 60;
/** Ranks whose requirements are taught at meetings; Star and up work on merit badges. */
const SKILL_RANKS = ['scout', 'tenderfoot', 'second-class', 'first-class'];
const RANK_ABBR: Record<string, string> = { scout: 'SC', tenderfoot: 'TF', 'second-class': '2C', 'first-class': '1C', star: 'Star', life: 'Life', eagle: 'Eagle' };

type MinuteRow = { teach_minutes?: number | null };
type RankRow = EngineRankReqRow & MinuteRow;
type MbRow = EngineMbReqRow & MinuteRow;

function nextSunday(): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7 || 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A requirement with sub-requirements takes the sum of its leaves; otherwise its own (lib/meeting-board-picklist teachMinutes). */
function minutesOf<T extends MinuteRow & { id: number; parent_id: number | null; sort_order: number }>(node: ReqNode<T>): number {
  if (node.children.length === 0) return node.teach_minutes ?? 15;
  return node.children.reduce((n, c) => n + minutesOf(c), 0);
}

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url)) {
    console.error(`Refusing to run: ${url || '(no NEXT_PUBLIC_SUPABASE_URL)'} is not the local database.`);
    process.exit(1);
  }
  const sb = createClient(url, key, { auth: { persistSession: false } });

  /** PostgREST caps a read at 1000 rows: page every large table. */
  async function all<T>(table: string, columns: string, filter?: [string, string]): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; ; from += 1000) {
      let q = sb.from(table).select(columns);
      if (filter) q = q.eq(filter[0], filter[1]);
      const { data, error } = await q.order('id').range(from, from + 999);
      if (error) throw new Error(`${table}: ${error.message}`);
      out.push(...((data ?? []) as T[]));
      if (!data || data.length < 1000) return out;
    }
  }
  async function some<T>(table: string, columns: string, order?: string): Promise<T[]> {
    const q = sb.from(table).select(columns);
    const { data, error } = await (order ? q.order(order) : q);
    if (error) throw new Error(`${table}: ${error.message}`);
    return (data ?? []) as T[];
  }

  const [ranks, rankReqs, mbs, mbReqs, skills, classes, scoutRows, leaders, teachingSkills, counselors, rankLedger, mbLedger] = await Promise.all([
    some<EngineInput['ranks'][number]>('ranks', 'id, display_name, sort_order', 'sort_order'),
    some<RankRow>('rank_requirements', 'id, rank_id, parent_id, code, label, complete_rule, complete_n, sort_order, class_codes, skill_id, teach_minutes'),
    some<EngineInput['mbs'][number]>('merit_badges', 'id, name, eagle'),
    all<MbRow>('merit_badge_requirements', 'id, mb_id, parent_id, code, label, complete_rule, complete_n, sort_order, class_codes, teach_minutes'),
    some<EngineInput['skills'][number]>('skills', 'id, name, youth_teachable, sort_order', 'sort_order'),
    some<{ code: string; name: string }>('requirement_classes', 'code, name', 'sort_order'),
    some<EngineInput['scouts'][number]>('scouts', 'id, display_name, patrol, current_rank, person_id, graduation_year, junior_leader_override', 'display_name'),
    some<{ code: string; name: string; role: string | null; is_person: boolean; person_id: number | null }>('leaders', 'code, name, role, is_person, person_id'),
    some<EngineInput['teachingSkills'][number]>('teaching_skills', 'person_id, skill_id'),
    some<EngineInput['counselors'][number]>('merit_badge_counselors', 'mb_id, person_id, leader_code', 'sort_order'),
    all<{ scout_id: string; code: string }>('reportable_ledger', 'scout_id, code', ['kind', 'rank_requirement']),
    all<{ scout_id: string; code: string }>('reportable_ledger', 'scout_id, code', ['kind', 'merit_badge_requirement'])
  ]);

  // The roster the engine plans for: active scouts only (lib/meeting-suggest/load-input).
  const { data: activeIds, error: activeError } = await sb.from('scouts').select('id').eq('active', true);
  if (activeError) throw new Error(activeError.message);
  const active = new Set((activeIds ?? []).map((r) => r.id as string));
  // A db test that died mid-run leaves its `vitest-…` scouts in the local database: they are not the troop.
  const scouts = scoutRows.filter((s) => active.has(s.id) && !s.id.startsWith('vitest-'));

  const mbProgress: EngineInput['mbProgress'] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('mb_progress').select('mb_id, scout_id, awarded, has_any_req').order('mb_id').order('scout_id').range(from, from + 999);
    if (error) throw new Error(`mb_progress: ${error.message}`);
    mbProgress.push(...((data ?? []) as EngineInput['mbProgress']));
    if (!data || data.length < 1000) break;
  }

  const scoutPersonIds = new Set(scouts.map((s) => s.person_id).filter((id): id is number => id != null));
  const adultIds = [...new Set([...teachingSkills.map((t) => t.person_id), ...counselors.map((c) => c.person_id)])].filter(
    (id): id is number => id != null && !scoutPersonIds.has(id)
  );
  const { data: peopleRows, error: peopleError } = adultIds.length
    ? await sb.from('people').select('id, display_name').in('id', adultIds)
    : { data: [], error: null };
  if (peopleError) throw new Error(peopleError.message);
  const roleByPerson = new Map(leaders.filter((l) => l.is_person && l.person_id != null).map((l) => [l.person_id as number, l.role]));

  const meetingDate = nextSunday();
  const input: EngineInput = {
    meetingDate,
    title: 'Troop meeting',
    generatedAt: new Date().toISOString(),
    scouts,
    ranks,
    rankReqs,
    mbs,
    mbReqs,
    mbProgress,
    rankReqLedger: rankLedger,
    mbReqLedger: mbLedger,
    skills,
    adults: ((peopleRows ?? []) as { id: number; display_name: string }[]).map((p) => ({ personId: p.id, name: p.display_name, role: roleByPerson.get(p.id) ?? null })),
    teachingSkills,
    counselors,
    counselorSources: leaders.filter((l) => !l.is_person).map((l) => ({ code: l.code, name: l.name })),
    requirementClasses: classes
  };
  const payload = buildMeetingPlan(input);

  // ── the prototype's shape ────────────────────────────────────────────────
  const ranksSorted = [...ranks].sort((a, b) => a.sort_order - b.sort_order);
  const rankSort = new Map(ranksSorted.map((r) => [r.id, r.sort_order]));
  const rankName = new Map(ranksSorted.map((r) => [r.id, r.display_name]));
  const skillById = new Map(skills.map((s) => [s.id, s]));

  const rankTrees = new Map<string, ReqNode<RankRow>[]>();
  for (const r of ranksSorted) rankTrees.set(r.id, buildReqTree(rankReqs.filter((q) => q.rank_id === r.id)));
  const mbTrees = new Map<string, ReqNode<MbRow>[]>();

  const codesByScout = new Map<string, Set<string>>();
  for (const row of [...rankLedger, ...mbLedger]) {
    if (!codesByScout.has(row.scout_id)) codesByScout.set(row.scout_id, new Set());
    codesByScout.get(row.scout_id)!.add(row.code);
  }
  const codesOf = (id: string) => codesByScout.get(id) ?? new Set<string>();

  type Req = { key: string; code: string; kind: 'rank' | 'mb'; source: string; label: string; minutes: number | null; skill: string | null; youthTeachable: boolean; eagle?: boolean };
  const requirements = new Map<string, Req>();
  /** key → the node and its owner, for the has/needs walk. */
  const rankTopByKey = new Map<string, { rankId: string; node: ReqNode<RankRow> }>();
  const mbTopByKey = new Map<string, { mbId: string; node: ReqNode<MbRow> }>();

  for (const rankId of SKILL_RANKS) {
    for (const top of rankTrees.get(rankId) ?? []) {
      if (top.code.toLowerCase() === 'bor') continue;
      if (planningState(topClasses(top), 'meeting') !== 'fits') continue;
      const key = `${rankId}-${top.code}`;
      const skill = top.skill_id ? skillById.get(top.skill_id) : undefined;
      requirements.set(key, {
        key,
        code: `${RANK_ABBR[rankId] ?? rankId} ${top.code}`,
        kind: 'rank',
        source: rankName.get(rankId) ?? rankId,
        label: top.label,
        minutes: minutesOf(top),
        skill: skill?.name ?? null,
        youthTeachable: skill?.youth_teachable ?? false
      });
      rankTopByKey.set(key, { rankId, node: top });
    }
  }

  // What Suggestions proposes: every group session, and every one-scout suggestion that made no group.
  const suggestedByKey = new Map<string, Set<string>>();
  const addSuggested = (key: string | undefined, scoutId: string) => {
    if (!key) return;
    if (!suggestedByKey.has(key)) suggestedByKey.set(key, new Set());
    suggestedByKey.get(key)!.add(scoutId);
  };
  for (const session of payload.sessions) for (const s of session.scouts) addSuggested(session.key, s.id);
  for (const row of payload.byScout) for (const s of row.suggestions) addSuggested(s.key, row.scout.id);

  // Every merit badge's top-level requirements (the engine's unit: 'first-aid-2'), so + Requirement can put any of
  // them on the plan. Class tags never filter what a leader may add by hand.
  const mbRowsByMb = new Map<string, MbRow[]>();
  for (const row of mbReqs) mbRowsByMb.set(row.mb_id, [...(mbRowsByMb.get(row.mb_id) ?? []), row]);
  for (const mb of mbs) {
    const tree = buildReqTree(mbRowsByMb.get(mb.id) ?? []);
    mbTrees.set(mb.id, tree);
    for (const top of tree) {
      const key = `${mb.id}-${top.code}`;
      if (requirements.has(key)) continue;
      requirements.set(key, { key, code: `${mb.name} ${top.code}`, kind: 'mb', source: mb.name, label: top.label, minutes: minutesOf(top), skill: null, youthTeachable: false, eagle: mb.eagle });
      mbTopByKey.set(key, { mbId: mb.id, node: top });
    }
  }

  // A suggested rank requirement outside the four skill ranks (Star and up).
  for (const key of suggestedByKey.keys()) {
    if (requirements.has(key)) continue;
    const rankId = ranksSorted.map((r) => r.id).filter((id) => key.startsWith(`${id}-`)).sort((a, b) => b.length - a.length)[0];
    const top = rankId ? (rankTrees.get(rankId) ?? []).find((t) => `${rankId}-${t.code}` === key) : undefined;
    if (!rankId || !top) continue;
    const skill = top.skill_id ? skillById.get(top.skill_id) : undefined;
    requirements.set(key, { key, code: `${RANK_ABBR[rankId] ?? rankId} ${top.code}`, kind: 'rank', source: rankName.get(rankId) ?? rankId, label: top.label, minutes: minutesOf(top), skill: skill?.name ?? null, youthTeachable: skill?.youth_teachable ?? false });
    rankTopByKey.set(key, { rankId, node: top });
  }

  // A badge a scout has started and not earned is one they need; an earned badge is one they have, whole.
  const startedByScout = new Map<string, Set<string>>();
  const awardedByScout = new Map<string, Set<string>>();
  for (const p of mbProgress) {
    const into = p.awarded ? awardedByScout : p.has_any_req ? startedByScout : null;
    if (!into) continue;
    if (!into.has(p.scout_id)) into.set(p.scout_id, new Set());
    into.get(p.scout_id)!.add(p.mb_id);
  }

  const needs: { scoutId: string; key: string }[] = [];
  const has: { scoutId: string; key: string }[] = [];
  const nextRankOf = (current: string | null): string | null => {
    if (!current) return ranksSorted[0]?.id ?? null;
    const i = ranksSorted.findIndex((r) => r.id === current);
    return i >= 0 && i + 1 < ranksSorted.length ? ranksSorted[i + 1].id : null;
  };

  for (const scout of scouts) {
    const codes = codesOf(scout.id);
    const earned = scout.current_rank ? (rankSort.get(scout.current_rank) ?? -1) : -1;
    const next = nextRankOf(scout.current_rank);
    const openNext = new Set(next ? openRankTops(rankTrees.get(next) ?? [], next, codes).meeting.map((t) => `${next}-${t.code}`) : []);
    for (const [key, { rankId, node }] of rankTopByKey) {
      const done = (rankSort.get(rankId) ?? 0) <= earned || rankNodeSatisfied(node, rankId, codes);
      if (done) has.push({ scoutId: scout.id, key });
      else if (rankId === next ? openNext.has(key) : (rankSort.get(rankId) ?? 0) > earned && SKILL_RANKS.includes(rankId)) needs.push({ scoutId: scout.id, key });
    }
    const started = startedByScout.get(scout.id);
    const awarded = awardedByScout.get(scout.id);
    for (const [key, { mbId, node }] of mbTopByKey) {
      if (awarded?.has(mbId) || mbNodeSatisfied(node, mbId, codes)) has.push({ scoutId: scout.id, key });
      else if (started?.has(mbId) || suggestedByKey.get(key)?.has(scout.id)) needs.push({ scoutId: scout.id, key });
    }
  }

  const teachers = [
    ...payload.rosterAdults.map((a) => ({ id: `p${a.code}`, name: a.name, kind: 'adult' as const, skills: a.skills, answer: null })),
    ...payload.rosterScoutInstructors.map((s) => ({ id: `s${s.id}`, name: s.name, kind: 'scout' as const, skills: s.skills, answer: null }))
  ];

  const data = {
    meeting: { id: null, date: meetingDate, title: 'Troop meeting', minutes: MEETING_MINUTES },
    scouts: scouts.map((s) => {
      const next = nextRankOf(s.current_rank);
      return {
        id: s.id,
        name: s.display_name,
        rankLabel: s.current_rank ? (rankName.get(s.current_rank) ?? s.current_rank) : 'No rank',
        workingOn: next ? (rankName.get(next) ?? next) : null,
        patrol: s.patrol
      };
    }),
    requirements: [...requirements.values()],
    needs,
    has,
    suggested: [...suggestedByKey.entries()].filter(([key]) => requirements.has(key)).map(([key, ids]) => ({ key, scoutIds: [...ids] })),
    teachers
  };

  writeFileSync(OUT, `// Generated ${new Date().toISOString()} from the LOCAL database. Real names: never commit.\nwindow.PLAN_DATA = ${JSON.stringify(data, null, 1)};\n`);
  const dropped = [...suggestedByKey.keys()].filter((k) => !requirements.has(k));
  console.log(
    `wrote ${OUT}\n  scouts ${data.scouts.length} · requirements ${data.requirements.length} · suggested ${data.suggested.length} (` +
      `${data.suggested.reduce((n, s) => n + s.scoutIds.length, 0)} scout places) · needs ${needs.length} · has ${has.length} · teachers ${teachers.length}` +
      (dropped.length ? `\n  suggested keys with no catalog row (left out): ${dropped.join(', ')}` : '')
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
