-- Changing a match (Plans/Bank-Reconciliation-Change-Match.md): "link" can take rows that are already matched, ending those
-- matches in the same step, and Undo puts them back as they were. Based on 20270127100000. Functions only.

-- p_id: a match being put back keeps its number, because the fixes that made it look it up by that.
drop function if exists public._bank_link(text, bigint[], bigint[]);
create or replace function public._bank_link(p_how text, p_bank bigint[], p_ledger bigint[], p_id bigint default null) returns bigint
language plpgsql set search_path to 'public', 'pg_temp' as $$
declare
  v_move boolean := cardinality(p_ledger) = 0;
  v_link bigint;
  v_month text;
begin
  if cardinality(p_bank) = 0 then raise exception 'Choose at least one bank row.'; end if;
  if (select count(*) from bank_rows where id = any (p_bank)) <> cardinality(p_bank) then raise exception 'A bank row is gone. Reload the page.'; end if;
  for v_month in select distinct month from bank_rows where id = any (p_bank) order by 1 loop perform public._bank_month_open(v_month); end loop;
  if exists (select 1 from bank_match_rows where bank_row_id = any (p_bank))
     or exists (select 1 from bank_match_entries where transaction_id = any (p_ledger)) then
    raise exception 'One of those rows is already matched. Reload the page.';
  end if;
  if exists (select 1 from bank_rows where id = any (p_bank) and is_old_money) then raise exception 'That deposit is marked as money from the old account.'; end if;
  if v_move then
    if cardinality(p_bank) < 2 then raise exception 'Choose a ledger entry, or bank rows that cancel out.'; end if;
    if (select sum(amount) from bank_rows where id = any (p_bank)) <> 0 then raise exception 'Those rows don’t add up to the same amount.'; end if;
  else
    perform 1 from financial_transactions where id = any (p_ledger) order by id for update;
    if (select count(*) from financial_transactions where id = any (p_ledger) and account in ('checking', 'savings') and voided_at is null) <> cardinality(p_ledger) then
      raise exception 'Only live checking or savings entries can be matched. Reload the page.';
    end if;
    if (select sum(amount) from bank_rows where id = any (p_bank)) <> (select sum(amount) from financial_transactions where id = any (p_ledger)) then
      raise exception 'Those rows don’t add up to the same amount.';
    end if;
  end if;
  if p_id is null then
    insert into bank_match_links (is_move, how) values (v_move, p_how) returning id into v_link;
  else
    insert into bank_match_links (id, is_move, how) overriding system value values (p_id, v_move, p_how) returning id into v_link;
  end if;
  insert into bank_match_rows (bank_row_id, link_id) select b, v_link from unnest(p_bank) b;
  insert into bank_match_entries (transaction_id, link_id) select t, v_link from unnest(p_ledger) t;
  return v_link;
end;
$$;

-- Ends these matches and returns each one whole, so it can be put back. Every month they touch has to be open.
create or replace function public._bank_unlink(p_links bigint[]) returns jsonb
language plpgsql set search_path to 'public', 'pg_temp' as $$
declare
  v_month text;
  v_out jsonb;
begin
  for v_month in select distinct b.month from bank_match_rows r join bank_rows b on b.id = r.bank_row_id where r.link_id = any (p_links) order by 1 loop
    perform public._bank_month_open(v_month);
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'how', k.how,
           'bank', (select coalesce(jsonb_agg(r.bank_row_id order by r.bank_row_id), '[]'::jsonb) from bank_match_rows r where r.link_id = k.id),
           'ledger', (select coalesce(jsonb_agg(e.transaction_id order by e.transaction_id), '[]'::jsonb) from bank_match_entries e where e.link_id = k.id)) order by k.id), '[]'::jsonb)
    into v_out from bank_match_links k where k.id = any (p_links);
  delete from bank_match_links where id = any (p_links);
  return v_out;
end;
$$;

-- Puts ended matches back. Whatever the matcher has done with their rows since gives way; a person's work doesn't.
create or replace function public._bank_relink(p_old jsonb) returns void
language plpgsql set search_path to 'public', 'pg_temp' as $$
declare
  k jsonb;
  v_bank bigint[];
  v_ledger bigint[];
  v_links bigint[];
  v_freed bigint[];
