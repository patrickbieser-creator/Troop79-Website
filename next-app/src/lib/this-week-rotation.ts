/**
 * Station rotations on This week (Plans/Planner-Station-Rotations.md): the rotation's part of the view model. When
 * Stations is on and every station comes from one merit badge, the station focus sets leave the ordinary groups and
 * every scout without the badge goes into a rotation group (lib/station-rotation); holders, unassigned and teaching
 * scouts stay on today's placement. Pure and serializable.
 */
import type { AdvancementCatalog, CatalogMeritBadgeRequirement } from '@/lib/advancement-catalog';
import type { FocusProgress, ScoutRole } from '@/lib/focus-plan';
import { buildStationRotation } from '@/lib/station-rotation';
import { buildCatchUpRound } from '@/lib/station-catch-up';
import type { MeetingRotation } from '@/lib/station-rotation-db';
import type { TeacherPerson } from '@/lib/meeting-board-teach';
import type { Intent } from '@/lib/meeting-board-shared';
import type { TwTeacher } from '@/lib/this-week';

type Catalog = Pick<AdvancementCatalog, 'ranks' | 'meritBadges' | 'meritBadgeRequirements'>;

export interface TwRotationPerson {
  personId: number;
  name: string;
  rank: string | null;
  rankName: string;
  /** Their answer to "Coming Sunday?": Live at the meeting leaves out who can't come. */
  intent?: Intent | null;
}

export interface TwRotationStation {
  key: string;
  title: string;
  goalMinutes: number | null;
  /** The checklist cells: the station's leaf requirements, in catalog order. */
  cells: { key: string; code: string; label: string }[];
  /** Who teaches it all evening, with their plan state (filled in by This week). */
  teachers: (Pick<TwTeacher, 'personId' | 'name'> & Partial<TwTeacher>)[];
  /** Who could teach it: the badge's counselors first (filled in by This week). */
  candidates?: TwTeacher[];
  /** Who said No to this station (now off it). */
  saidNo?: { personId: number; name: string; note: string | null; enteredBy?: string }[];
}

export interface TwRotationMember extends TwRotationPerson {
  /** Cells signed off. */
  done: string[];
  /** Station keys the scout has finished: they stay with the group and can help there (a hint only). */
  helperAt: string[];
  /** A planner moved them into this group (a catch-up night: chose a station for them). */
  hand?: boolean;
  /** Catch-up nights: the station key they visit each round, null = free that round. */
  route?: (string | null)[];
  /** Station rotations step 4: what else they're in tonight, by title ("Also in: …"). */
  also?: string[];
}

export interface TwRotationGroup {
  number: number;
  name: string;
  /** The quiet subtitle: the ranks the draft seeded the group from. */
  seededFrom: string;
  members: TwRotationMember[];
}

export interface TwRotation {
  on: boolean;
  /** Why the rotation isn't running although the switch is on: no stations, or stations from more than one badge. */
  problem: 'empty' | 'mixed' | null;
  badgeId: string | null;
  badgeName: string | null;
  stations: TwRotationStation[];
  groups: TwRotationGroup[];
  /** rounds[r][g] = the station index group g visits in round r; -1 = free that round (catch-up nights). */
  rounds: number[][];
  /** Station catch-up rounds: the night's round count (null = full) and whether fewer rounds than stations is running. */
  roundCount?: number | null;
  catchUp?: boolean;
  /** Catch-up nights: each scout's stations with open work, by personId (what Move offers); holders absent. */
  catchUpNeeds?: Record<number, string[]>;
  roundMinutes: number | null;
  totalMinutes: number | null;
}

export interface RotationIn {
  catalog: Catalog;
  rotation: MeetingRotation | undefined;
  /** The night's focus sets with their frozen items. */
  focus: readonly { key: string; title: string; members: readonly string[] }[];
  scouts: readonly { personId: number; scoutId: string; name: string; currentRank: string | null; intent: null | string }[];
  progress: ReadonlyMap<string, FocusProgress>;
  roles: ReadonlyMap<number, ScoutRole>;
  /** Planners' moves into rotation Group N, by personId. */
  moves?: ReadonlyMap<number, number>;
  /** Catch-up nights: planners' station choice per round (1-based), by personId. */
  catchUpMoves?: ReadonlyMap<number, ReadonlyMap<number, string>>;
  topicTeachers: readonly { key: string; personId: number }[];
  teachers: readonly TeacherPerson[];
  /** The display name for a person row (This week's boardName). */
  nameOf: (name: string) => string;
  /** A teacher's display name (This week's teacherName for the admin audience). */
  teacherNameOf: (p: TeacherPerson) => string;
}

export interface RotationOut {
  view: TwRotation | null;
  /** Focus keys that are stations while the rotation runs: they leave the ordinary groups. */
  stationKeys: ReadonlySet<string>;
  /** Scouts in a rotation group: they leave the ordinary placement. */
  rotating: ReadonlySet<number>;
}

const NEW_SCOUT = 'New scout';

/** The badge a requirement key belongs to: the longest badge id that names one of its requirements. */
function badgeOf(key: string, reqs: readonly CatalogMeritBadgeRequirement[], mbIds: readonly string[]): string | null {
  return mbIds.find((id) => key.startsWith(`${id}-`) && reqs.some((q) => q.mb_id === id && `${id}-${q.code}` === key)) ?? null;
}

