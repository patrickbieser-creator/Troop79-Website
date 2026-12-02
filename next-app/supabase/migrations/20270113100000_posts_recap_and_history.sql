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
