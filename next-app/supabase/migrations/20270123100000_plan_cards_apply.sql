-- Meeting Plan IV, P1 (Plans/Meeting-Plan-IV.md): the Board's one write.
--
-- 1. meeting_plan_cards.topic_id: ON DELETE CASCADE → NO ACTION. Planner III's unseed paths (meeting_unseed_topic,
--    meeting_add_suggested) delete a rank_req topic nobody picked or teaches; on a cards meeting that would have
--    silently deleted the card and its scouts (qa-lead, 2026-12-08). Now such a delete is refused instead. NO ACTION,
--    not RESTRICT: deleting the meeting still cascades both, checked at the end of the statement.
-- 2. plan_cards_apply(entry, actor, op): every Board change, one operation per call, under the meeting's seed guard
--    (advisory lock; the meeting exists, is not past, takes sign-ups). Card operations need the meeting on the card
--    plan (meeting_plan_meta.model = 'cards'). Ops (jsonb):
--      {op:'set_model', model:'groups'|'cards'}
--      {op:'add_card', key, scouts:[personId], cluster?}    a top-level rank or merit badge requirement; on the plan
--                                                           already = its scouts and cluster are added to it
--      {op:'remove_card', key}
--      {op:'add_scout', key, person} / {op:'remove_scout', key, person}
--      {op:'move_scout', person, from, to}                  atomic: off one card, onto another
--      {op:'set_cluster', keys:[key], cluster: 'A'..'L' | null}
--      {op:'label', letter, label}                          '' or null clears it
--    Retakes and minutes are never refused: they are the app's warnings (lib/plan-iv.ts).
--
-- DEPLOY ORDER: DB-first (additive; the app calls it from P1 on). service_role only.

alter table public.meeting_plan_cards drop constraint meeting_plan_cards_topic_fkey;
alter table public.meeting_plan_cards add constraint meeting_plan_cards_topic_fkey foreign key (calendar_entry_id, topic_id)
  references public.meeting_topics (calendar_entry_id, id) on delete no action;

create or replace function public._plan_card_id(p_entry bigint, p_key text) returns bigint
language sql
stable
set search_path = public, pg_temp
as $$
  select c.id from meeting_plan_cards c join meeting_topics t on t.id = c.topic_id
   where c.calendar_entry_id = p_entry and t.topic_key = p_key;
$$;
revoke all on function public._plan_card_id(bigint, text) from public, anon, authenticated;

create or replace function public.plan_cards_apply(p_entry bigint, p_actor bigint, p_op jsonb) returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_op text := p_op ->> 'op';
  v_key text;
  v_topic bigint;
  v_kind text;
  v_card bigint;
  v_to bigint;
  v_person bigint;
  v_cluster text;
  v_label text;