begin
  select coalesce(array_agg(x::bigint), '{}') into v_bank from jsonb_array_elements(p_old) o, jsonb_array_elements_text(o -> 'bank') x;
  select coalesce(array_agg(x::bigint), '{}') into v_ledger from jsonb_array_elements(p_old) o, jsonb_array_elements_text(o -> 'ledger') x;
  v_links := public._bank_links_of(v_bank, v_ledger);
  if exists (select 1 from bank_match_links where id = any (v_links) and how = 'hand') then
    raise exception 'One of those rows has been sorted out since, so that can’t be undone here.';
  end if;
  select coalesce(array_agg(transaction_id), '{}') into v_freed from bank_match_entries where link_id = any (v_links);
  perform public._bank_unlink(v_links);
  for k in select * from jsonb_array_elements(p_old) loop
    select coalesce(array_agg(x::bigint), '{}') into v_bank from jsonb_array_elements_text(k -> 'bank') x;
    select coalesce(array_agg(x::bigint), '{}') into v_ledger from jsonb_array_elements_text(k -> 'ledger') x;
    perform public._bank_link(k ->> 'how', v_bank, v_ledger, (k ->> 'id')::bigint);
  end loop;
  perform public._bank_rewait(v_freed);
end;
$$;

-- The matches any of these rows or entries are in.
create or replace function public._bank_links_of(p_bank bigint[], p_ledger bigint[]) returns bigint[]
language sql stable set search_path to 'public', 'pg_temp' as $$
  select coalesce(array_agg(id order by id), '{}') from (
    select link_id as id from bank_match_rows where bank_row_id = any (p_bank)
    union select link_id from bank_match_entries where transaction_id = any (p_ledger)) x
$$;