export function rotationOf(input: RotationIn): RotationOut {
  const none: RotationOut = { view: null, stationKeys: new Set(), rotating: new Set() };
  const r = input.rotation;
  if (!r) return none;
  const { catalog } = input;
  const focusBy = new Map(input.focus.map((f) => [f.key, f]));
  const stationsIn = r.stations.filter((s) => focusBy.has(s.key));
  const mbIds = catalog.meritBadges.map((m) => m.id).sort((a, b) => b.length - a.length);
  const badges = new Set(stationsIn.flatMap((s) => focusBy.get(s.key)!.members.map((k) => badgeOf(k, catalog.meritBadgeRequirements, mbIds))));
  const badgeId = badges.size === 1 && !badges.has(null) ? [...badges][0]! : null;
  const problem: TwRotation['problem'] = !r.on ? null : !stationsIn.length ? 'empty' : badgeId === null ? 'mixed' : null;

  const rankName = new Map(catalog.ranks.map((x) => [x.id, x.display_name]));
  const teacherBy = new Map(input.teachers.map((t) => [t.personId, t]));
  const reqByKey = new Map(catalog.meritBadgeRequirements.map((q) => [`${q.mb_id}-${q.code}`, q]));

  const shared = {
    ranks: catalog.ranks,
    mbReqs: badgeId ? catalog.meritBadgeRequirements.filter((q) => q.mb_id === badgeId) : [],
    badgeId: badgeId ?? '',
    stations: stationsIn.map((s) => ({ topicKey: s.key, name: s.title, goalMinutes: s.goalMinutes, itemKeys: focusBy.get(s.key)!.members })),
    scouts: input.scouts.map((s) => ({ personId: s.personId, scoutId: s.scoutId, name: s.name, currentRank: s.currentRank, intent: null })),
    progress: input.progress,
    roles: input.roles
  };
  // Station catch-up rounds: fewer rounds than stations places scouts one by one where they still need work; a full
  // count (or none) is the full rotation, unchanged.
  const catchUp = r.rounds != null && r.rounds < stationsIn.length;
  const engine = catchUp ? buildCatchUpRound({ ...shared, rounds: r.rounds!, catchUpMoves: input.catchUpMoves }) : buildStationRotation({ ...shared, moves: input.moves });
  const running = r.on && problem === null;
  const scoutBy = new Map(input.scouts.map((s) => [s.personId, s]));
  const person = (id: number): TwRotationPerson => {
    const s = scoutBy.get(id)!;
    return { personId: id, name: input.nameOf(s.name), rank: s.currentRank, rankName: s.currentRank ? (rankName.get(s.currentRank) ?? s.currentRank) : NEW_SCOUT, intent: (s.intent as Intent | null) ?? null };
  };
  const rowBy = new Map(engine.rows.map((x) => [x.personId, x]));

  const view: TwRotation = {
    on: r.on,
    problem,
    badgeId,
    badgeName: badgeId ? (catalog.meritBadges.find((m) => m.id === badgeId)?.name ?? badgeId) : null,
    stations: (running ? engine.stations : stationsIn.map((s) => ({ topicKey: s.key, name: s.title, goalMinutes: s.goalMinutes, cells: [] as string[] }))).map((s) => ({
      key: s.topicKey,
      title: s.name,
      goalMinutes: s.goalMinutes,
      cells: s.cells.map((k) => ({ key: k, code: reqByKey.get(k)?.code ?? k, label: reqByKey.get(k)?.label ?? '' })),
      teachers: input.topicTeachers
        .filter((t) => t.key === s.topicKey && teacherBy.has(t.personId))
        .map((t) => ({ personId: t.personId, name: input.teacherNameOf(teacherBy.get(t.personId)!) }))
    })),
    groups: running
      ? engine.groups.map((g) => ({
          number: g.number,
          name: g.name,
          seededFrom: g.seededFrom,
          members: g.members.map((id) => ({
            ...person(id),
            done: rowBy.get(id)?.done ?? [],
            helperAt: rowBy.get(id)?.helperAt ?? [],
            hand: rowBy.get(id)?.hand ?? false,
            also: [] as string[],
            ...(catchUp ? { route: rowBy.get(id)?.route ?? [] } : {})
          }))
        }))
      : [],
    rounds: running ? engine.rounds.map((x) => x.stationOf) : [],
    roundCount: r.rounds ?? null,
    catchUp: running && catchUp,
    ...(running && catchUp
      ? {
          catchUpNeeds: Object.fromEntries(
            input.scouts.flatMap((s) => {
              const p = input.progress.get(s.scoutId);
              if (p?.awardedMbs?.has(badgeId!)) return [];
              return [[s.personId, engine.stations.filter((st) => st.cells.some((c) => !p?.mbCodes.has(c))).map((st) => st.topicKey)]];
            })
          )
        }
      : {}),
    roundMinutes: running ? engine.roundMinutes : null,
    totalMinutes: running ? engine.totalMinutes : null
  };
  return {
    view,
    stationKeys: running ? new Set(stationsIn.map((s) => s.key)) : new Set(),
    rotating: running ? new Set(engine.groups.flatMap((g) => g.members)) : new Set()
  };
}
