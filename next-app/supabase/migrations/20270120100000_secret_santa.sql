-- Secret Santa: a scouts-only gift exchange (Plans/Secret-Santa.md).
--
-- EXPAND ONLY: four new tables, one new capability, one new audit area, four functions and two triggers. Nothing that the live
-- code reads changes, so this deploys before the code (D-404).
--
-- Who has whom lives in ss_assignments and nowhere else. Like every table here it is service-role only (RLS on,
-- no policies, nothing granted to anon or authenticated); the app decides who may read a row.

-- ── tables ──────────────────────────────────────────────────────────────────────────────────────────────────

create table public.ss_exchanges (
  id                    bigint generated always as identity primary key,
  name                  text not null check (length(btrim(name)) between 1 and 80),   -- 'Christmas Party 2026'
  post_id               bigint references public.calendar_entries (id) on delete set null,   -- the party: date and place come from it
  budget_min_cents      integer not null default 2000 check (budget_min_cents >= 0),
  budget_max_cents      integer not null default 2500,
  join_closes_at        timestamptz not null,
  reveal_at             timestamptz,           -- the day families are told; the reveal itself is a leader's action
  status                text not null default 'draft' check (status in ('draft', 'open', 'drawn', 'revealed', 'closed')),
  drawn_at              timestamptz,
  drawn_by_person_id    bigint references public.people (id),
  revealed_at           timestamptz,
  revealed_by_person_id bigint references public.people (id),
  created_at            timestamptz not null default now(),
  constraint ss_exchanges_budget_order check (budget_max_cents >= budget_min_cents),
  constraint join_closes_at_from_1900 check (join_closes_at >= date '1900-01-01'),
  constraint reveal_at_from_1900 check (reveal_at >= date '1900-01-01'),
  constraint drawn_at_from_1900 check (drawn_at >= date '1900-01-01'),
  constraint revealed_at_from_1900 check (revealed_at >= date '1900-01-01'),
  constraint created_at_from_1900 check (created_at >= date '1900-01-01')
);
-- "The exchange" in the app is the newest one that is not closed. The database does not insist there is only one:
-- the test suite makes its own beside whatever a mirrored production copy holds.

create table public.ss_participants (
  exchange_id         bigint not null references public.ss_exchanges (id) on delete cascade,
  person_id           bigint not null references public.people (id),
  joined_by_person_id bigint references public.people (id),   -- the scout, the parent who enrolled them, or a leader
  wishlist            text not null default '' check (length(wishlist) <= 1000),
  avoid               text not null default '' check (length(avoid) <= 300),   -- preferences: "no candy", "have every Lego set"
  -- active: taking part. withdrawn: left before the draw. dropped: left after matches were revealed.
  status              text not null default 'active' check (status in ('active', 'withdrawn', 'dropped')),
  needs_backup_gift   boolean not null default false,   -- their giver dropped out after the reveal
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  primary key (exchange_id, person_id),
  constraint created_at_from_1900 check (created_at >= date '1900-01-01'),
  constraint updated_at_from_1900 check (updated_at >= date '1900-01-01')
);
create index ss_participants_person on public.ss_participants (person_id);

create table public.ss_exclusions (
  exchange_id bigint not null references public.ss_exchanges (id) on delete cascade,
  person_a    bigint not null references public.people (id),
  person_b    bigint not null references public.people (id),
  reason      text not null check (reason in ('household', 'manual', 'last_year')),
  primary key (exchange_id, person_a, person_b),
  check (person_a < person_b)   -- neither may buy for the other, so each pair is stored once
);

create table public.ss_assignments (
  exchange_id         bigint not null references public.ss_exchanges (id) on delete cascade,
  giver_person_id     bigint not null references public.people (id),
  recipient_person_id bigint not null references public.people (id),
  primary key (exchange_id, giver_person_id),
  unique (exchange_id, recipient_person_id),
  check (giver_person_id <> recipient_person_id)
);

alter table public.ss_exchanges    enable row level security;
alter table public.ss_participants enable row level security;
alter table public.ss_exclusions   enable row level security;
alter table public.ss_assignments  enable row level security;

