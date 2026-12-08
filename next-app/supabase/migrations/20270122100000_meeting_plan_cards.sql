-- Meeting Plan IV, P0 (Plans/Meeting-Plan-IV.md): a meeting plan as requirement cards. Schema only; no RPCs, no UI.
--
-- 1. meeting_plan_meta: the per-meeting switch. model 'groups' (Planner III) or 'cards' (Plan IV); no row = groups.
-- 2. meeting_plan_cards: one requirement on the plan, by its meeting_topics row (a rank_req or top-level mb_req,
--    from _meeting_topic_id). cluster = an optional tag letter A–L (a dozen); a tag, never a container. Book order is
--    derived from the catalog, so there is no position column. The composite FK keeps a card's topic in its meeting.
-- 3. meeting_plan_card_scouts: a scout on a card. A scout on three cards is three rows. Retakes (a scout who already
--    holds it) and over-the-evening minutes are warnings the app computes (lib/plan-iv.ts), never refusals here.
-- 4. meeting_plan_clusters: an optional label for a letter. A letter with no row has no label.
-- 5. meeting_board_stamp: + the three plan tables (count, max(set_at / updated_at)).
-- 6. merge_people: + the plan tables (the survivor keeps either side's card rows; a card both were on keeps one),
--    and the set_by / added_by / updated_by columns. Re-issued from production's body (pg_get_functiondef,
--    2026-12-08), with only the plan block added.
--
-- DEPLOY ORDER: DB-first (additive; nothing reads these yet). Posture (D-051 / D-239): RLS on, no policies, nothing
-- granted to anon or authenticated. Every timestamp column carries its <column>_from_1900 CHECK.

create table if not exists public.meeting_plan_meta (
  calendar_entry_id bigint primary key references public.calendar_entries(id) on delete cascade,
  model text not null check (model in ('groups', 'cards')),
  set_by_person_id bigint references public.people(id) on delete set null,
  set_at timestamptz not null default now(),
  constraint set_at_from_1900 check (set_at >= '1900-01-01')
);
create index if not exists meeting_plan_meta_set_by_idx on public.meeting_plan_meta (set_by_person_id) where set_by_person_id is not null;
alter table public.meeting_plan_meta enable row level security;
revoke all on public.meeting_plan_meta from anon, authenticated;

