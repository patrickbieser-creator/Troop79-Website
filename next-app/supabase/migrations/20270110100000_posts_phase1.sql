-- Posts, Phase 1 (Plans/Posts.md, decisions 1-20): the schema a dateless post needs. Nothing visible changes.
-- Reviewed by tech-lead and troop79-specialist, 2026-12-01.
--
-- One post per real-world thing: a calendar entry becomes a "post" that can exist before it has a date (a news story)
-- and grow into a dated event with a signup, an agenda and attendance. The table keeps its name.
--
-- is_dated (default true, so every existing row stays dated). entry_date stays NOT NULL: an undated post keeps its
-- publish date there, which is also the home page's "when" sort key. No RPC or plpgsql guard ever sees a NULL date.
--
-- Fail closed without guarding each RPC: an undated post can't use the meeting category (which gates every meeting_*
-- table and RPC) and can't own a signup, agenda, attendance, money or menu row. So anything that reads entry_date
-- through a dependent row only ever sees a dated entry. Code that LISTS entries goes through lib/dated-entries.ts
-- (enforced by tests/dated-entries-census.test.ts). No SQL function scans calendar_entries by date range (checked).
--
-- Story fields come over from articles (Phase 3 migrates the articles themselves): slug, show_hero, author_role,
-- published_at, archived_at/by, and the 'pending' status for proposals (always undated).
--
-- Slugs are filled by the database on every insert path (editor, clone, import, meeting creation), never reused
-- (other entries, article slugs, reserved /posts words), and fixed once the post has been published. The backfill
-- runs in (entry_date, id) order so a rerun on the same data gives the same slugs.
--
-- DEPLOY ORDER: DB-first (additive). Old app code keeps working: new columns have defaults or are nullable, and
-- every insert gets its slug from the trigger. Pause the nightly sync while this is in flight (Plans/Posts.md).

-- ── 1. is_dated and the shape of an undated post ─────────────────────────────────────────────────────────────────

alter table public.calendar_entries add column if not exists is_dated boolean not null default true;

alter table public.calendar_entries drop constraint if exists calendar_entries_undated_shape;
alter table public.calendar_entries add constraint calendar_entries_undated_shape
  check (is_dated or (end_date is null and start_time is null and end_time is null
                      and on_calendar = false and bucket_id is null));

-- ── 2. Story fields from articles ────────────────────────────────────────────────────────────────────────────────

alter table public.calendar_entries
  add column if not exists slug text,
  add column if not exists show_hero boolean not null default true,
  add column if not exists author_role text,
  add column if not exists published_at timestamptz,
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by text;

alter table public.calendar_entries drop constraint if exists calendar_entries_author_role_check;
alter table public.calendar_entries add constraint calendar_entries_author_role_check
  check (author_role is null or author_role in ('leader', 'scout'));

alter table public.calendar_entries drop constraint if exists published_at_from_1900;
alter table public.calendar_entries add constraint published_at_from_1900 check (published_at >= date '1900-01-01');
alter table public.calendar_entries drop constraint if exists archived_at_from_1900;
alter table public.calendar_entries add constraint archived_at_from_1900 check (archived_at >= date '1900-01-01');

-- 'pending' = a proposal from a family or scout, waiting for a leader. It is always story-only.
alter table public.calendar_entries drop constraint if exists calendar_entries_status_check;
alter table public.calendar_entries add constraint calendar_entries_status_check
  check (status in ('pending', 'draft', 'published'));
alter table public.calendar_entries drop constraint if exists calendar_entries_pending_undated;
alter table public.calendar_entries add constraint calendar_entries_pending_undated
  check (status <> 'pending' or not is_dated);

-- ── 3. Slugs ─────────────────────────────────────────────────────────────────────────────────────────────────────