revoke all on table public.ss_exchanges, public.ss_participants, public.ss_exclusions, public.ss_assignments from public, anon, authenticated;
grant all on table public.ss_exchanges, public.ss_participants, public.ss_exclusions, public.ss_assignments to service_role;
revoke all on sequence public.ss_exchanges_id_seq from public, anon, authenticated;
grant usage, select on sequence public.ss_exchanges_id_seq to service_role;

-- ── the capability and the audit area ───────────────────────────────────────────────────────────────────────

alter table public.person_capabilities drop constraint person_capabilities_capability_check;
alter table public.person_capabilities add constraint person_capabilities_capability_check
  check (capability in (
    'advancement.write',
    'roster.manage',
    'posts.write',
    'meeting_plan.use',
    'library.moderate',
    'library.proxy_view',
    'finance.manage',
    'finance.view',
    'meeting_planner.view',
    'meeting_planner.edit',
    'meeting_planner.seed',
    'secret_santa.manage'
  ));

-- Patrick runs the exchange; anyone else is granted on the Access screen.
insert into public.person_capabilities (person_id, capability, granted_by)
select p.id, 'secret_santa.manage', p.id from public.people p
where p.id = 82 and p.primary_email is not null
on conflict do nothing;

alter table public.audit_log drop constraint if exists audit_log_area_check;
alter table public.audit_log
  add constraint audit_log_area_check
  check (area in ('news', 'calendar', 'roster', 'library', 'menus', 'pages', 'wreaths', 'meeting', 'advancement', 'secret_santa'));

-- ── the draw ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Store a draw: replace the family exclusions and every assignment, and mark the exchange drawn, in one
 * transaction. The app builds one loop (lib/secret-santa-draw.ts); this function does not trust it, and checks
 * what makes any exchange valid rather than that it is a single loop.
 * It refuses unless every active participant gives once and receives once, nobody has themselves, no two people
 * swap, and no excluded pair is matched. Refused once matches are revealed: nobody's known match may change.
 *
 *   p_pairs      [{"giver": 12, "recipient": 40}, …]
 *   p_household  [[12, 40], …]   pairs who share a household or a parent, worked out at draw time
 */
create function public.ss_draw(p_exchange_id bigint, p_pairs jsonb, p_household jsonb, p_actor_person_id bigint)
returns integer
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_status text;
  v_active integer;
  v_g      bigint[];
  v_r      bigint[];
  v_pairs  integer;
begin
  select status into v_status from ss_exchanges where id = p_exchange_id for update;
  if v_status is null then raise exception 'SS_NO_EXCHANGE'; end if;
  if v_status not in ('open', 'drawn') then raise exception 'SS_DRAW_NOT_ALLOWED: the exchange is %', v_status; end if;

  select coalesce(array_agg((e ->> 'giver')::bigint order by n), '{}'), coalesce(array_agg((e ->> 'recipient')::bigint order by n), '{}')
    into v_g, v_r
    from jsonb_array_elements(coalesce(p_pairs, '[]'::jsonb)) with ordinality as t(e, n);
  v_pairs := cardinality(v_g);

  select count(*) into v_active from ss_participants where exchange_id = p_exchange_id and status = 'active';
  if v_active < 3 then raise exception 'SS_TOO_FEW: % taking part', v_active; end if;
  if v_pairs <> v_active
     or (select count(distinct g) from unnest(v_g) g) <> v_active
     or (select count(distinct r) from unnest(v_r) r) <> v_active
     or exists (select 1 from unnest(v_g || v_r) id where id is null or not exists (
          select 1 from ss_participants x where x.exchange_id = p_exchange_id and x.status = 'active' and x.person_id = id))
  then raise exception 'SS_DRAW_MISMATCH: the draw does not cover exactly the scouts taking part'; end if;
  if exists (select 1 from unnest(v_g, v_r) p(giver, recipient) where giver = recipient) then raise exception 'SS_DRAW_SELF'; end if;
  if exists (
    select 1 from unnest(v_g, v_r) a(giver, recipient) join unnest(v_g, v_r) b(giver, recipient) on b.giver = a.recipient and b.recipient = a.giver
  ) then raise exception 'SS_DRAW_SWAP'; end if;

  delete from ss_exclusions where exchange_id = p_exchange_id and reason = 'household';
  insert into ss_exclusions (exchange_id, person_a, person_b, reason)
  select distinct p_exchange_id, least(h.a, h.b), greatest(h.a, h.b), 'household'
  from (select (e ->> 0)::bigint as a, (e ->> 1)::bigint as b from jsonb_array_elements(coalesce(p_household, '[]'::jsonb)) e) h
  where h.a <> h.b
  on conflict do nothing;

  if exists (
    select 1 from unnest(v_g, v_r) p(giver, recipient) join ss_exclusions x
      on x.exchange_id = p_exchange_id and x.person_a = least(p.giver, p.recipient) and x.person_b = greatest(p.giver, p.recipient)
  ) then raise exception 'SS_DRAW_EXCLUDED: the draw matches two scouts who may not have each other'; end if;

  delete from ss_assignments where exchange_id = p_exchange_id;
  insert into ss_assignments (exchange_id, giver_person_id, recipient_person_id)
  select p_exchange_id, p.giver, p.recipient from unnest(v_g, v_r) p(giver, recipient);

  update ss_exchanges set status = 'drawn', drawn_at = now(), drawn_by_person_id = p_actor_person_id where id = p_exchange_id;
  return v_pairs;
