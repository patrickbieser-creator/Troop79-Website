-- Posts: the contract step (Plans/Completed/Posts-Admin-UX.md B33, D-517). Patrick, 2026-12-03: the posts are adequately tested.
--
-- DEPLOY ORDER: app first, then this. The app that stops reading and writing featured / show_on_homepage (and stops
-- reading articles) must be live before the columns and the table go.
--
-- 1. The home page's only record is home_placement. calendar_entries_home_sync (the two-way mirror to the legacy
--    flags) is replaced by calendar_entries_home_rules, which keeps the two rules that are not about the mirror:
--    a story is always in the feed ('none' on an undated post means In Other News), and leaving a list lets go of
--    its place there.
-- 2. featured and show_on_homepage are dropped. featured_order stays: it is the Headline queue order.
-- 3. articles is dropped, with its two views and its read-only guard. post_redirects (which never referenced it)
--    keeps every old article id and slug forever; posts_slug_taken reads post_redirects since 20270117100000.
--    Guarded: refuses if an article has no post_redirects row.

do $$
begin
  if exists (select 1 from public.articles a where not exists (select 1 from public.post_redirects r where r.old_article_id = a.id)) then
    raise exception 'An article has no post_redirects row; not dropping articles.';
  end if;
end $$;

drop trigger if exists calendar_entries_home_sync on public.calendar_entries;
drop function if exists public.calendar_entries_home_sync();

create or replace function public.calendar_entries_home_rules() returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- A story is always in the feed: 'none' on an undated post means Other News.
  if not new.is_dated and new.home_placement = 'none' then
    new.home_placement := 'other_news';
  end if;
  -- Leaving a list lets go of its place there.
  if new.home_placement <> 'headline' then
    new.featured_order := null;
  end if;
  if new.home_placement <> 'other_news' then
    new.other_news_order := null;
  end if;
  return new;
end;
$$;

revoke all on function public.calendar_entries_home_rules() from public, anon, authenticated;

drop trigger if exists calendar_entries_home_rules on public.calendar_entries;
create trigger calendar_entries_home_rules
  before insert or update on public.calendar_entries
  for each row execute function public.calendar_entries_home_rules();

alter table public.calendar_entries drop column if exists featured;
alter table public.calendar_entries drop column if exists show_on_homepage;

drop view if exists public.articles_public;
drop view if exists public.articles_archived;
drop trigger if exists articles_read_only on public.articles;
drop table if exists public.articles;
drop function if exists public.articles_read_only();
