-- Posts 4c (Plans/Posts.md decision 8, Plans/Posts-Admin-UX.md order of work step 3): the recap fork and the
-- designed delete.
--
-- recap_of: a recap is a new post that links back to the post it recaps (the archived promo, which keeps its date,
-- signups, money, attendance and URL). One recap per post. ON DELETE SET NULL: deleting a recap's original (only
-- possible when it holds no history) leaves the recap standing on its own.
--
-- posts_history(): what makes a post part of the record, so it can be retired (archived) but never deleted:
-- somebody signed up, attended, earned credit, paid or was paid. The delete action refuses while it is non-null
-- and names it. Structure with no people in it (an empty signup, an agenda, a menu) still deletes.
--
-- Additive: deploys before the code (D-404).

alter table public.calendar_entries
  add column if not exists recap_of bigint references public.calendar_entries(id) on delete set null;

create unique index if not exists calendar_entries_one_recap
  on public.calendar_entries (recap_of) where recap_of is not null;

alter table public.calendar_entries drop constraint if exists calendar_entries_recap_not_self;
alter table public.calendar_entries add constraint calendar_entries_recap_not_self check (recap_of is distinct from id);

create or replace function public.posts_history(p_entry bigint) returns text
language sql stable set search_path = public as $$
  select string_agg(label, ', ') from (
    select 'sign-ups' as label where exists (
      select 1 from public.signup_entries e join public.event_signups s on s.id = e.event_signup_id
       where s.calendar_entry_id = p_entry)
    union all select 'attendance' where exists (select 1 from public.event_attendance where calendar_entry_id = p_entry)
    union all select 'ledger credit' where exists (
      select 1 from public.ledger_entries where calendar_entry_id = p_entry and deleted_at is null)
    union all select 'card payments' where exists (select 1 from public.event_card_payments where calendar_entry_id = p_entry)
    union all select 'money' where exists (select 1 from public.financial_transactions where calendar_entry_id = p_entry)
    union all select 'reimbursements' where exists (select 1 from public.reimbursement_requests where calendar_entry_id = p_entry)
  ) d;
$$;

revoke all on function public.posts_history(bigint) from public, anon, authenticated;
grant execute on function public.posts_history(bigint) to service_role;

-- posts_start_recap(): "Write the recap" option (a) in one transaction (QA, 2026-12-02): the recap draft is inserted
-- and the promo archived together, so a failure can't leave an orphan draft beside a live promo. The rules (dated,
-- past its last day, not a troop meeting, not archived) are checked by the server action first; this re-checks the
-- two that a race could break, and refuses with plain words.
create or replace function public.posts_start_recap(p_entry bigint, p_title text, p_actor text, p_today date)
returns bigint
language plpgsql set search_path = public as $$
declare
  v_src public.calendar_entries%rowtype;
  v_id bigint;
begin
  select * into v_src from public.calendar_entries where id = p_entry for update;
  if not found then raise exception 'That post no longer exists.' using errcode = 'no_data_found'; end if;
  if v_src.archived_at is not null then raise exception 'This post is already archived.' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.calendar_entries where recap_of = p_entry) then
    raise exception 'This post already has a recap.' using errcode = 'unique_violation';
  end if;

  insert into public.calendar_entries
    (title, is_dated, on_calendar, entry_date, status, category, description, details_md, hero_media_id, show_hero,
     author_name, author_role, recap_of)
  values
    (p_title, false, false, p_today, 'draft', v_src.category, v_src.description, v_src.details_md, v_src.hero_media_id,
     coalesce(v_src.show_hero, true), p_actor, 'leader', p_entry)
  returning id into v_id;

  update public.calendar_entries set archived_at = now(), archived_by = p_actor where id = p_entry;
  return v_id;
end $$;

revoke all on function public.posts_start_recap(bigint, text, text, date) from public, anon, authenticated;
grant execute on function public.posts_start_recap(bigint, text, text, date) to service_role;
