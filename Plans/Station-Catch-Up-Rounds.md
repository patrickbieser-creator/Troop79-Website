# Station catch-up rounds

**Status:** Shipped 2026-11-29 (v1.276.1) except saved plans carrying rounds
**Parked:** 2026-11-29
**Priority:** High (recurring: every multi-night badge)

## Overview

Stations today means a full rotation: rank-seeded groups visit every station, one round each (lib/station-rotation.ts).
Add a **Rounds** count to Stations. Rounds = number of stations keeps today's rotation exactly. Fewer rounds is a
catch-up night: each scout is placed one by one in only the stations where they still have open work, at most one
station per round, with headcounts balanced across stations.

## Problem / Opportunity

Climbing ran as 3 stations on Nov 8 and the third round didn't happen. On Nov 29 (one round), the full rotation would
send rank groups to stations some members had finished and couldn't give each scout the one station they still need.
Multi-night badges make this a recurring problem.

## Decisions (Patrick, 2026-11-29)

- One slot = one station per scout per round.
- Needs a station = any open requirement among the station's cells (even one, e.g. only 7e). Earned badge = needs nothing.
- Placed **one by one**, not as rank groups. A station's group tonight is whoever's placed there.
- More needed stations than rounds → **balance headcounts** across stations.
- Scouts needing none of the stations → **normal placement** (rank groups / next badge, buildFocusPlan rules).
- Switch = a **Rounds** choice on Stations (1…N), not a third mode. Full = today's model, untouched.
- Tonight drawer Move offers **only stations the scout needs**.
- Station card unchanged (today's checklist: all of the station's cells, done green).
- Printable per-station sign-off sheet: **later** (separate plan).
- The Nov 8 sign-offs that are missing (climbing 3, 4a, 4c, 4d, 7e open for everyone) are Patrick's, entered in Fast Entry.

## Acceptance Criteria

- [ ] A Stations meeting can be set to 1…N rounds; default (null) = N = today's behaviour, byte-for-byte.
- [ ] With rounds < N, each non-holder scout gets min(rounds, stations needed) stations, never one they don't need,
      never the same station twice, at most one per round.
- [ ] Per round, station headcounts differ by at most 1 when the needs allow it; a scout who needs exactly one station
      always gets it.
- [ ] A scout needing no station falls to normal placement (shows in the ordinary groups, not the rotation).
- [ ] Hand moves pick a needed station (per round when rounds > 1); a move outranks balancing; a move to a station the
      scout no longer needs falls back to placement.
- [ ] Teach / none / group / request roles behave as they do in a full rotation.
- [ ] The family emails show the scout's station(s) for the round(s); saved plans carry the rounds setting (never
      people, D-475).

## Test Plan

- [ ] `CatchUp_FullRounds_MatchesTodayRotation` (null and N give identical output)
- [ ] `CatchUp_OneRound_PlacesEachScoutAtOneNeededStation`
- [ ] `CatchUp_OneRound_NeverPlacesAScoutAtAStationTheyFinished`
- [ ] `CatchUp_OneRound_ScoutNeedingOneStation_AlwaysGetsIt`
- [ ] `CatchUp_OneRound_BalancesHeadcounts_WhenScoutsNeedSeveral`
- [ ] `CatchUp_TwoRounds_NoRepeatStation_AndBalancedEachRound`
- [ ] `CatchUp_ScoutNeedingNothing_FallsToNormalPlacement`
- [ ] `CatchUp_BadgeHolder_StaysAHolder`
- [ ] `CatchUp_HandMove_ToNeededStation_OutranksBalancing`
- [ ] `CatchUp_HandMove_ToStationNoLongerNeeded_FallsBack`
- [ ] `CatchUp_TeachAndNoneRoles_LeaveTheRotation`
- [ ] Rounds setting round-trip (db test) + RPC refuses rounds outside 1…N

## Technical Approach

Tech-lead review 2026-11-29: GO.
- **Schema:** `meeting_rotations.rounds smallint null` (null = full); RPC `meeting_set_rounds` behind
  `_meeting_seed_guard`, refuses outside 1..N, bumps updated_at. Engine treats rounds >= N as full (survives station
  deletes/reorders). New `meeting_catchup_moves(calendar_entry_id, person_id, round_number, topic_id FK cascade,
  set_by_person_id, set_at)` PK (entry, person, round): keyed by topic_id, not position. `meeting_rotation_moves` is
  not reused: it means "join Group n". Add to merge_people + meeting_board_stamp; RLS, revoke, set_at_from_1900.
- **Engine:** sibling `lib/station-catch-up.ts` `buildCatchUpRound`, returns a compatible StationRotation (groups =
  scouts with the same route; one round → group g = station g); optional `route` on RotationRow. station-rotation.ts
  untouched; `rotationOf` dispatches when rounds < N.
- **Needs nothing:** not in `rotating`, so this-week.ts focusInputOf hands them to buildFocusPlan as today.
- **Balancing:** needs per scout → pin valid hand moves → k' = min(k, needs) → most-constrained first (needs asc, roster
  order) → lowest-load stations, ties by station order → per-round repair (k=1: augmenting path, exact).
- **Consumers:** station-rotation-db, this-week-db, this-week-rotation, this-week.ts (per-station members),
  family-week stationPlanOf (route), this-week-stations.tsx (RotationGrid + Rounds control), this-week-live,
  meeting-print, person-drawer, planner-place, this-week-actions (set rounds, catch-up move), saved-plans(+shared)
  carry `rounds` in criteria.
- **Risk to test:** removing station sets from focus can remove the badge group a needs-nothing scout would fall back
  to: they then go to rank groups (acceptable as "normal placement").

## Implementation Steps

1. Migration (rounds column + RPC); waits on a branch until Patrick says ship (D-404).
2. Pure engine + tests.
3. DB loader + This week Stations UI (Rounds control, Move offers needed stations).
4. Emails / saved plans follow.

## Left to do

- [ ] Saved plans carry `rounds` (needs meeting_load_saved_plan to apply it: another migration). Loading a saved
      Stations plan today gives the full rotation; set Rounds by hand.

## Open Questions

- [ ] Balancing tie-breaks: deterministic order acceptable? (default yes)

## Notes

Related: lib/station-rotation.ts, lib/this-week-rotation.ts, planner/this-week-stations.tsx, memory station-rotations
("don't break that": full rotation must be untouched).
