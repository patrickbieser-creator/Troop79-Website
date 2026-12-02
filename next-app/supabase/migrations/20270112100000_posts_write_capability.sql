-- One editing right for posts (Plans/Posts-Admin-UX.md decision 12, order of work step 1).
--
-- news.write and calendar.write merge into posts.write: news, events and meetings are one post now, and nobody
-- needed only one of the two. posts.write also keeps everything news.write gated (site pages, media, photo albums).
--
-- EXPAND ONLY. This deploys before the code (D-404): it widens the check constraint and grants posts.write to
-- everyone who holds either old right, and it leaves the old rows in place, so the code that is live during the
-- deploy keeps working. The new code reads only posts.write (lib/capabilities.ts ignores unknown values). The old
-- rows and their constraint values are removed in the Posts cleanup (order of work step 8).

alter table public.person_capabilities drop constraint person_capabilities_capability_check;
alter table public.person_capabilities add constraint person_capabilities_capability_check
  check (capability in (
    'advancement.write',
    'roster.manage',
    'posts.write',
    'calendar.write',   -- retired: replaced by posts.write, removed in step 8
    'news.write',       -- retired: replaced by posts.write, removed in step 8
    'meeting_plan.use',
    'library.moderate',
    'library.proxy_view',
    'finance.manage',
    'finance.view',
    'meeting_planner.view',
    'meeting_planner.edit',
    'meeting_planner.seed'
  ));

-- The earliest grant of either old right becomes the new grant's stamp, so the grants screen still says when and by
-- whom access was first handed out.
insert into public.person_capabilities (person_id, capability, granted_at, granted_by)
select distinct on (person_id) person_id, 'posts.write', granted_at, granted_by
from public.person_capabilities
where capability in ('calendar.write', 'news.write')
order by person_id, granted_at, capability
on conflict do nothing;