-- 'Café Night: Ollie''s Pick!' → 'cafe-night-ollies-pick'. Accents by translate() (unaccent is not installed and is
-- only STABLE); apostrophes dropped so "Ollie's" doesn't become "ollie-s".
create or replace function public.posts_slugify(p_text text) returns text
language sql immutable set search_path = pg_catalog as $$
  select trim(both '-' from regexp_replace(regexp_replace(lower(translate(coalesce(p_text, ''),
    'ÀÁÂÃÄÅàáâãäåÇçÈÉÊËèéêëÌÍÎÏìíîïÑñÒÓÔÕÖØòóôõöøÙÚÛÜùúûüÝýÿ',
    'AAAAAAaaaaaaCcEEEEeeeeIIIIiiiiNnOOOOOOooooooUUUUuuuuYyy')), '[''’]', '', 'g'), '[^a-z0-9]+', '-', 'g'));
$$;

-- At most p_max characters, cut at a word boundary (a single over-long word is cut hard).
create or replace function public.posts_slug_cut(p_slug text, p_max integer default 50) returns text
language sql immutable set search_path = pg_catalog as $$
  select case
    when length(p_slug) <= p_max then p_slug
    else coalesce(nullif(trim(both '-' from regexp_replace(left(p_slug, p_max + 1), '-[^-]*$', '')), ''),
                  trim(both '-' from left(p_slug, p_max)))
  end;
$$;

-- Taken by another entry, by an article (Phase 3 brings article slugs over unchanged), or a word /posts/ reserves.
create or replace function public.posts_slug_taken(p_slug text, p_self bigint) returns boolean
language sql stable set search_path = public as $$
  select p_slug in ('submit', 'new', 'edit', 'preview', 'category', 'categories', 'archive', 'feed', 'rss', 'search',
                    'page', 'admin', 'api')
      or exists (select 1 from public.calendar_entries where slug = p_slug and id is distinct from p_self)
      or exists (select 1 from public.articles where slug = p_slug);
$$;

-- The slug for a post: the first free candidate, then the last one with -2, -3.
--   meeting category          title-date                 ('troop-meeting-2026-12-06'; dozens share a title)
--   title already ends a year title                      ('hat-2027', then 'hat-2027-2')
--   otherwise                 title, title-year, title-date  ('winter-camp', 'winter-camp-2027', a monthly
--                                                         'troop-committee-meeting-2027-03-09')
-- p_mode (the backfill only) skips ahead for a title that recurs, so every instance carries its year ('year') or,
-- when it recurs within a year, its date ('date') — not just the later ones. An empty title falls back to the category.
create or replace function public.posts_next_slug(p_title text, p_category text, p_date date, p_self bigint,
                                                  p_mode text default null) returns text
language plpgsql stable set search_path = public as $$
declare
  v_base text := public.posts_slug_cut(public.posts_slugify(p_title));
  v_meeting boolean;
  v_dated text;
  v_cands text[];
  v_cand text;
  v_n integer := 2;
begin
  if v_base = '' then v_base := public.posts_slug_cut(public.posts_slugify(p_category)); end if;
  if v_base = '' then v_base := 'post'; end if;
  v_dated := v_base || '-' || to_char(p_date, 'YYYY-MM-DD');
  select coalesce(k.behavior = 'meeting', false) into v_meeting from public.calendar_categories k where k.label = p_category;

  v_cands := case
    when coalesce(v_meeting, false) then array[v_dated]
    when v_base ~ '-(19|20)[0-9]{2}$' then array[v_base]
    when p_mode = 'date' then array[v_dated]
    when p_mode = 'year' then array[v_base || '-' || extract(year from p_date)::integer, v_dated]
    else array[v_base, v_base || '-' || extract(year from p_date)::integer, v_dated]
  end;

  foreach v_cand in array v_cands loop
    if not public.posts_slug_taken(v_cand, p_self) then return v_cand; end if;
  end loop;
  loop
    v_cand := v_cands[array_length(v_cands, 1)] || '-' || v_n;
    exit when not public.posts_slug_taken(v_cand, p_self);
    v_n := v_n + 1;
  end loop;
  return v_cand;
end $$;

