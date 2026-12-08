-- Meeting Plan IV, P2: a teacher per cluster (Plans/Meeting-Plan-IV.md; Patrick, Dec 8: "Teachers: cluster only").
--
-- A cluster is a meeting_topics row of kind 'plan_cluster', key 'cl:A'…'cl:L', made on first use, so it reuses what
-- Planner III's teachers already have: meeting_topic_teachers (meeting_teach_topic / meeting_unteach_topic),
-- meeting_teacher_answers (group_key 'cl:A'), meeting_emails (about.group) and lib/plan-states.
-- Only a meeting on the card plan has clusters: _meeting_topic_id refuses 'cl:' anywhere else.

alter table public.meeting_topics drop constraint meeting_topics_kind_check;
alter table public.meeting_topics add constraint meeting_topics_kind_check
  check (kind = any (array['rank_req', 'merit_badge', 'mb_req', 'freeform', 'focus_group', 'focus_group_part', 'plan_cluster']));

alter table public.meeting_topics drop constraint meeting_topics_one_reference;
alter table public.meeting_topics add constraint meeting_topics_one_reference check (
case kind
    when 'rank_req' then ((rank_id is not null) and (req_code is not null) and (mb_id is null) and (title is null) and (topic_key = ((rank_id || '-') || req_code)))
    when 'merit_badge' then ((mb_id is not null) and (rank_id is null) and (req_code is null) and (title is null) and (topic_key = ('mb:' || mb_id)))
    when 'mb_req' then ((mb_id is not null) and (req_code is not null) and (rank_id is null) and (title is null) and (topic_key = ((mb_id || '-') || req_code)))
    when 'freeform' then ((title is not null) and (btrim(title) <> '') and (rank_id is null) and (req_code is null) and (mb_id is null) and (topic_key like 'ff:%'))
    when 'focus_group' then ((title is not null) and (btrim(title) <> '') and (rank_id is null) and (req_code is null) and (mb_id is null) and (topic_key like 'fg:%'))
    when 'focus_group_part' then ((req_code is null) and (title is null) and (((rank_id is not null) and (mb_id is null) and (((topic_key = ('fr:' || rank_id)) or (topic_key = (('fr:' || rank_id) || '~2'))) or (topic_key = (('fr:' || rank_id) || '~3')))) or ((mb_id is not null) and (rank_id is null) and (((topic_key = ('fr:mb:' || mb_id)) or (topic_key = (('fr:mb:' || mb_id) || '~2'))) or (topic_key = (('fr:mb:' || mb_id) || '~3'))))))
    when 'plan_cluster' then ((rank_id is null) and (req_code is null) and (mb_id is null) and (title is null) and (topic_key ~ '^cl:[A-L]$'))
    else null
end);

create or replace function public._meeting_topic_id(p_entry bigint, p_key text)
 returns bigint
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_id bigint;
  v_rank text;
  v_mb text;
  v_code text;
  v_base text;
