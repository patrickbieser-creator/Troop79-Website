-- Posts, Phase 3 (Plans/Posts.md): every news article becomes a post. Each one is copied into calendar_entries as an
-- undated post with the same content, slug, byline, status, dates and homepage curation; the app reads and writes posts
-- from this ship on. `articles` is kept, READ-ONLY, through the soak (Phase 6 drops it, guarded).
--
-- post_redirects maps every old article id and slug to its post. It is PERMANENT and never dropped: old /news/<slug>
-- links live in inboxes and the Bugle archive forever, and the admin's old /admin/news/articles/<id> addresses resolve
-- through it too.
--
-- Field map: body → details_md, excerpt → description, type 'recognition' → the 'Ceremony / Recognition' category
-- (decision 15). Category, one per post (decision 3): the article's category when it has exactly one; the first by
-- the categories' own order when it has several (each such article is listed by a NOTICE); 'Scout News' when it has
-- none. entry_date = the publish day in Central (or the day it was written, for a draft or proposal) — an undated
-- post keeps its publish date there (Phase 1). A slug already taken by a post gets "-news", then -2, -3.
--
-- Idempotent: an article already in post_redirects is skipped, so a rerun copies nothing twice.
-- DEPLOY ORDER: DB-first, then the app ship. Between the two, the live app still writes articles: the read-only trigger
-- makes that fail loudly rather than silently diverge, so ship the app straight after.

create table if not exists public.post_redirects (
  old_article_id bigint primary key,
  old_slug text not null unique,
  calendar_entry_id bigint not null references public.calendar_entries(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint created_at_from_1900 check (created_at >= date '1900-01-01')
);
create index if not exists post_redirects_entry_idx on public.post_redirects (calendar_entry_id);
alter table public.post_redirects enable row level security;
revoke all on public.post_redirects from anon, authenticated;

do $$
declare
  a record;
  v_cat text;
  v_cats text[];
  v_slug text;
  v_n integer;
  v_id bigint;
begin
  for a in select * from public.articles ar
            where not exists (select 1 from public.post_redirects r where r.old_article_id = ar.id)
            order by ar.id
  loop
    select array_agg(ac.category_label order by k.sort_order, ac.category_label)
      into v_cats
      from public.article_categories ac
      join public.calendar_categories k on k.label = ac.category_label
     where ac.article_id = a.id;
    v_cat := case
      when a.type = 'recognition' then 'Ceremony / Recognition'
      when v_cats is not null then v_cats[1]
      else 'Scout News'
    end;
    if coalesce(array_length(v_cats, 1), 0) > 1 then
      raise notice 'posts phase 3: article % (%) had categories %, kept "%"', a.id, a.slug, v_cats, v_cat;
    end if;

    v_slug := a.slug;
    v_n := 2;
    if exists (select 1 from public.calendar_entries where slug = v_slug) then
      v_slug := a.slug || '-news';
      while exists (select 1 from public.calendar_entries where slug = v_slug) loop
        v_slug := a.slug || '-news-' || v_n;
        v_n := v_n + 1;
      end loop;
    end if;

    insert into public.calendar_entries (
      entry_date, is_dated, on_calendar, category, title, description, details_md, hero_media_id, show_hero,
      status, author_name, author_role, published_at, featured, featured_order, archived_at, archived_by,
      auto_archive_at, slug, created_at, updated_at
    ) values (
      coalesce((a.published_at at time zone 'America/Chicago')::date, (a.created_at at time zone 'America/Chicago')::date),
      false, false, v_cat, a.title, a.excerpt, a.body, a.hero_media_id, a.show_hero,
      a.status, a.author_name, a.author_role, a.published_at, a.featured, a.featured_order, a.archived_at, a.archived_by,
      a.auto_archive_at, v_slug, a.created_at, a.updated_at
    ) returning id into v_id;

    insert into public.post_redirects (old_article_id, old_slug, calendar_entry_id) values (a.id, a.slug, v_id);
  end loop;
end $$;

-- Read-only through the soak: a writer this ship missed fails loudly instead of writing to a table nothing reads.
-- Two changes stay allowed because foreign keys make them, not the app: deleting a photo sets articles.hero_media_id
-- to null (ON DELETE SET NULL), and renaming a category rewrites article_categories.category_label (ON UPDATE CASCADE).
create or replace function public.articles_read_only() returns trigger
language plpgsql set search_path = public as $$
declare v_col text := case tg_table_name when 'articles' then 'hero_media_id' else 'category_label' end;
begin
  if tg_op = 'UPDATE' and (to_jsonb(new) - v_col) = (to_jsonb(old) - v_col) then
    return new;
  end if;
  raise exception 'News articles are posts now (Posts, Phase 3): % on % is not allowed.', tg_op, tg_table_name
    using errcode = 'check_violation';
end $$;
revoke all on function public.articles_read_only() from public, anon, authenticated;

drop trigger if exists articles_read_only on public.articles;
create trigger articles_read_only before insert or update or delete on public.articles
  for each row execute function public.articles_read_only();
drop trigger if exists article_categories_read_only on public.article_categories;
create trigger article_categories_read_only before insert or update or delete on public.article_categories
  for each row execute function public.articles_read_only();