-- Backfill, deterministic: (entry_date, id) order. A title slug held by more than one entry recurs: 'date' when two
-- of them fall in the same year, otherwise 'year'.
do $$
declare r record;
begin
  for r in
    select e.id, e.title, e.category, e.entry_date,
           case
             when max(n_year) over (partition by t) > 1 then 'date'
             when count(*) over (partition by t) > 1 then 'year'
           end as mode
      from (select e.*, public.posts_slugify(e.title) as t,
                   count(*) over (partition by public.posts_slugify(e.title), extract(year from e.entry_date)) as n_year
              from public.calendar_entries e) e
     where e.slug is null
     order by e.entry_date, e.id
  loop
    update public.calendar_entries
       set slug = public.posts_next_slug(r.title, r.category, r.entry_date, r.id, r.mode)
     where id = r.id;
  end loop;
end $$;

alter table public.calendar_entries alter column slug set not null;
create unique index if not exists calendar_entries_slug_key on public.calendar_entries (slug);

-- published_at for what is already published: when it was created, or the day it happened if that is earlier (the
-- historical rows were imported long after the fact). Nothing reads it until Phase 5's age-off rules.
update public.calendar_entries
   set published_at = least(created_at, (entry_date + time '12:00') at time zone 'America/Chicago')
 where status = 'published' and published_at is null;

-- ── 4. The rules, enforced on every write path ───────────────────────────────────────────────────────────────────

-- Dependent rows that need a dated entry: table, FK column, how the refusal names it.
create or replace function public.posts_dependents(p_entry bigint) returns text
language sql stable set search_path = public as $$
  select string_agg(label, ', ') from (
    select 'a signup' as label where exists (select 1 from public.event_signups where calendar_entry_id = p_entry)
    union all select 'an agenda' where exists (select 1 from public.meetings where calendar_entry_id = p_entry)
    union all select 'attendance' where exists (select 1 from public.event_attendance where calendar_entry_id = p_entry)
    union all select 'ledger credit' where exists (select 1 from public.ledger_entries where calendar_entry_id = p_entry)
    union all select 'card payments' where exists (select 1 from public.event_card_payments where calendar_entry_id = p_entry)
    union all select 'money' where exists (select 1 from public.financial_transactions where calendar_entry_id = p_entry)
    union all select 'reimbursements' where exists (select 1 from public.reimbursement_requests where calendar_entry_id = p_entry)
    union all select 'a menu' where exists (select 1 from public.mm_menus where calendar_entry_id = p_entry)
    union all select 'health reminders' where exists (select 1 from public.health_reminders_sent where event_id = p_entry)
  ) d;
$$;

create or replace function public.calendar_entries_post_rules() returns trigger
language plpgsql set search_path = public as $$
declare v_has text;
begin
  if tg_op = 'INSERT' and new.slug is null then
    -- Two saves at once would otherwise pick the same free slug and the second would fail on the unique index.
    perform pg_advisory_xact_lock(hashtext('calendar_entries.slug'));
    new.slug := public.posts_next_slug(new.title, new.category, new.entry_date, null);
  end if;
  if tg_op = 'UPDATE' and new.slug is distinct from old.slug and old.published_at is not null then
    raise exception 'This post''s slug is fixed once published (it is its web address).' using errcode = 'check_violation';
  end if;

  if new.status = 'published' and new.published_at is null then new.published_at := now(); end if;

  if not new.is_dated then
    if exists (select 1 from public.calendar_categories k where k.label = new.category and k.behavior = 'meeting') then
      raise exception 'The meeting category needs a date.' using errcode = 'check_violation';
    end if;
    if tg_op = 'UPDATE' and old.is_dated then
      v_has := public.posts_dependents(new.id);
      if v_has is not null then
        raise exception 'This post still has %, so it needs its date.', v_has using errcode = 'check_violation';
      end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists calendar_entries_post_rules on public.calendar_entries;
create trigger calendar_entries_post_rules
  before insert or update on public.calendar_entries
  for each row execute function public.calendar_entries_post_rules();

-- Child side: TG_ARGV[0] = the FK column, TG_ARGV[1] = how the refusal names the row. Runs before NOT NULL checks,
-- so a refused row never reaches the table's own triggers' side effects (a bucket made for nothing, say).
create or replace function public.posts_require_dated() returns trigger
language plpgsql set search_path = public as $$
declare
  v_id bigint := (to_jsonb(new) ->> tg_argv[0])::bigint;
