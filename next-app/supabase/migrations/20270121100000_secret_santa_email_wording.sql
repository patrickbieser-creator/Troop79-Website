-- Secret Santa: a leader's own wording for the two emails (Join, Match ready).
--
-- EXPAND ONLY: four nullable columns. Null means "the site's default wording", so the live code, which does not
-- read them, is unaffected and this deploys before the code (D-404). No versions or history (Patrick, 2026-12-07):
-- a save overwrites.
--
-- The wording may carry placeholders ({budget}, {join_by}, …) that the app fills in when the email is built, so a
-- change to the setup still reaches saved wording.

alter table public.ss_exchanges
  add column join_subject  text check (length(btrim(join_subject)) between 1 and 150),
  add column join_body     text check (length(btrim(join_body)) between 1 and 4000),
  add column ready_subject text check (length(btrim(ready_subject)) between 1 and 150),
  add column ready_body    text check (length(btrim(ready_body)) between 1 and 4000);

comment on column public.ss_exchanges.join_subject is 'Join email subject and heading; null = the default wording.';
comment on column public.ss_exchanges.join_body is 'Join email body: blank line = new paragraph, "- " lines = a list, {button} = the sign-in button; null = default.';
comment on column public.ss_exchanges.ready_subject is 'Match ready email subject and heading; null = the default wording.';
comment on column public.ss_exchanges.ready_body is 'Match ready email body, same format as join_body; null = default.';