end;
$$;
revoke all on function public.ss_draw(bigint, jsonb, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.ss_draw(bigint, jsonb, jsonb, bigint) to service_role;

/**
 * A scout leaves after matches are revealed. Nobody is re-drawn: the scout they were buying for is marked as
 * needing a backup gift, and a gift already bought for the scout who left goes to the backup pile.
 */
create function public.ss_drop_after_reveal(p_exchange_id bigint, p_person_id bigint)
returns bigint
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_status    text;
  v_recipient bigint;
begin
  select status into v_status from ss_exchanges where id = p_exchange_id for update;
  if v_status is distinct from 'revealed' then raise exception 'SS_DROP_NOT_ALLOWED: the exchange is %', coalesce(v_status, 'missing'); end if;
  update ss_participants set status = 'dropped', updated_at = now()
    where exchange_id = p_exchange_id and person_id = p_person_id and status = 'active';
  if not found then raise exception 'SS_NOT_TAKING_PART'; end if;
  select recipient_person_id into v_recipient from ss_assignments where exchange_id = p_exchange_id and giver_person_id = p_person_id;
  if v_recipient is not null then
    update ss_participants set needs_backup_gift = true, updated_at = now()
      where exchange_id = p_exchange_id and person_id = v_recipient and status = 'active';
  end if;
  return v_recipient;
end;
$$;
revoke all on function public.ss_drop_after_reveal(bigint, bigint) from public, anon, authenticated;
grant execute on function public.ss_drop_after_reveal(bigint, bigint) to service_role;

/**
 * Break-glass: the full list of matches, for a leader who gives a reason. The audit row is written in the same
 * transaction as the read, so the list cannot be returned without it: if the insert fails, so does the call.
 */
create function public.ss_show_matches(p_exchange_id bigint, p_actor_person_id bigint, p_actor_label text, p_reason text)
returns table (giver_person_id bigint, recipient_person_id bigint)
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'SS_REASON_REQUIRED'; end if;
  if not exists (select 1 from ss_exchanges where id = p_exchange_id) then raise exception 'SS_NO_EXCHANGE'; end if;
  insert into audit_log (actor_person_id, actor_label, area, action, entity_type, entity_id, summary, details)
  values (p_actor_person_id, coalesce(nullif(btrim(p_actor_label), ''), 'unknown'), 'secret_santa', 'show_matches', 'ss_exchange', p_exchange_id::text,
          'Opened the full list of Secret Santa matches', jsonb_build_object('reason', btrim(p_reason)));
  return query
    select a.giver_person_id, a.recipient_person_id from ss_assignments a where a.exchange_id = p_exchange_id order by a.giver_person_id;
end;
$$;
revoke all on function public.ss_show_matches(bigint, bigint, text, text) from public, anon, authenticated;
grant execute on function public.ss_show_matches(bigint, bigint, text, text) to service_role;

-- ── a roster change and a draw can never pass each other ────────────────────────────────────────────────────

/**
 * Lock the exchange row (the same lock ss_draw and ss_reveal take) and, if it is drawn, undo the draw: its
 * assignments are deleted and the exchange is open again. Returns the status it found, null when the exchange
 * is gone. Called only by the two triggers below.
 */
create function public.ss_lock_and_clear_draw(p_exchange_id bigint)
returns text
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_status text;
begin
  select status into v_status from ss_exchanges where id = p_exchange_id for update;
  if v_status = 'drawn' then
    delete from ss_assignments where exchange_id = p_exchange_id;
    update ss_exchanges set status = 'open', drawn_at = null, drawn_by_person_id = null where id = p_exchange_id;
  end if;
  return v_status;
end;
$$;
revoke all on function public.ss_lock_and_clear_draw(bigint) from public, anon, authenticated;

/**
 * Who is taking part changed: a participant row added or removed, or its status changed (a wishlist edit does
 * not fire this). Because it takes the exchange lock first, a join and a draw arriving together run one after
 * the other, and whichever is second sees the other's work:
 *   drawn                → that draw is now wrong and is cleared
 *   revealed or closed   → a scout can no longer join or withdraw (SS_ROSTER_CLOSED); leaving after the reveal
 *                          goes through ss_drop_after_reveal, which sets 'dropped'
 */
create function public.ss_participants_changed()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_status text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return null; end if;
  if tg_op = 'DELETE' then
    perform ss_lock_and_clear_draw(old.exchange_id);
    return null;
  end if;
  v_status := ss_lock_and_clear_draw(new.exchange_id);
  if v_status in ('revealed', 'closed') and new.status <> 'dropped' then
    raise exception 'SS_ROSTER_CLOSED: the exchange is %', v_status;
  end if;
  return null;
end;
$$;
revoke all on function public.ss_participants_changed() from public, anon, authenticated;

create trigger ss_participants_changed
  after insert or delete or update of status on public.ss_participants
  for each row execute function public.ss_participants_changed();

/** A leader's own exclusion was added or removed: a draw made without it is cleared. The household exclusions
 *  ss_draw writes for itself never fire this. */
create function public.ss_exclusions_changed()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  if tg_op = 'DELETE' then
    if old.reason <> 'household' then perform ss_lock_and_clear_draw(old.exchange_id); end if;
  elsif new.reason <> 'household' then
    perform ss_lock_and_clear_draw(new.exchange_id);
  end if;
  return null;
end;
$$;
revoke all on function public.ss_exclusions_changed() from public, anon, authenticated;

create trigger ss_exclusions_changed
  after insert or delete on public.ss_exclusions
  for each row execute function public.ss_exclusions_changed();

/**
 * Reveal the matches. Refused unless the exchange is drawn AND the draw covers exactly the scouts taking part:
 * each gives once and receives once. It counts the assignments; it returns none of them.
 */
create function public.ss_reveal(p_exchange_id bigint, p_actor_person_id bigint)
returns integer
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_status text;
  v_active integer;
begin
  select status into v_status from ss_exchanges where id = p_exchange_id for update;
  if v_status is null then raise exception 'SS_NO_EXCHANGE'; end if;
  if v_status <> 'drawn' then raise exception 'SS_REVEAL_NOT_DRAWN: the exchange is %', v_status; end if;

  select count(*) into v_active from ss_participants where exchange_id = p_exchange_id and status = 'active';
  if v_active < 3
     or v_active <> (select count(*) from ss_assignments where exchange_id = p_exchange_id)
     or exists (
       select 1 from ss_participants p
        where p.exchange_id = p_exchange_id and p.status = 'active'
          and (not exists (select 1 from ss_assignments a where a.exchange_id = p_exchange_id and a.giver_person_id = p.person_id)
            or not exists (select 1 from ss_assignments a where a.exchange_id = p_exchange_id and a.recipient_person_id = p.person_id)))
  then
    raise exception 'SS_REVEAL_STALE';
  end if;

  update ss_exchanges set status = 'revealed', revealed_at = now(), revealed_by_person_id = p_actor_person_id where id = p_exchange_id;
  return v_active;
end;
$$;
revoke all on function public.ss_reveal(bigint, bigint) from public, anon, authenticated;
grant execute on function public.ss_reveal(bigint, bigint) to service_role;
