-- Posts Phase 6 cleanup (Plans/Posts-Admin-UX.md order of work step 8; decisions B2, B33).
--
-- CONTRACT. The code live since 2026-12-02 (admin UX steps 1-7) reads only posts.write and never article_categories,
-- so nothing running depends on what this removes.
--
-- 1. The posts.write contract (B2, in QA's order): re-run the expand migration's grant, so anyone handed an old right
--    since then keeps their access; delete the old rows; then narrow the CHECK so the retired names can't come back.
-- 2. article_categories: the old article -> category join. Every article's category was copied to its post in
--    Posts Phase 3 (calendar_entries.category), and nothing reads it now.
--
-- The articles table and the legacy home columns (featured / show_on_homepage) stay until the soak ends.

insert into public.person_capabilities (person_id, capability, granted_at, granted_by)
select distinct on (person_id) person_id, 'posts.write', granted_at, granted_by
from public.person_capabilities
where capability in ('calendar.write', 'news.write')
order by person_id, granted_at, capability
on conflict do nothing;

delete from public.person_capabilities where capability in ('calendar.write', 'news.write');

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
    'meeting_planner.seed'
  ));

drop table if exists public.article_categories;
