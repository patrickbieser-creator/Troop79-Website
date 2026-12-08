import { describe, it, expect, beforeAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { fetchAdvancementCatalog, type AdvancementCatalog } from '../src/lib/advancement-catalog';
import { fetchPeopleLists, fetchMeetingLabels } from '../src/lib/people-lists';
import { loadUpcomingMeetings } from '../src/lib/meeting-board';
import { loadThisWeekData } from '../src/lib/this-week-db';
import { buildThisWeek, type ThisWeekInput } from '../src/lib/this-week';
import { teacherCardOf } from '../src/lib/teacher-email-card';
import { buildTeacherWeek } from '../src/lib/teacher-week';
import { buildPrintPlan, cardPlanRecord } from '../src/lib/meeting-print';
import { plannedKeyTest } from '../src/lib/past-meeting';

/**
 * Meeting Plan IV: on a meeting on the card plan, This week's groups are its clusters (kind 'cluster', key 'cl:A'),
 * so the teacher side (the Emails screen's teacher rows, the teacher email's card, the teacher's own page) reaches
 * cluster teachers. Read-only against the local mirror: the card plan is given in memory.
 */
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

let input: ThisWeekInput;
let catalog: AdvancementCatalog;
let a: number;
let b: number;
let teacher: number;

beforeAll(async () => {
  const [cat, lists, labels] = await Promise.all([fetchAdvancementCatalog(sb as never), fetchPeopleLists(sb), fetchMeetingLabels(sb)]);
  catalog = cat;
  const [meeting] = await loadUpcomingMeetings(sb, 1, '2026-01-01', labels);
  const base = (await loadThisWeekData(sb, meeting, lists, catalog)).input;
  [a, b] = base.scouts.filter((s) => s.intent !== 'not_coming').map((s) => s.personId);
  teacher = base.teachers.find((t) => t.kind === 'adult' && base.intents.get(t.personId) !== 'not_coming')!.personId;
  input = {
    ...base,
    cardPlan: {
      cards: [
        { key: 'tenderfoot-4b', cluster: 'A', scoutIds: [a] },
        { key: 'tenderfoot-4d', cluster: 'A', scoutIds: [a, b] },
        { key: 'scout-5', cluster: null, scoutIds: [b] }
      ],
      labels: { A: 'First aid' }
    },
    topicTeachers: [{ key: 'cl:A', personId: teacher, note: null, createdAt: '2026-01-01T00:00:00Z' }],
    teacherAnswers: [],
    teacherAsks: []
  };
});

describe('buildThisWeek on the card plan', () => {
  it('TheGroups_AreTheClusters', () => {
    const g = buildThisWeek(input).groups;
    expect(g.map((x) => [x.key, x.kind, x.title, x.columns.map((c) => c.key), x.members.map((m) => m.personId).sort()])).toEqual([
      ['cl:A', 'cluster', 'First aid', ['tenderfoot-4b', 'tenderfoot-4d'], [a, b].sort()]
    ]);
  });

  it('AClusterTeacher_IsOnTheClusterAsPlanned', () => {
    const g = buildThisWeek(input).groups[0];
    expect(g.teachers.map((t) => [t.personId, t.state])).toEqual([[teacher, 'planned']]);
  });

  it('AYesToTheCluster_ThenARecluster_ReadsChanged', () => {
    const at = { group: 'cl:A', itemKeys: ['tenderfoot-4b', 'tenderfoot-4d'], title: 'First aid' };
    const moved = { ...input.cardPlan!, cards: input.cardPlan!.cards.map((c) => (c.key === 'scout-5' ? { ...c, cluster: 'A' as const } : c)) };
    const answers = [{ personId: teacher, key: 'cl:A', answer: 'yes' as const, answeredAt: '2026-01-02T00:00:00Z', plan: at, note: null }];
    const states = [buildThisWeek({ ...input, teacherAnswers: answers }), buildThisWeek({ ...input, cardPlan: moved, teacherAnswers: answers })].map((v) => v.groups[0].teachers[0].state);
    expect(states).toEqual(['confirmed', 'changed']);
  });
});

describe('the teacher side on a cluster', () => {
  it('TheTeacherEmailsCard_NamesTheClustersRequirements', () => {
    const card = teacherCardOf(buildThisWeek(input), input, 'cl:A', catalog);
    expect([card?.title, card?.teacherIds, card?.codes.split(', ').length]).toEqual(['First aid', [teacher], 2]);
  });

  it('TheTeachersPage_ListsTheCluster', () => {
    const tw = buildThisWeek(input);
    const rows = { topicTeachers: input.topicTeachers.map((t) => ({ ...t, enteredByPersonId: null })), skillOffers: [] };
    const week = buildTeacherWeek(tw, rows, { personId: teacher, name: 'T', junior: false, intent: null }, catalog, 0, () => null, input.mergedBases);
    expect(week.mine.map((m) => m.key)).toEqual(['cl:A']);
  });
});

describe('the printed plan on the card plan', () => {
  it('HasASectionPerCluster_ThenNotInACluster', () => {
    const p = buildPrintPlan(buildThisWeek(input), { title: 't', dateLabel: 'd', printedAt: 'p' });
    expect(p.sections.map((s) => [s.title, s.columns.length])).toEqual([
      ['Cluster A · First aid', 2],
      ['Not in a cluster', 1]
    ]);
  });

  it('ABlank_WhereAScoutIsNotOnThatRequirement', () => {
    const sec = buildPrintPlan(buildThisWeek(input), { title: 't', dateLabel: 'd', printedAt: 'p' }).sections[0];
    const name = input.scouts.find((s) => s.personId === b)!.name;
    expect(sec.rows.find((r) => r.name.startsWith(name.split(' ')[0]))?.cells).toEqual(['none', 'todo']);
  });
});

describe('a past card-plan meeting', () => {
  it('TheRecord_ListsClustersThenLooseCards_WithTheirScouts', () => {
    const rec = cardPlanRecord(buildThisWeek(input));
    expect(rec.map((s) => [s.title, s.cards.map((c) => [c.code, c.names.length])])).toEqual([
      ['Cluster A · First aid', [['Tenderfoot 4b', 1], ['Tenderfoot 4d', 2]]],
      ['Not in a cluster', [['Scout 5', 1]]]
    ]);
  });

  it('Planned_IsWhatWasOnTheCards', () => {
    const planned = plannedKeyTest(input);
    expect(['tenderfoot-4b', 'scout-5', 'second-class-1a'].map(planned)).toEqual([true, true, false]);
  });
});

// QA (2026-12-08): the family's "This plan looks good" snapshots ('plan', the scout's cards); This week must compare like with like.
describe("a family's yes on the card plan", () => {
  const yes = (keys: string[]) => new Map([[a, { answeredAt: '2026-01-02T00:00:00Z', plan: { group: 'plan', itemKeys: [...keys].sort() } }]]);
  const stateOfA = (v: ReturnType<typeof buildThisWeek>) => v.sections.flatMap((s) => s.rows).find((p) => p.personId === a)?.state;

  it('RightAfterTheYes_ReadsConfirmed', () => {
    expect(stateOfA(buildThisWeek({ ...input, scoutAnswers: yes(['tenderfoot-4b', 'tenderfoot-4d']) }))).toBe('confirmed');
  });

  it('ACardAddedAfterTheYes_ReadsChanged', () => {
    const more = { ...input.cardPlan!, cards: input.cardPlan!.cards.map((c) => (c.key === 'scout-5' ? { ...c, scoutIds: [...c.scoutIds, a] } : c)) };
    expect(stateOfA(buildThisWeek({ ...input, cardPlan: more, scoutAnswers: yes(['tenderfoot-4b', 'tenderfoot-4d']) }))).toBe('changed');
  });
});
