-- Meeting Plan IV, P4: a meeting running Stations stays on the group plan (Plans/Meeting-Plan-IV.md: "Station
-- rotations untouched: a Stations meeting keeps the III screen"). plan_cards_apply re-issued from its live body with
-- one refusal in set_model; the rotation tables and RPCs are not touched (tests/plan-iv-stations-guard.test.ts).

CREATE OR REPLACE FUNCTION public.plan_cards_apply(p_entry bigint, p_actor bigint, p_op jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
    -- A meeting running Stations keeps Planner III's screen (station rotations are untouched by the card plan).
    if p_op ->> 'model' = 'cards' and exists (select 1 from meeting_rotations r where r.calendar_entry_id = p_entry and r.stations_on) then
      raise exception 'This meeting runs Stations, so it stays on the group plan.';
    end if;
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
$function$;
