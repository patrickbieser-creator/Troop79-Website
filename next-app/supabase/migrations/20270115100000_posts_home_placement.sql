-- Posts admin UX step 7 / Posts Phase 5 (Plans/Posts-Admin-UX.md decisions 4-7, 19; B26+): the home page's two lists.
--
-- EXPAND ONLY. One placement column replaces the featured + show_on_homepage pair, and Other News gets its own hand
-- order. The old columns stay as a mirror for the code that is live while this deploys (and for every reader not yet
-- moved), kept in step by a trigger in BOTH directions. The contract step (Phase 6) drops them and the trigger.
--
--   home_placement   none | headline | other_news. A story (undated) is never 'none': every published story is in
--                    the home feed by itself (decision 6). A dated post is placed by hand.
--   featured_order   unchanged meaning: the Headline queue order.
--   other_news_order the hand order of In Other News; NULL = date order (decision 7). Leaving a list clears that
--                    list's order.

alter table public.calendar_entries
  add column home_placement text not null default 'none',
  add column other_news_order integer;

alter table public.calendar_entries
  add constraint calendar_entries_home_placement_check check (home_placement in ('none', 'headline', 'other_news'));

-- Backfill: today's page, exactly. A story: featured = headline, else in the feed. A dated post: featured AND promoted
-- = headline (a featured post that isn't promoted is dormant today: none), promoted = Other News, else none.
update public.calendar_entries
set home_placement = case
  when not is_dated then case when featured then 'headline' else 'other_news' end
  when featured and show_on_homepage then 'headline'
  when show_on_homepage then 'other_news'
  else 'none'
end;

-- A leftover queue position on a post that isn't a headline means nothing; clear it so the new rule holds from day one.
update public.calendar_entries set featured_order = null where home_placement <> 'headline' and featured_order is not null;

alter table public.calendar_entries
  add constraint calendar_entries_story_always_in_feed check (is_dated or home_placement <> 'none');

-- The mirror. Legacy columns from placement (the editor's placementColumns in lib/post-form.ts, which a test keeps in
-- step with this): featured = headline; show_on_homepage = a dated post that is placed (a story never sets it).
create or replace function public.calendar_entries_home_sync() returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_from_legacy boolean;
begin
  if tg_op = 'INSERT' then
    -- Old code inserts with the legacy flags and the default placement; new code names the placement.
    v_from_legacy := new.home_placement = 'none' and (new.featured or new.show_on_homepage or not new.is_dated);
  else
    v_from_legacy := new.home_placement is not distinct from old.home_placement
      and (new.featured is distinct from old.featured or new.show_on_homepage is distinct from old.show_on_homepage);
  end if;

  if v_from_legacy then
    new.home_placement := case
      when not new.is_dated then case when new.featured then 'headline' else 'other_news' end
      when new.featured and new.show_on_homepage then 'headline'
      when new.show_on_homepage then 'other_news'
      else 'none'
    end;
  end if;

  -- A story is always in the feed: 'none' on an undated post means Other News.
  if not new.is_dated and new.home_placement = 'none' then
    new.home_placement := 'other_news';
  end if;

  new.featured := new.home_placement = 'headline';
  new.show_on_homepage := new.is_dated and new.home_placement <> 'none';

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

revoke all on function public.calendar_entries_home_sync() from public, anon, authenticated;

create trigger calendar_entries_home_sync
  before insert or update on public.calendar_entries
  for each row execute function public.calendar_entries_home_sync();

-- The front page panel's Save (Posts list): both lists in one transaction. p_headline is the Headline queue in order;
-- p_other_news is In Other News as the panel lists it; its first p_arranged_count rows are stored as arranged by hand
-- (the leading rows a leader moved, B27) and every other listed row is in date order (other_news_order null).
-- p_removed are the posts the leader took off (a dated post leaves the home page, a story goes back to the feed: it
-- can't leave it). Posts the panel didn't show keep their placement. Returns the rows touched.
create or replace function public.save_front_page(p_headline bigint[], p_other_news bigint[], p_removed bigint[], p_arranged_count integer)
returns integer
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_count integer := 0;
  v_n integer;
  v_id bigint;
  v_i integer;
begin
  if coalesce(p_headline, '{}') && coalesce(p_other_news, '{}')
     or coalesce(p_headline, '{}') && coalesce(p_removed, '{}')
     or coalesce(p_other_news, '{}') && coalesce(p_removed, '{}') then
    raise exception 'A post can be in one list only.';
  end if;

  update public.calendar_entries
  set home_placement = case when is_dated then 'none' else 'other_news' end
  where id = any (coalesce(p_removed, '{}'));
  get diagnostics v_n = row_count;
  v_count := v_count + v_n;

  v_i := 0;
  foreach v_id in array coalesce(p_headline, '{}') loop
    v_i := v_i + 1;
    update public.calendar_entries set home_placement = 'headline', featured_order = v_i where id = v_id;
    if not found then
      raise exception 'Post % no longer exists.', v_id;
    end if;
    v_count := v_count + 1;
  end loop;

  -- Every listed row gets its place explicitly (arranged rows a number, the rest null = date order). A post the panel
  -- didn't list (not showing yet, or ended) keeps its place: the panel shows those as left alone.
  v_i := 0;
  foreach v_id in array coalesce(p_other_news, '{}') loop
    v_i := v_i + 1;
    update public.calendar_entries
    set home_placement = 'other_news',
        other_news_order = case when v_i <= coalesce(p_arranged_count, 0) then v_i else null end
    where id = v_id;
    if not found then
      raise exception 'Post % no longer exists.', v_id;
    end if;
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.save_front_page(bigint[], bigint[], bigint[], integer) from public, anon, authenticated;
grant execute on function public.save_front_page(bigint[], bigint[], bigint[], integer) to service_role;

-- The home page's reads: placed posts, by list.
create index if not exists calendar_entries_home_placement_idx
  on public.calendar_entries (home_placement)
  where home_placement <> 'none';