create table if not exists public.meeting_plan_cards (
  id bigint generated always as identity primary key,
  calendar_entry_id bigint not null references public.calendar_entries(id) on delete cascade,
  topic_id bigint not null,
  cluster char(1) check (cluster in ('A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L')),
  added_by_person_id bigint references public.people(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint meeting_plan_cards_topic_fkey foreign key (calendar_entry_id, topic_id)
    references public.meeting_topics (calendar_entry_id, id) on delete cascade,
  constraint meeting_plan_cards_one_per_topic unique (calendar_entry_id, topic_id),
  constraint meeting_plan_cards_entry_id_key unique (calendar_entry_id, id),
  constraint created_at_from_1900 check (created_at >= '1900-01-01'),
  constraint updated_at_from_1900 check (updated_at >= '1900-01-01')
);
-- A retag (A → B) changes no count, so the board stamp sees it only through updated_at: the row keeps it current.
create or replace function public.meeting_plan_cards_touch() returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.meeting_plan_cards_touch() from public, anon, authenticated;
drop trigger if exists meeting_plan_cards_touch on public.meeting_plan_cards;
create trigger meeting_plan_cards_touch before update on public.meeting_plan_cards
  for each row execute function public.meeting_plan_cards_touch();
create index if not exists meeting_plan_cards_topic_idx on public.meeting_plan_cards (topic_id);
create index if not exists meeting_plan_cards_added_by_idx on public.meeting_plan_cards (added_by_person_id) where added_by_person_id is not null;
alter table public.meeting_plan_cards enable row level security;
revoke all on public.meeting_plan_cards from anon, authenticated;

create table if not exists public.meeting_plan_card_scouts (
  card_id bigint not null,
  person_id bigint not null references public.people(id) on delete cascade,
  calendar_entry_id bigint not null,
  set_by_person_id bigint references public.people(id) on delete set null,
  set_at timestamptz not null default now(),
  primary key (card_id, person_id),
  constraint meeting_plan_card_scouts_card_fkey foreign key (calendar_entry_id, card_id)
    references public.meeting_plan_cards (calendar_entry_id, id) on delete cascade,
  constraint set_at_from_1900 check (set_at >= '1900-01-01')
);
create index if not exists meeting_plan_card_scouts_entry_idx on public.meeting_plan_card_scouts (calendar_entry_id, person_id);
create index if not exists meeting_plan_card_scouts_person_idx on public.meeting_plan_card_scouts (person_id);
create index if not exists meeting_plan_card_scouts_set_by_idx on public.meeting_plan_card_scouts (set_by_person_id) where set_by_person_id is not null;
alter table public.meeting_plan_card_scouts enable row level security;
revoke all on public.meeting_plan_card_scouts from anon, authenticated;

create table if not exists public.meeting_plan_clusters (
  calendar_entry_id bigint not null references public.calendar_entries(id) on delete cascade,
  letter char(1) not null check (letter in ('A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L')),
  label text check (label is null or char_length(label) <= 24),
  updated_by_person_id bigint references public.people(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (calendar_entry_id, letter),
  constraint updated_at_from_1900 check (updated_at >= '1900-01-01')
);
create index if not exists meeting_plan_clusters_updated_by_idx on public.meeting_plan_clusters (updated_by_person_id) where updated_by_person_id is not null;
alter table public.meeting_plan_clusters enable row level security;
revoke all on public.meeting_plan_clusters from anon, authenticated;

-- ── 5. meeting_board_stamp: + the plan tables ──
CREATE OR REPLACE FUNCTION public.meeting_board_stamp(p_entry bigint)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select concat_ws(':',
    (select count(*) from meeting_topic_picks where calendar_entry_id = p_entry),
    (select count(*) from meeting_intents where calendar_entry_id = p_entry),
    (select count(*) from meeting_pick_lists where calendar_entry_id = p_entry),
    (select count(*) from meeting_topic_teachers where calendar_entry_id = p_entry),
    (select count(*) from meeting_teaching_offers where calendar_entry_id = p_entry),
    (select count(*) from meeting_topics where calendar_entry_id = p_entry and seeded_at is not null),
    (select count(*) from event_attendance where calendar_entry_id = p_entry),
    (select count(*) from meeting_scout_roles where calendar_entry_id = p_entry),
    (select count(*) from meeting_night_badges where calendar_entry_id = p_entry),
    (select count(*) from meeting_live_presence where calendar_entry_id = p_entry and present),
    (select count(*) from meeting_scout_exclusions where calendar_entry_id = p_entry),
    (select count(*) from meeting_scout_suggestions where calendar_entry_id = p_entry),
    (select count(*) from meeting_scout_helpers where calendar_entry_id = p_entry),
    (select count(*) from meeting_emails where calendar_entry_id = p_entry and status = 'sent'),
    (select count(*) from meeting_group_splits where calendar_entry_id = p_entry and merged_at is null),
    (select count(*) from meeting_teacher_answers where calendar_entry_id = p_entry),
    (select count(*) from meeting_scout_answers where calendar_entry_id = p_entry),
    (select count(*) from meeting_rotation_stations where calendar_entry_id = p_entry),
    (select count(*) from meeting_rotations where calendar_entry_id = p_entry and stations_on),
    (select count(*) from meeting_rotation_moves where calendar_entry_id = p_entry),
    (select count(*) from meeting_scout_also where calendar_entry_id = p_entry),
    (select count(*) from meeting_catchup_moves where calendar_entry_id = p_entry),
    (select count(*) from meeting_plan_meta where calendar_entry_id = p_entry and model = 'cards'),
    (select count(*) from meeting_plan_cards where calendar_entry_id = p_entry),
    (select count(*) from meeting_plan_card_scouts where calendar_entry_id = p_entry),
    (select count(*) from meeting_plan_clusters where calendar_entry_id = p_entry),
    (select coalesce(extract(epoch from greatest(
        (select max(updated_at) from meeting_topic_picks where calendar_entry_id = p_entry),
        (select max(updated_at) from meeting_intents where calendar_entry_id = p_entry),
        (select max(created_at) from meeting_pick_lists where calendar_entry_id = p_entry),
        (select max(updated_at) from meeting_topic_teachers where calendar_entry_id = p_entry),
        (select max(updated_at) from meeting_teaching_offers where calendar_entry_id = p_entry),
        (select max(seeded_at) from meeting_topics where calendar_entry_id = p_entry),
        (select max(recorded_at) from event_attendance where calendar_entry_id = p_entry),
        (select updated_at from meeting_boards where calendar_entry_id = p_entry),
        (select max(set_at) from meeting_scout_roles where calendar_entry_id = p_entry),
        (select max(created_at) from meeting_night_badges where calendar_entry_id = p_entry),
        (select max(updated_at) from meeting_live_presence where calendar_entry_id = p_entry),
        (select max(set_at) from meeting_scout_exclusions where calendar_entry_id = p_entry),
        (select max(created_at) from meeting_scout_suggestions where calendar_entry_id = p_entry),
        (select max(set_at) from meeting_scout_helpers where calendar_entry_id = p_entry),
        (select max(sent_at) from meeting_emails where calendar_entry_id = p_entry),
        (select max(updated_at) from meeting_group_splits where calendar_entry_id = p_entry),
        (select max(answered_at) from meeting_teacher_answers where calendar_entry_id = p_entry),
        (select max(answered_at) from meeting_scout_answers where calendar_entry_id = p_entry),
        (select max(updated_at) from meeting_rotation_stations where calendar_entry_id = p_entry),
        (select updated_at from meeting_rotations where calendar_entry_id = p_entry),
        (select max(set_at) from meeting_rotation_moves where calendar_entry_id = p_entry),
        (select max(set_at) from meeting_scout_also where calendar_entry_id = p_entry),
        (select max(set_at) from meeting_catchup_moves where calendar_entry_id = p_entry),
        (select set_at from meeting_plan_meta where calendar_entry_id = p_entry),
        (select max(updated_at) from meeting_plan_cards where calendar_entry_id = p_entry),
        (select max(set_at) from meeting_plan_card_scouts where calendar_entry_id = p_entry),
        (select max(updated_at) from meeting_plan_clusters where calendar_entry_id = p_entry)
      ))::text, '0'))
  );
$function$;
revoke all on function public.meeting_board_stamp(bigint) from public, anon, authenticated;
grant execute on function public.meeting_board_stamp(bigint) to service_role;

-- ── 6. merge_people: + the plan tables ──
CREATE OR REPLACE FUNCTION public.merge_people(p_survivor bigint, p_loser bigint, p_decided_by text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_survivor people%rowtype;
  v_loser people%rowtype;
  v_conflict_event bigint;
begin
  if p_survivor = p_loser then
    raise exception 'Cannot merge a person into themselves';
  end if;

  select * into v_survivor from people where id = p_survivor for update;
  if not found then raise exception 'Person to keep not found'; end if;
  select * into v_loser from people where id = p_loser for update;
  if not found then raise exception 'Duplicate not found'; end if;

  if v_survivor.merged_into_person_id is not null then
    raise exception 'The person you are keeping has itself already been merged away';
  end if;
  if v_loser.merged_into_person_id is not null then
    raise exception 'That duplicate has already been merged';
  end if;

  -- Guest promotion (Plans/Guests-As-People.md): the merged identity is a
  -- member if either side was one.
  if v_survivor.guest_host_household_id is not null and v_loser.guest_host_household_id is null then
    update people set guest_host_household_id = null, updated_at = now() where id = p_survivor;
  end if;
  if v_loser.guest_host_household_id is not null then
    update people set guest_host_household_id = null where id = p_loser;
  end if;

  update people set
    first_name    = coalesce(first_name, v_loser.first_name),
    last_name     = coalesce(last_name, v_loser.last_name),
    birthdate     = coalesce(birthdate, v_loser.birthdate),
    gender        = coalesce(gender, v_loser.gender),
    primary_email = coalesce(nullif(primary_email, ''), v_loser.primary_email),
    primary_phone = coalesce(nullif(primary_phone, ''), v_loser.primary_phone),
    bsa_member_id = coalesce(nullif(bsa_member_id, ''), v_loser.bsa_member_id),
    updated_at    = now()
  where id = p_survivor;

  update scouts        set person_id = p_survivor where person_id = p_loser;

  -- mm_*: Menu Monster workspace references (menus a scout owns, prices they
  -- reported or a leader decided, packages they added).
  update public.mm_menus set owner_person_id = p_survivor where owner_person_id = p_loser;
  update public.mm_price_history set reported_by_person_id = p_survivor where reported_by_person_id = p_loser;
  update public.mm_price_history set decided_by_person_id = p_survivor where decided_by_person_id = p_loser;
  update public.mm_packages set added_by_person_id = p_survivor where added_by_person_id = p_loser;
  -- Phase 4: recipes a scout wrote (the frozen credit text stays as it was).
  update public.mm_recipes set author_person_id = p_survivor where author_person_id = p_loser;
  -- Phase 4B: ingredients a scout typed in.
  update public.mm_ingredients set added_by_person_id = p_survivor where added_by_person_id = p_loser;
  -- Phase 3: the leader who left a menu its review note.
  update public.mm_menus set reviewed_by_person_id = p_survivor where reviewed_by_person_id = p_loser;
  -- Planned by: the survivor inherits the loser's planner rows (a menu both planned keeps one).
  update public.mm_menu_planners p set person_id = p_survivor
  where p.person_id = p_loser
    and not exists (select 1 from public.mm_menu_planners x where x.menu_id = p.menu_id and x.person_id = p_survivor);
  delete from public.mm_menu_planners where person_id = p_loser;
  -- Teaching (Phase 0a): the survivor keeps every skill and counselor badge either side had.
  insert into public.teaching_skills (person_id, skill_id, authorized_by, authorized_at)
  select p_survivor, t.skill_id, t.authorized_by, t.authorized_at from public.teaching_skills t where t.person_id = p_loser
  on conflict do nothing;
  delete from public.teaching_skills where person_id = p_loser;
  insert into public.merit_badge_counselors (mb_id, person_id, leader_code, sort_order)
  select m.mb_id, p_survivor, null, m.sort_order from public.merit_badge_counselors m where m.person_id = p_loser
  on conflict do nothing;
  delete from public.merit_badge_counselors where person_id = p_loser;
  -- Meeting board (Phase 1): the survivor keeps every pick, pick list and answer either side had (a board both used
  -- keeps the survivor's), and becomes whoever entered the loser's rows. The survivor may end up over 5 picks on a
  -- board: accepted (rare, harmless; the cap applies to the next add).
  insert into public.meeting_pick_lists (calendar_entry_id, person_id, created_at)
  select l.calendar_entry_id, p_survivor, l.created_at from public.meeting_pick_lists l where l.person_id = p_loser
  on conflict do nothing;
  delete from public.meeting_pick_lists where person_id = p_loser;
  insert into public.meeting_topic_picks (topic_id, calendar_entry_id, person_id, priority, first_asked_on, note, later, entered_by_person_id, created_at, updated_at)
  select k.topic_id, k.calendar_entry_id, p_survivor, k.priority, k.first_asked_on, k.note, k.later, k.entered_by_person_id, k.created_at, k.updated_at
    from public.meeting_topic_picks k where k.person_id = p_loser
  on conflict do nothing;
  delete from public.meeting_topic_picks where person_id = p_loser;
  insert into public.meeting_intents (calendar_entry_id, person_id, intent, entered_by_person_id, updated_at)
  select i.calendar_entry_id, p_survivor, i.intent, i.entered_by_person_id, i.updated_at from public.meeting_intents i where i.person_id = p_loser
  on conflict do nothing;
  delete from public.meeting_intents where person_id = p_loser;
  update public.meeting_topic_picks set entered_by_person_id = p_survivor where entered_by_person_id = p_loser;
  update public.meeting_intents set entered_by_person_id = p_survivor where entered_by_person_id = p_loser;
  -- Teacher board (Phase 2): the survivor keeps every commitment and skill offer either side had (a topic or skill both
  -- signed up for keeps the survivor's row), and becomes whoever entered the loser's rows. The survivor may end up over
  -- 2 on a meeting: accepted (rare, harmless; the cap applies to the next add).
  insert into public.meeting_topic_teachers (topic_id, calendar_entry_id, person_id, note, entered_by_person_id, created_at, updated_at, for_picks)
  select t.topic_id, t.calendar_entry_id, p_survivor, t.note, t.entered_by_person_id, t.created_at, t.updated_at, t.for_picks
    from public.meeting_topic_teachers t where t.person_id = p_loser
  on conflict do nothing;
  delete from public.meeting_topic_teachers where person_id = p_loser;
  insert into public.meeting_teaching_offers (calendar_entry_id, person_id, skill_id, note, entered_by_person_id, created_at, updated_at)
  select o.calendar_entry_id, p_survivor, o.skill_id, o.note, o.entered_by_person_id, o.created_at, o.updated_at
    from public.meeting_teaching_offers o where o.person_id = p_loser
  on conflict do nothing;
  delete from public.meeting_teaching_offers where person_id = p_loser;
  update public.meeting_topic_teachers set entered_by_person_id = p_survivor where entered_by_person_id = p_loser;
  update public.meeting_teaching_offers set entered_by_person_id = p_survivor where entered_by_person_id = p_loser;
  -- Wreath sale (W-1): the survivor becomes the last editor of any order note the loser saved.
  update public.wreath_orders set order_note_updated_by_person_id = p_survivor where order_note_updated_by_person_id = p_loser;
  -- Meeting Planner P3: the survivor becomes whoever seeded a topic or created a focus set the loser did.
  update public.meeting_topics set seeded_by_person_id = p_survivor where seeded_by_person_id = p_loser;
  update public.focus_sets set created_by_person_id = p_survivor where created_by_person_id = p_loser;
  update public.meeting_saved_plans set created_by_person_id = p_survivor where created_by_person_id = p_loser;
  -- Split groups (S2): the survivor becomes whoever last changed a split the loser did.
  update public.meeting_group_splits set updated_by_person_id = p_survivor where updated_by_person_id = p_loser;
  -- Answers (Confirmations C1): the survivor keeps every answer either side gave (a card both answered keeps the
  -- survivor's).
  insert into public.meeting_teacher_answers (calendar_entry_id, person_id, group_key, answer, note, answered_at, answered_plan, entered_by_person_id)
  select a.calendar_entry_id, p_survivor, a.group_key, a.answer, a.note, a.answered_at, a.answered_plan, a.entered_by_person_id from public.meeting_teacher_answers a where a.person_id = p_loser
  on conflict do nothing;
  delete from public.meeting_teacher_answers where person_id = p_loser;
  update public.meeting_teacher_answers set entered_by_person_id = p_survivor where entered_by_person_id = p_loser;
  insert into public.meeting_scout_answers (calendar_entry_id, person_id, answered_at, answered_plan)
  select a.calendar_entry_id, p_survivor, a.answered_at, a.answered_plan from public.meeting_scout_answers a where a.person_id = p_loser
  on conflict do nothing;
  delete from public.meeting_scout_answers where person_id = p_loser;
  -- Meeting Live attendance (P4c): the survivor keeps every event either side attended (an event both attended keeps
  -- the survivor's row). Ledger credit is keyed by scout and needs no move.
  insert into public.event_attendance (calendar_entry_id, person_id, qty, source, note, recorded_by, recorded_at)
  select a.calendar_entry_id, p_survivor, a.qty, a.source, a.note, a.recorded_by, a.recorded_at
    from public.event_attendance a where a.person_id = p_loser
  on conflict (calendar_entry_id, person_id) do nothing;
  delete from public.event_attendance where person_id = p_loser;
  -- Meeting Live draft presence (B8): the survivor keeps every draft tick either side had (a meeting both were ticked
  -- at keeps the survivor's row), and becomes whoever entered the loser's ticks.
  insert into public.meeting_live_presence (calendar_entry_id, person_id, present, entered_by_person_id, updated_at)
  select lp.calendar_entry_id, p_survivor, lp.present, lp.entered_by_person_id, lp.updated_at
    from public.meeting_live_presence lp where lp.person_id = p_loser
  on conflict (calendar_entry_id, person_id) do nothing;
  delete from public.meeting_live_presence where person_id = p_loser;
  update public.meeting_live_presence set entered_by_person_id = p_survivor where entered_by_person_id = p_loser;
  -- Talent discovery (B10c): the survivor keeps every active interest either side had. A key both hold keeps the
  -- survivor's row; the loser's duplicate is dropped. Removed rows (history) move as they are.
  delete from public.teaching_interests l
   where l.person_id = p_loser and l.removed_at is null
     and exists (select 1 from public.teaching_interests s where s.person_id = p_survivor and s.topic_key = l.topic_key and s.removed_at is null);
  update public.teaching_interests set person_id = p_survivor where person_id = p_loser;
  -- Meeting Planner III (P2): the loser's hand choices become the survivor's (a meeting both had a choice at keeps the
  -- survivor's), and the survivor becomes whoever set a choice or added a night's badge.
  insert into public.meeting_scout_roles (calendar_entry_id, person_id, role, ref_key, set_by_person_id, set_at)
  select r.calendar_entry_id, p_survivor, r.role, r.ref_key, r.set_by_person_id, r.set_at
    from public.meeting_scout_roles r where r.person_id = p_loser
  on conflict (calendar_entry_id, person_id) do nothing;
  delete from public.meeting_scout_roles where person_id = p_loser;
  update public.meeting_scout_roles set set_by_person_id = p_survivor where set_by_person_id = p_loser;
  -- Meeting Planner III Emails (E1): a family's unticks, suggestions and helper answers become the survivor's (a key
  -- or meeting both had keeps the survivor's), the survivor becomes whoever set them, and the email log follows.
  insert into public.meeting_scout_exclusions (calendar_entry_id, person_id, topic_key, set_by_person_id, set_at)
  select x.calendar_entry_id, p_survivor, x.topic_key, x.set_by_person_id, x.set_at
    from public.meeting_scout_exclusions x where x.person_id = p_loser
  on conflict (calendar_entry_id, person_id, topic_key) do nothing;
  delete from public.meeting_scout_exclusions where person_id = p_loser;
  update public.meeting_scout_exclusions set set_by_person_id = p_survivor where set_by_person_id = p_loser;
  insert into public.meeting_scout_suggestions (calendar_entry_id, person_id, topic_key, suggested_by_person_id, created_at)
  select x.calendar_entry_id, p_survivor, x.topic_key, x.suggested_by_person_id, x.created_at
    from public.meeting_scout_suggestions x where x.person_id = p_loser
  on conflict (calendar_entry_id, person_id, topic_key) do nothing;
  delete from public.meeting_scout_suggestions where person_id = p_loser;
  update public.meeting_scout_suggestions set suggested_by_person_id = p_survivor where suggested_by_person_id = p_loser;
  insert into public.meeting_scout_helpers (calendar_entry_id, person_id, group_key, set_by_person_id, set_at)
  select h.calendar_entry_id, p_survivor, h.group_key, h.set_by_person_id, h.set_at
    from public.meeting_scout_helpers h where h.person_id = p_loser
  on conflict (calendar_entry_id, person_id) do nothing;
  delete from public.meeting_scout_helpers where person_id = p_loser;
  update public.meeting_scout_helpers set set_by_person_id = p_survivor where set_by_person_id = p_loser;
  -- Station rotations (step 4): a hand move and the "also" assignments become the survivor's (a meeting or key both
  -- had keeps the survivor's), and the survivor becomes whoever set them.
  insert into public.meeting_rotation_moves (calendar_entry_id, person_id, group_number, set_by_person_id, set_at)
  select x.calendar_entry_id, p_survivor, x.group_number, x.set_by_person_id, x.set_at
    from public.meeting_rotation_moves x where x.person_id = p_loser
  on conflict (calendar_entry_id, person_id) do nothing;
  delete from public.meeting_rotation_moves where person_id = p_loser;
  update public.meeting_rotation_moves set set_by_person_id = p_survivor where set_by_person_id = p_loser;
  insert into public.meeting_scout_also (calendar_entry_id, person_id, topic_key, set_by_person_id, set_at)
  select x.calendar_entry_id, p_survivor, x.topic_key, x.set_by_person_id, x.set_at
    from public.meeting_scout_also x where x.person_id = p_loser
  on conflict (calendar_entry_id, person_id, topic_key) do nothing;
  delete from public.meeting_scout_also where person_id = p_loser;
  update public.meeting_scout_also set set_by_person_id = p_survivor where set_by_person_id = p_loser;
  -- Station catch-up rounds: a catch-up move becomes the survivor's (a meeting and round both had keeps the
  -- survivor's), and the survivor becomes whoever set it.
  insert into public.meeting_catchup_moves (calendar_entry_id, person_id, round_number, topic_id, set_by_person_id, set_at)
  select x.calendar_entry_id, p_survivor, x.round_number, x.topic_id, x.set_by_person_id, x.set_at
    from public.meeting_catchup_moves x where x.person_id = p_loser
  on conflict (calendar_entry_id, person_id, round_number) do nothing;
  delete from public.meeting_catchup_moves where person_id = p_loser;
  update public.meeting_catchup_moves set set_by_person_id = p_survivor where set_by_person_id = p_loser;
  -- Meeting Plan IV cards (20270122100000): the loser's card rows become the survivor's (a card both were on keeps
  -- one row), and the survivor becomes whoever added, set or labelled them.
  insert into public.meeting_plan_card_scouts (card_id, person_id, calendar_entry_id, set_by_person_id, set_at)
  select x.card_id, p_survivor, x.calendar_entry_id, x.set_by_person_id, x.set_at
    from public.meeting_plan_card_scouts x where x.person_id = p_loser
  on conflict (card_id, person_id) do nothing;
  delete from public.meeting_plan_card_scouts where person_id = p_loser;
  update public.meeting_plan_card_scouts set set_by_person_id = p_survivor where set_by_person_id = p_loser;
  update public.meeting_plan_cards set added_by_person_id = p_survivor where added_by_person_id = p_loser;
  update public.meeting_plan_clusters set updated_by_person_id = p_survivor where updated_by_person_id = p_loser;
  update public.meeting_plan_meta set set_by_person_id = p_survivor where set_by_person_id = p_loser;
  update public.meeting_emails set recipient_person_id = p_survivor where recipient_person_id = p_loser;
  update public.meeting_emails set queued_by_person_id = p_survivor where queued_by_person_id = p_loser;
  update public.meeting_emails
     set about = jsonb_set(about, '{scouts}', (
           select coalesce(jsonb_agg(distinct case when s::bigint = p_loser then p_survivor else s::bigint end), '[]'::jsonb)
             from jsonb_array_elements_text(about->'scouts') s))
   where about ? 'scouts' and about->'scouts' @> to_jsonb(p_loser);
  update public.meeting_night_badges set added_by_person_id = p_survivor where added_by_person_id = p_loser;
  -- A family link keeps working for the survivor only if it was the loser's live epoch; its scouts follow the merge.
  update public.meeting_plan_pages pg
     set recipient_person_id = p_survivor,
         recipient_epoch = case when pg.recipient_epoch = v_loser.session_epoch then v_survivor.session_epoch else pg.recipient_epoch end
   where pg.recipient_person_id = p_loser;
  update public.meeting_plan_pages
     set scout_person_ids = array(select distinct unnest(array_replace(scout_person_ids, p_loser, p_survivor)))
   where p_loser = any (scout_person_ids);
  update leaders        set person_id = p_survivor where person_id = p_loser;

  -- Addresses: the loser's person_emails move to the survivor. A duplicate
  -- address merges its flags; the loser's primary stays primary only if the
  -- survivor has none (the one-primary index forbids two).
  update public.person_emails surv
  set bounced_at = coalesce(surv.bounced_at, dup.bounced_at),
      unsubscribed_at = coalesce(surv.unsubscribed_at, dup.unsubscribed_at),
      verified_at = coalesce(surv.verified_at, dup.verified_at)
  from public.person_emails dup
  where surv.person_id = p_survivor and dup.person_id = p_loser
    and lower(trim(dup.email)) = lower(trim(surv.email));
  update public.person_emails pe
  set person_id = p_survivor,
      is_primary = pe.is_primary and not exists (
        select 1 from public.person_emails x where x.person_id = p_survivor and x.is_primary
      )
  where pe.person_id = p_loser
    and not exists (
      select 1 from public.person_emails x
      where x.person_id = p_survivor and lower(trim(x.email)) = lower(trim(pe.email))
    );
  delete from public.person_emails where person_id = p_loser;

  insert into household_members (household_id, person_id)
  select hm.household_id, p_survivor
  from household_members hm where hm.person_id = p_loser
  on conflict do nothing;
  delete from household_members where person_id = p_loser;

  insert into person_roles (person_id, role, start_date, end_date, notes)
  select p_survivor, r.role, r.start_date, r.end_date, r.notes
  from person_roles r
  where r.person_id = p_loser
    and not exists (
      select 1 from person_roles x where x.person_id = p_survivor and x.role = r.role
    );
  delete from person_roles where person_id = p_loser;

  insert into relationships (person_id, related_person_id, type, is_guardian, source_label)
  select p_survivor, r.related_person_id, r.type, r.is_guardian, r.source_label
  from relationships r
  where r.person_id = p_loser and r.related_person_id <> p_survivor
  on conflict (person_id, related_person_id, type) do nothing;

  insert into relationships (person_id, related_person_id, type, is_guardian, source_label)
  select r.person_id, p_survivor, r.type, r.is_guardian, r.source_label
  from relationships r
  where r.related_person_id = p_loser and r.person_id <> p_survivor
  on conflict (person_id, related_person_id, type) do nothing;

  delete from relationships where person_id = p_loser or related_person_id = p_loser;

  select se_loser.event_signup_id into v_conflict_event
  from signup_entries se_loser
  join signup_entries se_survivor
    on se_survivor.event_signup_id = se_loser.event_signup_id
   and se_survivor.person_id = p_survivor
   and se_survivor.status <> 'cancelled'
  where se_loser.person_id = p_loser
    and se_loser.status <> 'cancelled'
  limit 1;

  if v_conflict_event is not null then
    raise exception 'MERGE_BLOCKED_DUPLICATE_SIGNUP: both people already have a live signup for event_signup_id % — cancel one via the event Roster before merging', v_conflict_event;
  end if;

  update signup_entries set person_id = p_survivor, updated_at = now() where person_id = p_loser;

  -- Money follows the person (2026-11-09): a merge left Maya Sankpal-Tatera's
  -- scout-account balance on the retired record. Every people FK on a money
  -- table moves, payer and bookkeeper columns alike.
  update financial_transactions set person_id = p_survivor where person_id = p_loser;
  update financial_transactions set entered_by_person_id = p_survivor where entered_by_person_id = p_loser;
  update financial_transactions set voided_by_person_id = p_survivor where voided_by_person_id = p_loser;
  update reimbursement_requests set requester_person_id = p_survivor where requester_person_id = p_loser;
  update reimbursement_requests set entered_by_person_id = p_survivor where entered_by_person_id = p_loser;
  update reimbursement_requests set decided_by_person_id = p_survivor where decided_by_person_id = p_loser;
  update account_reconciliations set reconciled_by_person_id = p_survivor where reconciled_by_person_id = p_loser;
  update wreath_orders set credited_person_id = p_survivor where credited_person_id = p_loser;
  update wreath_orders set delivering_person_id = p_survivor where delivering_person_id = p_loser;
  update wreath_orders set entered_by_person_id = p_survivor where entered_by_person_id = p_loser;
  update wreath_orders set paid_by_person_id = p_survivor where paid_by_person_id = p_loser;

  -- A seller row is one per (sale, person) and carries the scout's link slug
  -- and goal: two in the same sale is a leader's call, not a silent pick.
  if exists (
    select 1 from wreath_sellers l
      join wreath_sellers s on s.sale_id = l.sale_id and s.person_id = p_survivor
     where l.person_id = p_loser
  ) then
    raise exception 'MERGE_BLOCKED_DUPLICATE_SELLER: both people are sellers in the same wreath sale — remove one seller before merging';
  end if;
  update wreath_sellers set person_id = p_survivor where person_id = p_loser;

  update people set
    merged_into_person_id = p_survivor,
    -- The loser is a retired identity: it must drop out of every
    -- active-filtered list (rosters, pickers, counts). Found 2026-08-26 —
    -- all 13 merged-away rows were still active.
    active = false,
    notes = trim(coalesce(notes, '') || ' [merged into person ' || p_survivor
            || ' by ' || p_decided_by || ' on ' || now()::date || ']'),
    updated_at = now()
  where id = p_loser;
end;
$function$;
