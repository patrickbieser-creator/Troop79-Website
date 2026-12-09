# Meeting Plan IV: one requirement at a time

**Status:** SHIPPED v1.281.0 (2026-12-08, 44c8badc)
**Parked:** 2026-12-06 (prototype) · **Designed:** 2026-12-08 (tech-lead)
**Priority:** High

## Overview

Replace how a meeting plan is stored so that it is a set of requirement cards. A scout can sit on several cards. A cluster (A–L) is a tag over whole cards. The UI is the prototype in `prototypes/meeting-plan-IV/` (Board, Grid, Family); `BRIEF.md` there is Patrick's need, verbatim, plus his decisions.

## Problem / Opportunity

Planner III computes one group per scout (`focus-plan.ts`, `meeting_scout_roles` PK `(entry, person)`). "A scout on three requirement cards" has nowhere to live, so rearranging fights the leader and `placeSuggested` loses the engine's scout-to-requirement pairing.

## Decisions (Patrick, 2026-12-08)

- A cluster is a tag over cards. Assigned = on a clustered card; suggestion = on an unclustered card.
- Plain drag moves; Ctrl-drag / Also add adds. + Requirement is pre-filled with the scouts at that rank who need it.
- Minutes count assigned cards only, shown quietly (a number, no chip dot). Warnings never block, including retakes.
- × removes a card; no "Not this week". Merit badges at top-level numbers only.
- Board card order: a Book order / By cluster switch.
- **Teachers: per cluster only.** A lone card that needs a teacher gets its own letter.
- **Family view:** requirement, rank, the cluster's teacher only once confirmed. **Family picks (2–3 ticks, family suggestions) retire** on cards meetings.
- **On the night: the Board only.** The PDF is for record keeping. `/planner/live` is hidden for cards meetings until a new Tonight exists.
- **Cutover: no backfill.** Meetings already planned in III finish in III; cards start at the first meeting created after launch.
- Out of v1: Tonight page, splitting one requirement into two cards, By scout page.

## Technical Approach (tech-lead, 2026-12-08)

Additive expand only; no contract migration, no table drops.

- `meeting_plan_meta(calendar_entry_id PK, model 'groups'|'cards')`: missing row = groups. The per-meeting switch.
- `meeting_plan_cards(id, calendar_entry_id, topic_id → meeting_topics, cluster char(1) null A–L, added_by, …)`, unique `(entry, topic_id)`. No position column: book order is derived.
- `meeting_plan_card_scouts(card_id, person_id PK, calendar_entry_id, set_by, set_at)`.
- `meeting_plan_clusters(entry, letter PK, label)`.
- Cluster as a `meeting_topics` row, kind `plan_cluster`, key `cl:<A-L>`, created lazily: reuses `meeting_topic_teachers`, `meeting_invites`, `/i/` pages, `meeting_teacher_answers` (`group_key = 'cl:A'`) and `lib/plan-states.ts` unchanged.
- Warnings and minutes in a new pure `lib/plan-iv.ts`, never stored.
- `meeting_emails.plan_sent` and `meeting_scout_answers.answered_plan` accept a `{cards:[…]}` shape alongside the old one.
- Station rotations untouched: a Stations meeting keeps the III screen; guard test that the rotation tables/RPCs do not change.
- Every new table: RLS, revoke anon/authenticated, service-role RPCs, `_from_1900` CHECKs; re-issue `meeting_board_stamp` and `merge_people` from the latest bodies.
- Writes need `meeting_planner.edit`; planner rights are never leader rights.

## Implementation Steps

1. **P0** schema + `lib/plan-iv.ts`, no UI. Tests: RLS/revoke, A–L CHECK, unique card, `_from_1900`, merge coverage, warnings, assigned-only minutes, book vs cluster order, prefill excludes holders.
2. **P1** Board behind `model='cards'`; Suggestions' Add writes cards. Tests: atomic move RPC under `_meeting_seed_guard`, add-to-second-card, duplicate holder warns not blocks, concurrent moves, non-planner denied.
3. **P2** Grid, cluster labels, cluster teachers, invites/answers on `cl:` keys, Emails screen. Tests: four plan states from real rows; `changed` on re-cluster.
4. **P3** Family view (no picks), plan email, PDF (record). Hide `/planner/live` for cards meetings. Tests: an unconfirmed teacher never leaks to family payload/email/PDF; PDF input golden test.
5. **P4** New meetings default to `cards`; Stations toggle coverage. (No backfill.)

Each phase runs the full gate. Migration phases build in a worktree and wait on the branch until Patrick says ship (D-404).

## Open Questions

- [x] Not yet read by tech-lead: the Emails screen code, the PDF code, the `/i/` family pages. Read before P2/P3. (Done in P2–P3: clusters ride This week's groups as kind `cluster`, so the Emails screen, teacher email, teacher page and `/i/` answers reach them unchanged; the family page and `/i/plan` share `loadFamilyWeek` → `cardPlanScout`; the PDF has `cardPlanSections`.)

## Notes

Prototype commits: `bcd06107` (Dec 6), `ef677eb4` (Dec 8). Memory: meeting-plan-iv-prototype, meeting-planner-iii, station-rotations.

## As built (2026-12-08)

- Commits: b96dd5d4 + 538ce2de (P0), e68b7385 (P1), 51f5234c (cluster teachers), 8ceb3561 (P2/P3: emails, families, PDF), f9a2b97b (P4: Stations both ways, past card meetings, family untick only, QA fixes), then the cutover commit.
- **Cutover, as built:** the app's three create paths (a new post, calendar import, Duplicate) call `startNewMeetingsOnCards` (`lib/plan-iv-cards-db.ts`), which writes `model='cards'` for each troop meeting. No database trigger, on purpose: raw inserts (test fixtures, old rows) stay on groups, and nothing already planned moves. A meeting re-categorised into Troop Meeting later stays on groups until a planner presses Use the card plan.
- Stations: a Stations meeting refuses the card plan (`plan_cards_apply`), and a card-plan meeting refuses Stations (`setStations`); the rotation RPCs are untouched (guard test).
- Deferred, per Dec 8: Tonight Done, By scout, splitting one requirement into two cards.