begin
  select id into v_id from meeting_topics where calendar_entry_id = p_entry and topic_key = p_key;
  if found then return v_id; end if;
  if p_key like 'ff:%' or p_key like 'fg:%' then return null; end if;
  if p_key like 'cl:%' then
    -- A cluster of the card plan (Meeting Plan IV): only on a meeting that is on it.
    if p_key !~ '^cl:[A-L]$' then return null; end if;
    if not exists (select 1 from meeting_plan_meta m where m.calendar_entry_id = p_entry and m.model = 'cards') then return null; end if;
    insert into meeting_topics (calendar_entry_id, topic_key, kind)
    values (p_entry, p_key, 'plan_cluster')
    on conflict (calendar_entry_id, topic_key) do nothing;
    select id into v_id from meeting_topics where calendar_entry_id = p_entry and topic_key = p_key;
    return v_id;
  end if;
  if p_key like 'fr:%' then
    -- A group of the night, or one of a split's groups ('~2', '~3'). The id is what's left without the suffix.
    if p_key like '%~%' and p_key !~ '~[23]$' then return null; end if;
    v_base := regexp_replace(p_key, '~[23]$', '');
  end if;
  if p_key like 'fr:mb:%' then
    -- A merit badge group of the night.
    if not exists (select 1 from merit_badges where id = substr(v_base, 7)) then return null; end if;
    insert into meeting_topics (calendar_entry_id, topic_key, kind, mb_id)
    values (p_entry, p_key, 'focus_group_part', substr(v_base, 7))
    on conflict (calendar_entry_id, topic_key) do nothing;
  elsif p_key like 'fr:%' then
    -- A rank group: the rank worked on, Scout through First Class only.
    if substr(v_base, 4) not in ('scout', 'tenderfoot', 'second-class', 'first-class') then return null; end if;
    insert into meeting_topics (calendar_entry_id, topic_key, kind, rank_id)
    values (p_entry, p_key, 'focus_group_part', substr(v_base, 4))
    on conflict (calendar_entry_id, topic_key) do nothing;
  elsif p_key like 'mb:%' then
    if not exists (select 1 from merit_badges where id = substr(p_key, 4)) then return null; end if;
    insert into meeting_topics (calendar_entry_id, topic_key, kind, mb_id)
    values (p_entry, p_key, 'merit_badge', substr(p_key, 4))
    on conflict (calendar_entry_id, topic_key) do nothing;
  else
    -- A rank requirement first: '<rankId>-<top-level code>'. Rank ids carry dashes ('second-class'), so take the
    -- longest rank id the key starts with.
    select r.id into v_rank from ranks r where p_key like r.id || '-%' order by length(r.id) desc limit 1;
    if v_rank is not null and v_rank <> 'scout' and p_key = v_rank || '-BoR' then
      -- A board of review: no catalog row, the rank is the reference.
      insert into meeting_topics (calendar_entry_id, topic_key, kind, rank_id, req_code)
      values (p_entry, p_key, 'rank_req', v_rank, 'BoR')
      on conflict (calendar_entry_id, topic_key) do nothing;
    elsif v_rank is not null and exists (
      select 1 from rank_requirements q where q.rank_id = v_rank and q.code = substr(p_key, length(v_rank) + 2) and q.parent_id is null
    ) then
      v_code := substr(p_key, length(v_rank) + 2);
      insert into meeting_topics (calendar_entry_id, topic_key, kind, rank_id, req_code)
      values (p_entry, p_key, 'rank_req', v_rank, v_code)
      on conflict (calendar_entry_id, topic_key) do nothing;
    else
      -- Then a top-level merit badge requirement: '<mbId>-<code>', the longest badge id that names one.
      select q.mb_id, q.code into v_mb, v_code
        from merit_badge_requirements q
       where q.parent_id is null and p_key = q.mb_id || '-' || q.code
       order by length(q.mb_id) desc limit 1;
      if v_mb is null then return null; end if;
      insert into meeting_topics (calendar_entry_id, topic_key, kind, mb_id, req_code)
      values (p_entry, p_key, 'mb_req', v_mb, v_code)
      on conflict (calendar_entry_id, topic_key) do nothing;
    end if;
  end if;
  select id into v_id from meeting_topics where calendar_entry_id = p_entry and topic_key = p_key;
  return v_id;
end;
$function$;

-- Taking the last teacher off a cluster drops its topic row, as with a freeform class.
create or replace function public.meeting_unteach_topic(p_entry bigint, p_person bigint, p_actor bigint, p_leader boolean, p_topic_key text)
 returns void
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_topic bigint;
begin
  perform public._meeting_teach_guard(p_entry, p_person, p_actor, p_leader, 'edit');
  select id into v_topic from meeting_topics where calendar_entry_id = p_entry and topic_key = p_topic_key;
  if v_topic is null then return; end if;
  delete from meeting_topic_teachers where topic_id = v_topic and person_id = p_person;
  -- Lock the topic first (waits out a scout's pick being added to it), so the check below sees that pick.
  perform 1 from meeting_topics where id = v_topic for update;
  delete from meeting_topics t
   where t.id = v_topic and t.kind in ('freeform', 'plan_cluster')
     and not exists (select 1 from meeting_topic_teachers x where x.topic_id = t.id)
     and not exists (select 1 from meeting_topic_picks x where x.topic_id = t.id);
end;
$function$;