create or replace function public.bank_recon_apply(p_actor bigint, p_op jsonb) returns jsonb
language plpgsql set search_path to 'public', 'pg_temp' as $$
declare
  v_op text := p_op ->> 'op';
  v_month text := p_op ->> 'month';
  v_bank bigint := (p_op ->> 'bank_row_id')::bigint;
  v_tx bigint := (p_op ->> 'transaction_id')::bigint;
  b bank_rows;
  t financial_transactions;
  a audit_log;
  d jsonb;
  k jsonb;
  v_link bigint;
  v_ids bigint[];
  v_entries bigint[];
  v_owner text;
  v_other text;
  v_added integer := 0;
  v_fix bigint;
  v_now timestamptz := now();
  v_snap jsonb;
  v_old jsonb := '[]'::jsonb;
  v_ends bigint[];
  v_months text[];
  v_pairs jsonb;
  v_row_pairs jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('bank_recon'));
  perform public._bank_sweep();

  if v_bank is not null then
    select * into b from bank_rows where id = v_bank;
    if not found then raise exception 'That bank row is gone. Reload the page.'; end if;
    v_month := b.month;
    perform public._bank_month_open(v_month);
  end if;
  if v_tx is not null and v_op <> 'change_back' then
    select * into t from financial_transactions where id = v_tx for update;
    if not found or t.voided_at is not null or t.account not in ('checking', 'savings') then raise exception 'That ledger entry has changed. Reload the page.'; end if;
  end if;

  if v_op = 'auto' then
    -- Computed by the app from the same rows. Anything that no longer holds is left for the next run.
    for k in select * from jsonb_array_elements(coalesce(p_op -> 'links', '[]'::jsonb)) loop
      select coalesce(array_agg(x::bigint), '{}') into v_ids from jsonb_array_elements_text(k -> 'bank') x;
      select coalesce(array_agg(x::bigint), '{}') into v_entries from jsonb_array_elements_text(coalesce(k -> 'ledger', '[]'::jsonb)) x;
      continue when exists (select 1 from bank_match_rejects where bank_row_id = any (v_ids) and transaction_id = any (v_entries))
                 or (cardinality(v_entries) = 0 and exists (select 1 from bank_row_rejects where bank_row_id = any (v_ids) and other_row_id = any (v_ids)));
      begin
        perform public._bank_link('auto', v_ids, v_entries);
        v_added := v_added + 1;
      exception when raise_exception then null;
      end;
    end loop;
    return jsonb_build_object('added', v_added);

  elsif v_op = 'link' then
    select coalesce(array_agg(x::bigint), '{}') into v_ids from jsonb_array_elements_text(p_op -> 'bank') x;
    select coalesce(array_agg(x::bigint), '{}') into v_entries from jsonb_array_elements_text(coalesce(p_op -> 'ledger', '[]'::jsonb)) x;
    -- The page says which matches it showed as ending. Anything else ended or made since, and nobody saw it.
    select coalesce(array_agg(x::bigint order by x::bigint), '{}') into v_ends from jsonb_array_elements_text(coalesce(p_op -> 'replace', '[]'::jsonb)) x;
    if cardinality(v_ends) > 0 and public._bank_links_of(v_ids, v_entries) <> v_ends then raise exception 'One of those rows has been matched differently since. Reload the page.'; end if;
    v_old := public._bank_unlink(v_ends);
    v_link := public._bank_link('hand', v_ids, v_entries);
    -- Undo puts these back, or the pair would be matched again at once.
    with gone as (delete from bank_match_rejects where bank_row_id = any (v_ids) and transaction_id = any (v_entries) returning *)
      select coalesce(jsonb_agg(jsonb_build_array(bank_row_id, transaction_id)), '[]'::jsonb) into d from gone;
    with gone as (delete from bank_row_rejects where bank_row_id = any (v_ids) and other_row_id = any (v_ids) returning *)
      select coalesce(jsonb_agg(jsonb_build_array(bank_row_id, other_row_id)), '[]'::jsonb) into k from gone;
    -- What was taken out of an ended match stays apart from the rest of it, or unmatching this later would bring the wrong one back.
    with gone as (
      insert into bank_match_rejects (bank_row_id, transaction_id)
      select x::bigint, y::bigint from jsonb_array_elements(v_old) o, jsonb_array_elements_text(o -> 'bank') x, jsonb_array_elements_text(o -> 'ledger') y
       where (x::bigint = any (v_ids)) <> (y::bigint = any (v_entries)) on conflict do nothing returning *)
      select coalesce(jsonb_agg(jsonb_build_array(bank_row_id, transaction_id)), '[]'::jsonb) into v_pairs from gone;
    with gone as (
      insert into bank_row_rejects (bank_row_id, other_row_id)
      select x::bigint, y::bigint from jsonb_array_elements(v_old) o, jsonb_array_elements_text(o -> 'bank') x, jsonb_array_elements_text(o -> 'bank') y
       where jsonb_array_length(o -> 'ledger') = 0 and x::bigint < y::bigint and (x::bigint = any (v_ids)) <> (y::bigint = any (v_ids)) on conflict do nothing returning *)
      select coalesce(jsonb_agg(jsonb_build_array(bank_row_id, other_row_id)), '[]'::jsonb) into v_row_pairs from gone;
    perform public._bank_rewait((select coalesce(array_agg(y::bigint), '{}') from jsonb_array_elements(v_old) o, jsonb_array_elements_text(o -> 'ledger') y));
    select array_agg(distinct month order by month) into v_months from bank_rows
     where id = any (v_ids) or id in (select x::bigint from jsonb_array_elements(v_old) o, jsonb_array_elements_text(o -> 'bank') x);
    select * into b from bank_rows where id = any (v_ids) order by posted_on, id limit 1;
    v_month := v_months[1];
    v_fix := public._bank_log(p_actor, v_month, 'link', case
                                when cardinality(v_ends) > 0 then 'Match changed'
                                when cardinality(v_entries) > 0 then 'Matched by hand'
                                when (select count(distinct account) from bank_rows where id = any (v_ids)) > 1 then 'Matched as a transfer'
                                else 'Matched as rows that cancel out' end,
                              jsonb_build_object('link', v_link, 'bank', v_ids, 'ledger', v_entries, 'title', b.description, 'rejects', d, 'row_rejects', k,
                                                 'months', v_months, 'replaced', v_old, 'kept_apart', v_pairs, 'kept_apart_rows', v_row_pairs));

  elsif v_op = 'unlink' then
    select link_id into v_link from bank_match_rows where bank_row_id = v_bank;
    if v_link is null then raise exception 'That row isn’t matched any more. Reload the page.'; end if;
    select array_agg(bank_row_id) into v_ids from bank_match_rows where link_id = v_link;
    select coalesce(array_agg(transaction_id), '{}') into v_entries from bank_match_entries where link_id = v_link;
    v_old := public._bank_unlink(array[v_link]);
    insert into bank_match_rejects (bank_row_id, transaction_id) select x, y from unnest(v_ids) x cross join unnest(v_entries) y on conflict do nothing;
    if cardinality(v_entries) = 0 then
      insert into bank_row_rejects (bank_row_id, other_row_id) select x, y from unnest(v_ids) x cross join unnest(v_ids) y where x < y on conflict do nothing;
    end if;
    perform public._bank_rewait(v_entries);
    v_fix := public._bank_log(p_actor, v_month, 'unlink', 'Unmatched', jsonb_build_object('bank', v_ids, 'ledger', v_entries, 'title', b.description, 'replaced', v_old,
                                                   'months', (select array_agg(distinct month order by month) from bank_rows where id = any (v_ids))));

  elsif v_op = 'reject' then
    if b.id is null or t.id is null then raise exception 'Choose a bank row and a ledger entry.'; end if;
    insert into bank_match_rejects (bank_row_id, transaction_id) values (b.id, t.id) on conflict do nothing;
    v_fix := public._bank_log(p_actor, v_month, 'reject', 'Kept as two different payments', jsonb_build_object('bank', array[b.id], 'ledger', array[t.id], 'title', b.description));

  elsif v_op = 'wait' then
    if t.id is null then raise exception 'Choose a ledger entry.'; end if;
    perform public._bank_month_open(v_month);
    if exists (select 1 from bank_match_entries where transaction_id = t.id) then raise exception 'That entry is already matched. Reload the page.'; end if;
    insert into bank_waiting (transaction_id) values (t.id) on conflict do nothing;
    v_fix := public._bank_log(p_actor, v_month, 'wait', 'Waiting for the bank', jsonb_build_object('transaction', t.id, 'title', coalesce(t.memo, 'Ledger entry')));

  elsif v_op = 'old_money' then
    if b.amount <= 0 then raise exception 'Only a deposit can be money from the old account.'; end if;
    if exists (select 1 from bank_match_rows where bank_row_id = b.id) then raise exception 'That deposit is already matched. Unmatch it first.'; end if;
    update bank_rows set is_old_money = true where id = b.id;
    v_fix := public._bank_log(p_actor, v_month, 'old_money', 'Money from the old account', jsonb_build_object('bank', array[b.id], 'title', b.description));

  elsif v_op = 'add_entry' then
    if exists (select 1 from bank_match_rows where bank_row_id = b.id) or b.is_old_money then raise exception 'That bank row is already explained. Reload the page.'; end if;
    insert into financial_transactions (occurred_on, account, amount, kind, method, memo, bucket_id, source, entered_by_person_id)
    values (b.posted_on, 'checking', b.amount, p_op ->> 'kind', nullif(p_op ->> 'method', ''), nullif(btrim(p_op ->> 'memo'), ''),
            (p_op ->> 'bucket_id')::bigint, 'app', p_actor)
    returning * into t;
    v_link := public._bank_link('hand', array[b.id], array[t.id]);
    v_fix := public._bank_log(p_actor, v_month, 'add_entry', 'Added to the ledger',
                              jsonb_build_object('transaction', t.id, 'link', v_link, 'amount', t.amount, 'title', b.description));

  elsif v_op = 'use_bank_amount' then
    if b.id is null or t.id is null then raise exception 'Choose a bank row and a ledger entry.'; end if;
    v_owner := public._bank_entry_owner(t);
    if v_owner is not null then raise exception 'This entry belongs to %. Change it there.', v_owner; end if;
    if exists (select 1 from bank_match_entries where transaction_id = t.id) then raise exception 'That entry is already matched. Reload the page.'; end if;
    update financial_transactions set amount = b.amount, updated_at = v_now where id = t.id;
    v_link := public._bank_link('hand', array[b.id], array[t.id]);
    v_fix := public._bank_log(p_actor, v_month, 'use_bank_amount', 'Ledger changed to the bank’s amount',
                              jsonb_build_object('transaction', t.id, 'link', v_link, 'old', t.amount, 'new', b.amount, 'title', b.description));

  elsif v_op = 'void_entry' then
    if t.id is null then raise exception 'Choose a ledger entry.'; end if;
    perform public._bank_month_open(v_month);
    v_entries := array[t.id];
    v_owner := public._bank_entry_owner(t);
    if v_owner = 'a transfer' then
      -- A move between checking and savings doesn't belong in the ledger, so both halves go together.
      select array_agg(id order by id) into v_entries from financial_transactions where transfer_group = t.transfer_group and voided_at is null;
      perform 1 from financial_transactions where id = any (v_entries) order by id for update;
      if exists (select 1 from financial_transactions where id = any (v_entries) and account = 'savings')
         and not exists (select 1 from financial_transactions where id = any (v_entries) and account not in ('checking', 'savings')) then
        v_owner := null;
      end if;
    end if;
    if v_owner is not null then raise exception 'This entry belongs to %. Change it there.', v_owner; end if;
    if exists (select 1 from bank_match_entries where transaction_id = any (v_entries)) then raise exception 'That entry is matched to the bank. Unmatch it first.'; end if;
    update financial_transactions set voided_at = v_now, voided_by_person_id = p_actor, void_reason = 'Not at the bank (bank reconciliation)' where id = any (v_entries);
    v_fix := public._bank_log(p_actor, v_month, 'void_entry', case when cardinality(v_entries) > 1 then 'Transfer voided' else 'Entry voided' end,
                              jsonb_build_object('transaction', t.id, 'voided', v_entries, 'at', v_now, 'title', coalesce(t.memo, 'Ledger entry')));

  elsif v_op = 'change_back' then
    -- One entry back to what it was when the month was reconciled. Allowed while the month is finished: it is what clears the flag.
    select snapshot into v_snap from bank_months where month = v_month for update;
    if v_snap is null then raise exception 'That month hasn’t been reconciled.'; end if;
    select * into t from financial_transactions where id = v_tx for update;
    if not found then raise exception 'That ledger entry is gone. Reload the page.'; end if;
    if coalesce(v_snap -> 'waiting', '[]'::jsonb) @> to_jsonb(v_tx) then
      -- It was waiting for the bank, and lost its match since. The ledger itself doesn't change.
      if t.voided_at is not null or t.account not in ('checking', 'savings') or exists (select 1 from bank_match_entries where transaction_id = t.id) then
        raise exception 'That ledger entry has changed. Reload the page.';
      end if;
      insert into bank_waiting (transaction_id) values (t.id) on conflict do nothing;
      v_fix := public._bank_log(p_actor, v_month, 'change_back', 'Waiting for the bank again', jsonb_build_object('transaction', t.id, 'title', coalesce(t.memo, 'Ledger entry')));
      return jsonb_build_object('fix_id', v_fix, 'month', v_month, 'transaction_id', t.id);
    end if;
    v_owner := public._bank_entry_owner(t);
    if v_owner is not null then raise exception 'This entry belongs to %. Change it there.', v_owner; end if;
    select e into d from jsonb_array_elements(coalesce(v_snap -> 'matches', '[]'::jsonb)) m, jsonb_array_elements(m -> 'ledger') e where (e ->> 'id')::bigint = v_tx limit 1;
    if d is null then
      select e into d from jsonb_array_elements(coalesce(v_snap -> 'open', '[]'::jsonb)) e where (e ->> 'id')::bigint = v_tx limit 1;
    end if;
    if d is null then
      -- Added after the month was reconciled.
      if t.voided_at is not null or exists (select 1 from bank_match_entries where transaction_id = t.id) or to_char(t.occurred_on, 'YYYY-MM') <> v_month then
        raise exception 'That ledger entry has changed. Reload the page.';
      end if;
      update financial_transactions set voided_at = v_now, voided_by_person_id = p_actor, void_reason = 'Added after the month was reconciled' where id = t.id;
    else
      update financial_transactions set amount = (d ->> 'amount')::numeric, account = coalesce(d ->> 'account', case when account in ('checking', 'savings') then account else 'checking' end), occurred_on = (d ->> 'date')::date,
             voided_at = null, voided_by_person_id = null, void_reason = null, updated_at = v_now
       where id = t.id;
      -- In a reopened month the match ended with the change. Put it back when everything in it is still free.
      select m into k from jsonb_array_elements(coalesce(v_snap -> 'matches', '[]'::jsonb)) m
       where exists (select 1 from jsonb_array_elements(m -> 'ledger') e where (e ->> 'id')::bigint = v_tx) limit 1;
      if k is not null and not exists (select 1 from bank_match_entries where transaction_id = t.id) then
        select coalesce(array_agg(x::bigint), '{}') into v_ids from jsonb_array_elements_text(k -> 'bank') x;
        select coalesce(array_agg((e ->> 'id')::bigint), '{}') into v_entries from jsonb_array_elements(k -> 'ledger') e;
        begin
          perform public._bank_link('hand', v_ids, v_entries);
        exception when raise_exception then null;
        end;
      end if;
    end if;
    v_fix := public._bank_log(p_actor, v_month, 'change_back', case when d is null then 'Entry added later was voided' else 'Changed back to what was reconciled' end,
                              jsonb_build_object('transaction', t.id, 'from', jsonb_build_object('amount', t.amount, 'date', t.occurred_on, 'account', t.account, 'voided_at', t.voided_at),
                                                 'to', d, 'title', coalesce(t.memo, 'Ledger entry')));

  elsif v_op = 'undo' then
    select * into a from audit_log where id = (p_op ->> 'fix_id')::bigint and area = 'finance' and action like 'bank.%';
    if not found then raise exception 'There’s nothing to undo there.'; end if;
    if exists (select 1 from audit_log where area = 'finance' and action = 'bank.undo' and details ->> 'undoes' = a.id::text) then raise exception 'That was already undone.'; end if;
    d := a.details;
    v_month := a.entity_id;
    perform public._bank_month_open(v_month);
    select coalesce(array_agg(x::bigint), '{}') into v_ids from jsonb_array_elements_text(coalesce(d -> 'bank', '[]'::jsonb)) x;
    select coalesce(array_agg(x::bigint), '{}') into v_entries from jsonb_array_elements_text(coalesce(d -> 'ledger', '[]'::jsonb)) x;
    if d ? 'transaction' then select * into t from financial_transactions where id = (d ->> 'transaction')::bigint for update; end if;

    if a.action = 'bank.link' then
      delete from bank_match_links where id = (d ->> 'link')::bigint;
      if not found then raise exception 'That match has changed since, so it can’t be undone here.'; end if;
      for v_other in select * from jsonb_array_elements_text(coalesce(d -> 'months', '[]'::jsonb)) loop perform public._bank_month_open(v_other); end loop;
      delete from bank_match_rejects r using jsonb_array_elements(coalesce(d -> 'kept_apart', '[]'::jsonb)) x
       where r.bank_row_id = (x ->> 0)::bigint and r.transaction_id = (x ->> 1)::bigint;
      delete from bank_row_rejects r using jsonb_array_elements(coalesce(d -> 'kept_apart_rows', '[]'::jsonb)) x
       where r.bank_row_id = (x ->> 0)::bigint and r.other_row_id = (x ->> 1)::bigint;
      perform public._bank_relink(coalesce(d -> 'replaced', '[]'::jsonb));
      insert into bank_match_rejects (bank_row_id, transaction_id)
        select (x ->> 0)::bigint, (x ->> 1)::bigint from jsonb_array_elements(coalesce(d -> 'rejects', '[]'::jsonb)) x on conflict do nothing;
      insert into bank_row_rejects (bank_row_id, other_row_id)
        select (x ->> 0)::bigint, (x ->> 1)::bigint from jsonb_array_elements(coalesce(d -> 'row_rejects', '[]'::jsonb)) x on conflict do nothing;
      perform public._bank_rewait(v_entries);
    elsif a.action = 'bank.unlink' then
      delete from bank_match_rejects where bank_row_id = any (v_ids) and transaction_id = any (v_entries);
      delete from bank_row_rejects where bank_row_id = any (v_ids) and other_row_id = any (v_ids);
      -- Fixes from before matches were kept whole only say what was in them.
      if d ? 'replaced' then perform public._bank_relink(d -> 'replaced');
      else perform public._bank_link('hand', v_ids, v_entries); end if;
    elsif a.action = 'bank.reject' then
      if exists (select 1 from bank_match_rows where bank_row_id = any (v_ids)) or exists (select 1 from bank_match_entries where transaction_id = any (v_entries))
         or exists (select 1 from bank_waiting where transaction_id = any (v_entries))
         or exists (select 1 from financial_transactions where id = any (v_entries) and voided_at is not null) then
        raise exception 'One of those rows has been sorted out since, so that can’t be undone here.';
      end if;
      delete from bank_match_rejects where bank_row_id = any (v_ids) and transaction_id = any (v_entries);
    elsif a.action = 'bank.wait' then
      delete from bank_waiting where transaction_id = t.id;
    elsif a.action = 'bank.old_money' then
      update bank_rows set is_old_money = false where id = any (v_ids);
    elsif a.action = 'bank.add_entry' then
      if t.id is null or t.voided_at is not null or t.amount <> (d ->> 'amount')::numeric or t.account not in ('checking', 'savings') or t.updated_at is not null then
        raise exception 'That entry has changed since, so it can’t be undone here.';
      end if;
      delete from bank_match_links where id = (d ->> 'link')::bigint;
      if not found then raise exception 'That entry has been matched differently since, so it can’t be undone here.'; end if;
      update financial_transactions set voided_at = v_now, voided_by_person_id = p_actor, void_reason = 'Undone in bank reconciliation' where id = t.id;
    elsif a.action = 'bank.use_bank_amount' then
      if t.id is null or t.voided_at is not null or t.amount <> (d ->> 'new')::numeric or t.account not in ('checking', 'savings') then raise exception 'That entry has changed since, so it can’t be undone here.'; end if;
      delete from bank_match_links where id = (d ->> 'link')::bigint;
      if not found then raise exception 'That entry has been matched differently since, so it can’t be undone here.'; end if;
      update financial_transactions set amount = (d ->> 'old')::numeric, updated_at = v_now where id = t.id;
      perform public._bank_rewait(array[t.id]);
    elsif a.action = 'bank.void_entry' then
      if t.id is null or t.voided_at is distinct from (d ->> 'at')::timestamptz then raise exception 'That entry has changed since, so it can’t be undone here.'; end if;
      update financial_transactions set voided_at = null, voided_by_person_id = null, void_reason = null
       where id in (select x::bigint from jsonb_array_elements_text(d -> 'voided') x) and voided_at = t.voided_at;
    else
      raise exception 'That can’t be undone.';
    end if;
    perform public._bank_log(p_actor, v_month, 'undo', 'Undid: ' || a.summary, jsonb_build_object('undoes', a.id));
    return jsonb_build_object('undone', a.id);

  elsif v_op = 'old_money_done' then
    -- done: 'more' (still coming), 'closed' (all here, with whatever remainder is accepted), or 'open' (take either back).
    perform public._bank_month_open(v_month);
    if p_op ->> 'state' = 'closed' then
      if coalesce((p_op ->> 'accepted')::numeric, 0) <> 0 and coalesce(btrim(p_op ->> 'reason'), '') = '' then raise exception 'Say why the difference is accepted.'; end if;
      if exists (select 1 from bank_months where old_money_closed and month <> v_month) then raise exception 'That was already settled in another month.'; end if;
      if exists (select 1 from bank_rows where is_old_money and month > v_month) then raise exception 'A later month has more money from the old account.'; end if;
    end if;
    update bank_months set old_money_closed = (p_op ->> 'state' = 'closed'), old_money_more = (p_op ->> 'state' = 'more'),
           old_money_accepted = case when p_op ->> 'state' = 'closed' then coalesce((p_op ->> 'accepted')::numeric, 0) else 0 end,
           old_money_reason = case when p_op ->> 'state' = 'closed' then nullif(btrim(p_op ->> 'reason'), '') end
     where month = v_month;
    v_fix := public._bank_log(p_actor, v_month, 'old_money_done', 'Money from the old account: ' || (p_op ->> 'state'), p_op - 'op');

  elsif v_op = 'edit_month' then
    -- The note can change any time; the balances only while the month is open.
    if p_op ? 'balances' then
      perform public._bank_month_open(v_month);
      for k in select * from jsonb_array_elements(p_op -> 'balances') loop
        update bank_month_balances set start_balance = (k ->> 'start')::numeric, end_balance = (k ->> 'end')::numeric
         where month = k ->> 'month' and account = k ->> 'account'
           and not exists (select 1 from bank_months f where f.month = k ->> 'month' and f.finished_at is not null);
      end loop;
    end if;
    update bank_months set note = nullif(btrim(p_op ->> 'note'), '') where month = v_month;
    if not found then raise exception 'That month’s statement was deleted. Reload the page.'; end if;
    v_fix := public._bank_log(p_actor, v_month, 'edit_month', 'Edited ' || public._bank_month_name(v_month), p_op - 'op');

  elsif v_op = 'cover_month' then
    -- The treasurer says nothing else happened at the bank after the files end, so both balances hold to the last day.
    perform public._bank_month_open(v_month);
    update bank_month_balances set covered_through = (to_date(v_month || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date where month = v_month;
    v_fix := public._bank_log(p_actor, v_month, 'cover_month', 'Files cover all of ' || public._bank_month_name(v_month), '{}'::jsonb);

  elsif v_op = 'finish' then
    perform public._bank_month_open(v_month);
    select min(month) into v_other from bank_months where month < v_month and finished_at is null;
    if v_other is not null then raise exception 'Finish % first.', public._bank_month_name(v_other); end if;
    -- The figures were worked out from what the app read; anything done here since makes them stale.
    if p_op ? 'after' and exists (select 1 from audit_log where area = 'finance' and action like 'bank.%' and id > (p_op ->> 'after')::bigint) then
      raise exception 'Someone else changed this month. Reload the page.';
    end if;
    if (p_op ->> 'difference')::numeric <> 0 and coalesce(btrim(p_op ->> 'reason'), '') = '' then raise exception 'Say why it’s closing with a difference.'; end if;
    update bank_months set finished_at = v_now, finished_by_person_id = p_actor, difference = (p_op ->> 'difference')::numeric,
           close_reason = nullif(btrim(p_op ->> 'reason'), ''), snapshot = coalesce(p_op -> 'snapshot', '{}'::jsonb) where month = v_month;
    v_fix := public._bank_log(p_actor, v_month, 'finish', public._bank_month_name(v_month) || ' reconciled',
                              jsonb_build_object('difference', p_op -> 'difference', 'reason', p_op ->> 'reason'));

  elsif v_op = 'reopen' then
    select string_agg(public._bank_month_name(month), ', then ' order by month desc) into v_other from bank_months where month > v_month and finished_at is not null;
    if v_other is not null then raise exception 'Months are reopened newest first. Reopen % first.', v_other; end if;
    update bank_months set finished_at = null, finished_by_person_id = null, difference = null, close_reason = null where month = v_month and finished_at is not null;
    if not found then raise exception 'That month isn’t reconciled.'; end if;
    perform public._bank_sweep();
    v_fix := public._bank_log(p_actor, v_month, 'reopen', public._bank_month_name(v_month) || ' reopened', '{}'::jsonb);

  elsif v_op = 'delete_month' then
    perform public._bank_month_open(v_month);
    select max(month) into v_other from bank_months where month > v_month;
    if v_other is not null then raise exception 'Delete the newest month first: %.', public._bank_month_name(v_other); end if;
    select array_agg(distinct r.link_id) into v_ids from bank_match_rows r join bank_rows x on x.id = r.bank_row_id where x.month = v_month;
    select min(x.month) into v_other from bank_match_rows r join bank_rows x on x.id = r.bank_row_id join bank_months m on m.month = x.month and m.finished_at is not null
     where r.link_id = any (v_ids);
    if v_other is not null then raise exception 'A match here includes bank rows from %, which is reconciled. Reopen that month first.', public._bank_month_name(v_other); end if;
    select coalesce(array_agg(transaction_id), '{}') into v_entries from bank_match_entries where link_id = any (v_ids);
    delete from bank_match_links where id = any (v_ids);
    perform public._bank_rewait(v_entries);
    delete from bank_rows where month = v_month;
    delete from bank_months where month = v_month;
    v_fix := public._bank_log(p_actor, v_month, 'delete_month', public._bank_month_name(v_month) || ' bank rows deleted', '{}'::jsonb);

  else
    raise exception 'Unknown bank reconciliation step.';
  end if;
  return jsonb_build_object('fix_id', v_fix, 'month', v_month) || case when t.id is null then '{}'::jsonb else jsonb_build_object('transaction_id', t.id) end;
end;
$$;

revoke all on function public._bank_link(text, bigint[], bigint[], bigint), public._bank_links_of(bigint[], bigint[]), public._bank_unlink(bigint[]),
  public._bank_relink(jsonb) from public, anon, authenticated;
grant execute on function public._bank_link(text, bigint[], bigint[], bigint), public._bank_links_of(bigint[], bigint[]), public._bank_unlink(bigint[]),
  public._bank_relink(jsonb) to service_role;