begin
  if v_id is not null and exists (select 1 from public.calendar_entries where id = v_id and not is_dated) then
    raise exception 'Calendar entry % has no date, so it can''t have %. Add a date first.', v_id, tg_argv[1]
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists aa_posts_require_dated on public.event_signups;
create trigger aa_posts_require_dated before insert or update of calendar_entry_id on public.event_signups
  for each row execute function public.posts_require_dated('calendar_entry_id', 'a signup');
drop trigger if exists aa_posts_require_dated on public.meetings;
create trigger aa_posts_require_dated before insert or update of calendar_entry_id on public.meetings
  for each row execute function public.posts_require_dated('calendar_entry_id', 'an agenda');
drop trigger if exists aa_posts_require_dated on public.event_attendance;
create trigger aa_posts_require_dated before insert or update of calendar_entry_id on public.event_attendance
  for each row execute function public.posts_require_dated('calendar_entry_id', 'attendance');
drop trigger if exists aa_posts_require_dated on public.ledger_entries;
create trigger aa_posts_require_dated before insert or update of calendar_entry_id on public.ledger_entries
  for each row execute function public.posts_require_dated('calendar_entry_id', 'ledger credit');
drop trigger if exists aa_posts_require_dated on public.event_card_payments;
create trigger aa_posts_require_dated before insert or update of calendar_entry_id on public.event_card_payments
  for each row execute function public.posts_require_dated('calendar_entry_id', 'card payments');
drop trigger if exists aa_posts_require_dated on public.financial_transactions;
create trigger aa_posts_require_dated before insert or update of calendar_entry_id on public.financial_transactions
  for each row execute function public.posts_require_dated('calendar_entry_id', 'money');
drop trigger if exists aa_posts_require_dated on public.reimbursement_requests;
create trigger aa_posts_require_dated before insert or update of calendar_entry_id on public.reimbursement_requests
  for each row execute function public.posts_require_dated('calendar_entry_id', 'reimbursements');
drop trigger if exists aa_posts_require_dated on public.mm_menus;
create trigger aa_posts_require_dated before insert or update of calendar_entry_id on public.mm_menus
  for each row execute function public.posts_require_dated('calendar_entry_id', 'a menu');
drop trigger if exists aa_posts_require_dated on public.health_reminders_sent;
create trigger aa_posts_require_dated before insert or update of event_id on public.health_reminders_sent
  for each row execute function public.posts_require_dated('event_id', 'health reminders');

-- A category can't become the meeting category while undated posts use it (that would let one past the rule above).
create or replace function public.calendar_categories_meeting_needs_dates() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.behavior = 'meeting' and old.behavior is distinct from 'meeting'
     and exists (select 1 from public.calendar_entries where category = new.label and not is_dated) then
    raise exception 'The meeting category needs a date: undated posts use "%".', new.label using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists calendar_categories_meeting_needs_dates on public.calendar_categories;
create trigger calendar_categories_meeting_needs_dates
  before update of behavior on public.calendar_categories
  for each row execute function public.calendar_categories_meeting_needs_dates();

-- ── 5. Posture (D-051 / D-239): nothing executable by anon or authenticated ──────────────────────────────────────

revoke all on function public.posts_slugify(text) from public, anon, authenticated;
revoke all on function public.posts_slug_cut(text, integer) from public, anon, authenticated;
revoke all on function public.posts_slug_taken(text, bigint) from public, anon, authenticated;
revoke all on function public.posts_next_slug(text, text, date, bigint, text) from public, anon, authenticated;
revoke all on function public.posts_dependents(bigint) from public, anon, authenticated;
revoke all on function public.calendar_entries_post_rules() from public, anon, authenticated;
revoke all on function public.posts_require_dated() from public, anon, authenticated;
revoke all on function public.calendar_categories_meeting_needs_dates() from public, anon, authenticated;
grant execute on function public.posts_slugify(text) to service_role;
grant execute on function public.posts_slug_cut(text, integer) to service_role;
grant execute on function public.posts_slug_taken(text, bigint) to service_role;
grant execute on function public.posts_next_slug(text, text, date, bigint, text) to service_role;
grant execute on function public.posts_dependents(bigint) to service_role;
