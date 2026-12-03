-- Posts QA fixes (independent QA over phases 1–4b, 2026-12-03). Replaces three Phase 1 functions; no data changes.
--
-- W2  Remove the date vs a family signup at the same moment: each checked the other's old state and both committed,
--     leaving an undated post that owns a signup. The child check now takes a share lock on the post row, so it
--     waits for a leader's update in flight (and re-reads the post after it), and a leader's update waits for a child
--     write in flight (its BEFORE trigger then runs with a fresh snapshot and sees the new row). posts_dependents is
--     VOLATILE so it never reuses an older snapshot.
-- N6  Resource links (event_resources) are a dated post's too: listed by posts_dependents, refused on an undated post.
-- N1  posts_slug_taken reads post_redirects.old_slug (every old article slug, kept forever) instead of articles, so
--     the articles table can be dropped without breaking every new post's slug. A post may keep the old slug that
--     maps to itself.
-- N3  A slug set by hand (an insert that names one, or a draft's slug changed) is checked against the same rule the
--     editor and the slug generator use: reserved words and old article addresses. The unique index already covers
--     other posts.

create or replace function public.posts_slug_taken(p_slug text, p_self bigint) returns boolean
language sql stable set search_path = public as $$
  select p_slug in ('submit', 'new', 'edit', 'preview', 'category', 'categories', 'archive', 'feed', 'rss', 'search',
                    'page', 'admin', 'api')
      or exists (select 1 from public.calendar_entries where slug = p_slug and id is distinct from p_self)
      or exists (select 1 from public.post_redirects where old_slug = p_slug and calendar_entry_id is distinct from p_self);
$$;

create or replace function public.posts_dependents(p_entry bigint) returns text
language sql volatile set search_path = public as $$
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
    union all select 'resource links' where exists (select 1 from public.event_resources where calendar_entry_id = p_entry)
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
  elsif (tg_op = 'INSERT' or new.slug is distinct from old.slug) and public.posts_slug_taken(new.slug, new.id) then
    raise exception 'The web address "%" is taken or reserved.', new.slug using errcode = 'check_violation';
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

create or replace function public.posts_require_dated() returns trigger
language plpgsql set search_path = public as $$
declare
  v_id bigint := (to_jsonb(new) ->> tg_argv[0])::bigint;
  v_dated boolean;
begin
  if v_id is not null then
    -- FOR SHARE: waits for a leader's Remove the date in flight and reads the post as it committed (W2).
    select is_dated into v_dated from public.calendar_entries where id = v_id for share;
    if v_dated = false then
      raise exception 'Calendar entry % has no date, so it can''t have %. Add a date first.', v_id, tg_argv[1]
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists aa_posts_require_dated on public.event_resources;
create trigger aa_posts_require_dated before insert or update of calendar_entry_id on public.event_resources
  for each row execute function public.posts_require_dated('calendar_entry_id', 'resource links');

revoke all on function public.posts_slug_taken(text, bigint) from public, anon, authenticated;
revoke all on function public.posts_dependents(bigint) from public, anon, authenticated;
revoke all on function public.calendar_entries_post_rules() from public, anon, authenticated;
revoke all on function public.posts_require_dated() from public, anon, authenticated;
grant execute on function public.posts_slug_taken(text, bigint) to service_role;
grant execute on function public.posts_dependents(bigint) to service_role;