begin
  perform public._meeting_seed_guard(p_entry);

  if v_op = 'set_model' then
    if coalesce(p_op ->> 'model', '') not in ('groups', 'cards') then raise exception 'Unknown plan model.'; end if;
    insert into meeting_plan_meta (calendar_entry_id, model, set_by_person_id, set_at)
    values (p_entry, p_op ->> 'model', p_actor, now())
    on conflict (calendar_entry_id) do update set model = excluded.model, set_by_person_id = excluded.set_by_person_id, set_at = now();
    return;
  end if;

  if coalesce((select model from meeting_plan_meta where calendar_entry_id = p_entry), 'groups') <> 'cards' then
    raise exception 'This meeting isn’t on the card plan.';
  end if;

  v_cluster := nullif(p_op ->> 'cluster', '');
  if v_cluster is not null and v_cluster !~ '^[A-L]$' then raise exception 'A cluster is a letter from A to L.'; end if;

  if v_op = 'add_card' then
    v_key := p_op ->> 'key';
    v_topic := public._meeting_topic_id(p_entry, coalesce(v_key, ''));
    select kind into v_kind from meeting_topics where id = v_topic;
    if v_topic is null or v_kind not in ('rank_req', 'mb_req') then raise exception 'That isn’t a requirement the plan can hold.'; end if;
    insert into meeting_plan_cards (calendar_entry_id, topic_id, cluster, added_by_person_id)
    values (p_entry, v_topic, v_cluster, p_actor)
    on conflict (calendar_entry_id, topic_id) do update set cluster = coalesce(excluded.cluster, meeting_plan_cards.cluster)
    returning id into v_card;
    insert into meeting_plan_card_scouts (card_id, person_id, calendar_entry_id, set_by_person_id)
    select v_card, s::bigint, p_entry, p_actor from jsonb_array_elements_text(coalesce(p_op -> 'scouts', '[]'::jsonb)) s
    on conflict (card_id, person_id) do nothing;
    return;
  end if;

  if v_op = 'set_cluster' then
    update meeting_plan_cards c set cluster = v_cluster
      from meeting_topics t
     where t.id = c.topic_id and c.calendar_entry_id = p_entry
       and t.topic_key in (select jsonb_array_elements_text(coalesce(p_op -> 'keys', '[]'::jsonb)));
    return;
  end if;

  if v_op = 'label' then
    v_cluster := p_op ->> 'letter';
    if coalesce(v_cluster, '') !~ '^[A-L]$' then raise exception 'A cluster is a letter from A to L.'; end if;
    v_label := nullif(btrim(coalesce(p_op ->> 'label', '')), '');
    if v_label is null then
      delete from meeting_plan_clusters where calendar_entry_id = p_entry and letter = v_cluster;
    else
      insert into meeting_plan_clusters (calendar_entry_id, letter, label, updated_by_person_id, updated_at)
      values (p_entry, v_cluster, left(v_label, 24), p_actor, now())
      on conflict (calendar_entry_id, letter) do update set label = excluded.label, updated_by_person_id = excluded.updated_by_person_id, updated_at = now();
    end if;
    return;
  end if;

  if v_op = 'remove_card' then
    delete from meeting_plan_cards where id = public._plan_card_id(p_entry, coalesce(p_op ->> 'key', ''))
    returning topic_id into v_topic;
    -- The topic row add_card made goes too, unless Planner III uses it (seeded, picked or taught): Suggestions reads
    -- every requirement topic as "on the plan".
    delete from meeting_topics t
     where t.id = v_topic and t.seeded_at is null
       and not exists (select 1 from meeting_topic_picks x where x.topic_id = t.id)
       and not exists (select 1 from meeting_topic_teachers x where x.topic_id = t.id);
    return;
  end if;

  v_person := (p_op ->> 'person')::bigint;
  if v_person is null then raise exception 'Malformed request'; end if;

  if v_op in ('add_scout', 'remove_scout') then
    v_card := public._plan_card_id(p_entry, coalesce(p_op ->> 'key', ''));
    if v_card is null then raise exception 'That requirement isn’t on the plan.'; end if;
    if v_op = 'add_scout' then
      insert into meeting_plan_card_scouts (card_id, person_id, calendar_entry_id, set_by_person_id)
      values (v_card, v_person, p_entry, p_actor)
      on conflict (card_id, person_id) do nothing;
    else
      delete from meeting_plan_card_scouts where card_id = v_card and person_id = v_person;
    end if;
    return;
  end if;

  if v_op = 'move_scout' then
    v_card := public._plan_card_id(p_entry, coalesce(p_op ->> 'from', ''));
    v_to := public._plan_card_id(p_entry, coalesce(p_op ->> 'to', ''));
    if v_card is null or v_to is null then raise exception 'That requirement isn’t on the plan.'; end if;
    if v_card = v_to then return; end if;
    delete from meeting_plan_card_scouts where card_id = v_card and person_id = v_person;
    insert into meeting_plan_card_scouts (card_id, person_id, calendar_entry_id, set_by_person_id)
    values (v_to, v_person, p_entry, p_actor)
    on conflict (card_id, person_id) do nothing;
    return;
  end if;

  raise exception 'Malformed request';
end;
$$;
revoke all on function public.plan_cards_apply(bigint, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.plan_cards_apply(bigint, bigint, jsonb) to service_role;
