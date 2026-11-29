-- Wreath sale › Scout credits (Patrick, 2026-11-28): post each scout's wreath-sale earnings to their scout account.
--
-- One financial_transactions row per scout per posting: account 'scout_account', kind 'fundraiser', method null,
-- ledger_role 'scout_credit', wreath_sale_id = the sale. No offsetting row: a scout_account credit earmarks money
-- already in checking (Mark paid / the Stripe webhook booked it), and Available funds is derived as checking +
-- savings − every scout account, so the general fund drops by the credit on its own.
--
-- Posting is by DIFFERENCE, not once-only: the screen proposes earned − already credited, so a late payment is a
-- top-up and a second run posts nothing. "Already credited" = the non-voided scout_credit rows for this sale and
-- person; voiding one in the Financial Ledger re-opens that amount.

alter table public.financial_transactions
  add column if not exists wreath_sale_id bigint references public.wreath_sales(id) on delete restrict;

create index if not exists financial_transactions_wreath_sale_credit
  on public.financial_transactions (wreath_sale_id, person_id)
  where wreath_sale_id is not null and voided_at is null;

-- The full list from 20270102100000_event_payment_options, plus 'scout_credit'.
alter table public.financial_transactions drop constraint if exists financial_transactions_ledger_role_check;
alter table public.financial_transactions add constraint financial_transactions_ledger_role_check
  check (ledger_role in ('payment', 'fee', 'refund', 'donation', 'donation_refund', 'fee_cover', 'fee_cover_refund', 'scout_credit'));

-- A scout credit belongs to a sale and a scout; nothing else carries a wreath_sale_id.
alter table public.financial_transactions drop constraint if exists financial_transactions_scout_credit_shape;
alter table public.financial_transactions add constraint financial_transactions_scout_credit_shape
  check ((ledger_role = 'scout_credit') = (wreath_sale_id is not null)
         and (ledger_role <> 'scout_credit' or (account = 'scout_account' and kind = 'fundraiser' and person_id is not null)));

-- ── Post scout credits ───────────────────────────────────────────────────────────────────────────────────────────
-- p: sale_id, occurred_on (date), actor_person_id, bucket (name), posts: [{person_id, amount, proposed, reason, memo,
-- expected_credited}]. The server action rebuilt the proposal and checked the amounts; this re-checks what matters
-- under a lock on the sale row, so two postings at once run one after the other and the second sees the first:
--   stale        what is already credited differs from what the screen saw (someone posted or voided since)
--   reason       an amount differs from its proposal and carries no reason
--   below_zero   the post would take this sale's credits to the scout below zero
--   test_person  people.is_test
-- Any refusal rolls back every row. Returns the number of rows written.
create or replace function public.wreath_post_scout_credits(p jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_sale public.wreath_sales%rowtype;
  v_bucket bigint;
  v_post jsonb;
  v_person bigint;
  v_amount numeric(10,2);
  v_credited numeric(10,2);
  v_count integer := 0;
  v_total numeric(10,2) := 0;
  v_actor_label text;
begin
  select * into v_sale from public.wreath_sales where id = (p->>'sale_id')::bigint for update;
  if not found then raise exception 'wreath_scout_credit: sale_missing'; end if;
  v_bucket := public.bucket_id_for_name(p->>'bucket');

  for v_post in select * from jsonb_array_elements(p->'posts') loop
    v_person := (v_post->>'person_id')::bigint;
    v_amount := (v_post->>'amount')::numeric;
    if v_amount = 0 then continue; end if;
    if exists (select 1 from public.people where id = v_person and is_test) then
      raise exception 'wreath_scout_credit: test_person %', v_person;
    end if;
    if v_amount <> (v_post->>'proposed')::numeric and btrim(coalesce(v_post->>'reason', '')) = '' then
      raise exception 'wreath_scout_credit: reason %', v_person;
    end if;
    select coalesce(sum(amount), 0) into v_credited
      from public.financial_transactions
     where wreath_sale_id = v_sale.id and person_id = v_person and ledger_role = 'scout_credit' and voided_at is null;
    if v_credited <> (v_post->>'expected_credited')::numeric then
      raise exception 'wreath_scout_credit: stale %', v_person;
    end if;
    if v_credited + v_amount < 0 then
      raise exception 'wreath_scout_credit: below_zero %', v_person;
    end if;
    insert into public.financial_transactions
      (occurred_on, account, amount, kind, method, memo, person_id, bucket_id, source, entered_by_person_id,
       ledger_role, wreath_sale_id)
    values ((p->>'occurred_on')::date, 'scout_account', v_amount, 'fundraiser', null, v_post->>'memo', v_person, v_bucket,
            'app', (p->>'actor_person_id')::bigint, 'scout_credit', v_sale.id);
    v_count := v_count + 1;
    v_total := v_total + v_amount;
  end loop;

  if v_count > 0 then
    select coalesce(display_name, 'Unknown') into v_actor_label from public.people where id = (p->>'actor_person_id')::bigint;
    insert into public.audit_log (area, action, entity_type, entity_id, summary, details, actor_person_id, actor_label)
    values ('wreaths', 'post_scout_credits', 'wreath_sale', v_sale.id::text,
            format('Posted wreath sale %s credits to %s scout account%s: %s', v_sale.year, v_count,
                   case when v_count = 1 then '' else 's' end, to_char(v_total, 'FM$999990.00')),
            p->'posts', (p->>'actor_person_id')::integer, coalesce(v_actor_label, 'Unknown'));
  end if;
  return v_count;
end $$;
revoke all on function public.wreath_post_scout_credits(jsonb) from public, anon, authenticated;
