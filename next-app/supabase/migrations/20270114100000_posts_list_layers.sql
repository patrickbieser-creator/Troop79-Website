-- Posts list feature pills (Plans/Posts-Admin-UX.md order of work step 4): one page-scoped aggregate for the rows on
-- screen. calendar_list_counts() takes no argument, so the list used to aggregate every entry's attendance and
-- headcount and keep 25 of them in JS (tech-lead, 2026-12-02). This takes the page's ids and adds what the new pills
-- need:
--   scouts / adults  attendance split (the Roll call pill: present count), same rule as calendar_list_counts;
--   going            signup headcount, yes + full, guests included (the Going column), same rule;
--   money_rows       live financial_transactions in the entry's money scope: its own rows, plus its bucket's rows
--                    when it has a bucket (lib/buckets moneyScopeFor; the Money tab's own scope). The pill shows a
--                    count, never a total (build decision B11);
--   recap_id         the post written as this post's recap, if any (the Recap pill).
--
-- Additive: deploys before the code (D-404). calendar_list_counts() stays until nothing calls it.

create or replace function public.posts_list_layers(p_ids bigint[])
returns table (calendar_entry_id bigint, scouts int, adults int, going int, money_rows int, recap_id bigint)
language sql stable set search_path = public as $$
  with ids as (select unnest(p_ids) as id),
  att as (
    select a.calendar_entry_id,
           count(*) filter (where s.person_id is not null)::int as scouts,
           count(*) filter (where s.person_id is null)::int as adults
    from public.event_attendance a
    left join public.scouts s on s.person_id = a.person_id
    where a.calendar_entry_id = any (p_ids)
    group by a.calendar_entry_id
  ),
  sg as (
    select es.calendar_entry_id, coalesce(sum(1 + coalesce(se.guest_count, 0)), 0)::int as going
    from public.event_signups es
    join public.signup_entries se on se.event_signup_id = es.id
    where es.calendar_entry_id = any (p_ids) and se.status = 'yes' and se.participation = 'full'
    group by es.calendar_entry_id
  ),
  money as (
    select ce.id as calendar_entry_id, count(ft.id)::int as money_rows
    from public.calendar_entries ce
    join public.financial_transactions ft
      on ft.voided_at is null
     and (ft.calendar_entry_id = ce.id or (ce.bucket_id is not null and ft.bucket_id = ce.bucket_id))
    where ce.id = any (p_ids)
    group by ce.id
  ),
  recap as (
    select r.recap_of as calendar_entry_id, r.id as recap_id
    from public.calendar_entries r
    where r.recap_of = any (p_ids)
  )
  select ids.id,
         coalesce(att.scouts, 0), coalesce(att.adults, 0), coalesce(sg.going, 0), coalesce(money.money_rows, 0),
         recap.recap_id
  from ids
  left join att on att.calendar_entry_id = ids.id
  left join sg on sg.calendar_entry_id = ids.id
  left join money on money.calendar_entry_id = ids.id
  left join recap on recap.calendar_entry_id = ids.id;
$$;

revoke all on function public.posts_list_layers(bigint[]) from public, anon, authenticated;
grant execute on function public.posts_list_layers(bigint[]) to service_role;
