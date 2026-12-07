# Secret Santa — scouts-only gift exchange for the holiday party

**Status:** SHIPPED v1.279.0 (2026-12-07, d81f620e)
**Created:** 2026-12-06
**Priority:** High (hard deadline — gifts are swapped at the holiday party, **Sun, Dec 13, 2026**)
**Decision:** Patrick, 2026-12-06 — scouts only; budget **$20–$25**; gifts swapped at the party this Sunday.

## Overview

A Secret Santa exchange that lives on troop-79.com and uses what is already there: the `people`
spine, `household_members`, verified identity sessions (Tier 2 adult / Tier 2-S scout),
capabilities, Resend email, the audit log, and the holiday-party post in `calendar_entries`. A scout
(or a parent for their scout) joins and writes a wishlist; a leader runs the draw; on reveal day each
scout sees who they are buying for on their Members page. Nobody — including leaders — sees the full
list of matches without an audited break-glass action.

No new login, no new list of names, no new email provider.

## Problem / Opportunity

Done by hand (names in a hat, a spreadsheet) the exchange either leaks (whoever runs it knows every
match — and the organizer is usually a parent of a participant), pairs siblings, or misses kids who
weren't at the meeting the night names were drawn. Wishlists end up in texts that never reach the
giver. The site already knows every active scout, their household and their parents' emails, and
already has a verified sign-in for scouts and adults — so the exchange can be fair, secret and
reach every family with very little new code.

## Schedule (one week — the build has to fit it)

| When | What |
|---|---|
| Mon, Dec 7 | Build + deploy (Claude Code). Patrick confirms the open questions below. |
| Tue, Dec 8 (morning) | Leader opens joining; leader-triggered "Join Secret Santa" email to active-scout households. |
| Wed, Dec 9, 9 PM | Joining closes (`join_closes_at`). |
| Thu, Dec 10, ~7 AM | Leader runs the draw, checks the counts, presses Reveal; leader-triggered "Your match is ready" email. |
| Thu–Sat, Dec 10–12 | Shopping. Wishlist edits still allowed (giver sees the latest). |
| **Sun, Dec 13** | Exchange at the holiday party. Exchange closes after. |

**Fallback if the build slips past Tuesday:** keep the join form out of it. A leader exports the
participant list, `npm run secret-santa-draw` (the same pure draw function) produces the pairs,
and the reveal emails go out from the same email path. The draw function and the email are the two
pieces to finish first for exactly this reason (see Implementation Steps).

## Acceptance Criteria

Joining
- [ ] A verified **scout** session (Tier 2-S) can join, edit and withdraw **themselves** while the
      exchange is `open`, and write a wishlist.
- [ ] A verified **adult** session (Tier 2) can join, edit and withdraw any **active scout in their own
      household** (pinned server-side to their household, same rule as `requireWritableHouseholdKey`).
- [ ] The family-password cookie alone cannot join, see a wishlist, or see a match (server-side
      rejection, not hidden UI).
- [ ] Only **active scouts** can be participants — no adults, no Webelos on the roster, no inactive
      scouts (pool = `youthPersonIds` ∩ active scout rows, minus Webelos).
- [ ] After `join_closes_at` the join form is read-only for families; a leader can still add or remove
      a scout until the draw.

Draw
- [ ] Only a holder of `secret_santa.manage` can draw, re-draw, reveal, or close.
- [ ] The draw puts everyone in **one loop** (A→B→C→…→A): nobody draws themselves and no two
      scouts simply swap gifts.
- [ ] **Siblings never draw each other** — exclusions are generated from `household_members` at draw
      time; a leader can add manual exclusions before drawing.
- [ ] An impossible set of exclusions fails with a plain message naming who couldn't be placed — it
      never silently relaxes a rule.
- [ ] Re-draw is allowed only before reveal, and replaces all assignments in one transaction.

Secrecy
- [ ] The admin screen shows counts and status (joined / wishlists filled / drawn / revealed), never
      who has whom.
- [ ] "Show matches" (break-glass) requires `secret_santa.manage`, a typed reason, and writes an
      `audit_log` row (area `secret_santa`) **before** returning the list.
- [ ] The Members-area **View-as (proxy)** mode never shows a match or a recipient's wishlist — the
      card shows status only, with "Hidden in View-as mode".
- [ ] The assignments table has RLS on with no policies (service role only), like every other table
      read through `createAdminClient`.

Reveal
- [ ] Before reveal, the Members card says "Matches are revealed Thu, Dec 10" (date via `fmtDay`).
- [ ] After reveal, the scout sees: recipient's name, wishlist and "avoid" notes, the **$20–$25**
      budget, and the party date/time/place (from the linked post), plus a printable gift tag.
- [ ] Household adults of the scout see the same card for their scout (pending Open Question 1).
- [ ] The reveal email is leader-triggered with the existing dry-run preview (`confirm: true` to send),
      and **does not contain the recipient's name** — only "Your Secret Santa match is ready — sign in
      to see it" with a link to `/member/secret-santa`.

After the draw
- [ ] A scout dropped **before reveal**: leader re-draws (no one has seen anything yet).
- [ ] A scout dropped **after reveal**: no re-draw, nobody's known match changes. The dropped scout's
      recipient gets a troop backup gift; a gift already bought *for* the dropped scout goes to the
      backup pile. The admin screen shows "1 recipient needs a backup gift" (name only via break-glass).

## Test Plan

Unit (vitest, pure — `lib/secret-santa-draw.ts`):
- [ ] `Draw_ProducesSingleLoop_WhenNoExclusions()` — every participant gives once and receives once; following givers from any start visits everyone.
- [ ] `Draw_NeverPairsSelf_Or_Swaps_WhenTwoOrMoreParticipants()` — no A→A, no A→B with B→A (n ≥ 3).
- [ ] `Draw_RespectsSiblingExclusions_WhenHouseholdsShareScouts()`
- [ ] `Draw_FailsWithNames_WhenExclusionsAreImpossible()` — e.g., 3 participants who are all siblings.
- [ ] `Draw_RefusesToRun_WhenFewerThanThreeParticipants()`
- [ ] `Draw_UsesCryptoRandomness_NotMathRandom()` — injectable RNG; production uses `crypto.getRandomValues`.

Server actions / access:
- [ ] `FamilyPasswordOnly_CannotJoinOrRead_WhenNoVerifiedSession()`
- [ ] `Scout_CanJoinOnlySelf_WhenTier2S()`
- [ ] `Adult_CanJoinOnlyOwnHouseholdScouts_WhenTier2()`
- [ ] `Adult_CannotBeAParticipant_WhenAddedDirectly()`
- [ ] `Leader_WithoutCapability_CannotDraw()`
- [ ] `Leader_CannotSeeMatches_WithoutBreakGlassReason()` — and the audit row exists before the list is returned.
- [ ] `ProxyViewer_SeesStatusOnly_WhenViewingAsFamily()`
- [ ] `Redraw_IsRefused_AfterReveal()`
- [ ] `RevealEmail_OmitsRecipientName()` — render the template and assert no participant names appear.
- [ ] `Join_IsRefused_AfterJoinClosesAt()` — Central-time boundary (9:00 PM CT, not UTC).

Browser check (`npm run shot`): Members card in each state (open, joined, drawn, revealed, proxy), admin
screen before/after draw, print tag.

## Technical Approach

### Data (one migration, expand-only)

```sql
create table public.ss_exchanges (
  id              bigint generated always as identity primary key,
  name            text not null,                        -- 'Holiday Party 2026'
  post_id         integer references public.calendar_entries (id) on delete set null,
  budget_min_cents integer not null default 2000,
  budget_max_cents integer not null default 2500,
  join_closes_at  timestamptz not null,
  reveal_at       timestamptz,                          -- shown to families; reveal itself is a leader action
  status          text not null default 'draft'
                  check (status in ('draft','open','drawn','revealed','closed')),
  drawn_at timestamptz, drawn_by_person_id integer references public.people (id),
  revealed_at timestamptz, revealed_by_person_id integer references public.people (id),
  created_at timestamptz not null default now()
);

create table public.ss_participants (
  exchange_id     bigint not null references public.ss_exchanges (id) on delete cascade,
  person_id       integer not null references public.people (id),
  joined_by_person_id integer references public.people (id),  -- the scout, or the parent who enrolled them
  wishlist        text not null default '' check (length(wishlist) <= 1000),
  avoid           text not null default '' check (length(avoid) <= 300),  -- preferences, e.g. "no candy", "have every Lego set"
  status          text not null default 'active' check (status in ('active','withdrawn','dropped')),
  needs_backup_gift boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (exchange_id, person_id)
);

create table public.ss_exclusions (
  exchange_id bigint not null references public.ss_exchanges (id) on delete cascade,
  person_a integer not null references public.people (id),
  person_b integer not null references public.people (id),
  reason   text not null check (reason in ('household','manual','last_year')),
  primary key (exchange_id, person_a, person_b),
  check (person_a < person_b)                            -- symmetric; store once
);

create table public.ss_assignments (
  exchange_id bigint not null references public.ss_exchanges (id) on delete cascade,
  giver_person_id     integer not null references public.people (id),
  recipient_person_id integer not null references public.people (id),
  primary key (exchange_id, giver_person_id),
  unique (exchange_id, recipient_person_id),
  check (giver_person_id <> recipient_person_id)
);

alter table public.ss_exchanges   enable row level security;
alter table public.ss_participants enable row level security;
alter table public.ss_exclusions  enable row level security;
alter table public.ss_assignments enable row level security;
-- no policies: service role only (all reads/writes via createAdminClient in server code)
```

Same migration: widen `person_capabilities_capability_check` with `secret_santa.manage` (pattern:
`20270112100000_posts_write_capability.sql`; add it to `CAPABILITIES` in `lib/capabilities.ts` in
lockstep) and widen `audit_log_area_check` with `'secret_santa'`. Grant the capability to Patrick (and
whoever else runs the party).

A `ss_draw(exchange_id, pairs jsonb)` RPC replaces all assignments and flips status to `drawn` in one
transaction, refusing if status is `revealed` or `closed`.

### The draw (`lib/secret-santa-draw.ts`, pure)

Input: participant person ids + exclusion pairs. Shuffle with Fisher–Yates on `crypto.getRandomValues`,
treat the order as a loop (i → i+1, last → first), accept if no consecutive pair is excluded; retry up to
10,000 times. ~30 scouts with sibling-only exclusions succeeds in a handful of tries. On failure, report
the participants with the most exclusions. No seed is stored (a stored seed + list would let anyone
replay the draw).

Sibling exclusions are generated at draw time from `household_members` (two participants sharing any
household), written to `ss_exclusions` with reason `household` so the admin can see *that* they exist.

### Access

- Join / edit / withdraw: `requireVerifiedScoutIdentity()` (self only) or `requireHouseholdIdentity()`
  (own household's active scouts only). Both spend the epoch check because they write.
- Read own card: `getIdentitySessionIfValid()`; a scout reads their own participant + assignment; an
  adult reads those of their household's scouts (Open Question 1).
- Admin: `requireCapability('secret_santa.manage')` on every action.
- Proxy (`lib/member-viewer.ts`, `viewer.kind === 'proxy'`): status only, never the match.

### Screens

Public — `src/app/(public)/member/secret-santa/` + a card on `/member` (follow the "Sunday's meeting" card
pattern: a scout sees their own line, an adult one line per scout in the household):
- **Open:** Join (or "Join Ava" for a parent) → wishlist + "please avoid" fields → Save (dirty-gated per
  the Save-button standard). Withdraw link until close.
- **Closed / drawn:** "You're in. Matches revealed {fmtDay(reveal_at)}." Wishlist still editable.
- **Revealed:** "You're buying for **{first name + last initial}**", their wishlist and avoid notes, budget
  "$20–$25", party details from the linked post, **Print gift tag** (`/member/secret-santa/tag` — "To:
  Ava R. · From: your Secret Santa · Holiday Party, Sun, Dec 13").
- Public form inputs 16px; shared public components only (PageShell, Notice, Button, form kit).

Admin — `src/app/admin/(workspace)/secret-santa/` (admin tokens, `<Button>`, numbered `<FormSection>`s,
`PageTitle` with `back: null`):
1. Setup — name, linked party post, budget, join close, reveal date; Open joining.
2. Participants — table (name, joined by, wishlist filled ✓) with **no** match column; add/remove scout
   before the draw; manual exclusions.
3. Draw — "Draw" → result summary (n participants, n exclusions honored) → Re-draw / **Reveal** (danger
   Dialog confirm: "Families will see their match. You can't re-draw after this.").
4. Email — "Join" and "Match ready" sends, each with the existing dry-run recipient preview.
5. Break-glass — "Show matches" with required reason → audited → list.
6. After reveal — mark dropped; "needs backup gift" count.

Add the admin nav entry and the styleguide specimens for anything new, in the same commit (AGENTS.md).

### Email

Through `lib/email.ts` (dry run by default, `confirm: true` to send; bounced/unsubscribed filtered by
`lib/email-recipients.ts`; `EMAIL_REDIRECT_TO` in dev). Recipients for a scout: the scout's own primary
email if any, plus their household adults (scouts without email get only their parents — the existing
sign-in rule). Two templates:
- **Join:** what it is, $20–$25, joins close Wed 9 PM, link to `/member/secret-santa`.
- **Match ready:** "Your Secret Santa match is ready — sign in to see it." No names. Reminder of budget
  and party date.

## Implementation Steps

Ordered so the fallback (script draw + email) exists first.

1. Migration (tables, RLS, capability, audit area, `ss_draw` RPC); `CAPABILITIES` update; grant capability.
2. `lib/secret-santa-draw.ts` + unit tests; `scripts/secret-santa-draw.ts` (`npm run secret-santa-draw`)
   that reads participants/exclusions for an exchange and calls `ss_draw`.
3. `lib/secret-santa.ts` — data access (load exchange, participants, my card, household cards, counts) and
   the server actions with their guards; access tests.
4. Email templates + leader-triggered send actions (dry-run preview).
5. Admin screen (setup → participants → draw → reveal → email → break-glass) + nav + styleguide.
6. Members card + `/member/secret-santa` + gift tag page; proxy hides matches.
7. `npm run shot` pass on every state; `curl | grep` sweep for the JSX dropped-space gotcha.
8. Deploy; create the 2026 exchange linked to the party post; open joining; send Join email.

## Open Questions

- [ ] **1. Can a scout's parents see their scout's match?** Default in this plan: **yes** — household adults
      see the same card as their scout, because parents will usually do the buying and drive to the store.
      The alternative (scout only) keeps it a surprise inside the house but leaves parents asking the kid.
- [ ] **2. Which post is the holiday party?** Need the `calendar_entries` id (date/time/place on the reveal
      card come from it).
- [ ] **3. Who holds `secret_santa.manage`?** Ideally someone without a scout in the pool, or accept that
      the holder could break-glass (and it's logged).
- [ ] **4. Are the dates above OK?** Join closes Wed 9 PM, reveal Thu morning — gives families Thu–Sat to shop.
- [ ] **5. Backup gifts:** who brings 2–3 spare $20–$25 gifts for no-shows and post-reveal drops?

## Notes

- **No anonymous messaging between giver and recipient — deliberately out of scope.** Even scout-to-scout
  it would be a private, unmonitored channel on a troop system, which runs against the spirit of BSA Youth
  Protection (no private one-on-one digital contact; communication should be visible to parents/leaders).
  A good wishlist plus "please avoid" notes covers what hints would.
- Wishlists are written by youth. They are visible only to the assigned giver, that giver's household adults
  (if OQ1 = yes), and `secret_santa.manage` holders (for moderation — the participant list shows wishlists
  without matches).
- "Avoid" field is for preferences ("no candy", "already have every Lego Star Wars set"). If a scout has a
  real allergy, the leader's health record already knows; the wishlist should not become a health form.
- Recipient names display as first name + last initial (`firstNameOf` / existing name helpers).
- Dates: `join_closes_at` and `reveal_at` are Central instants; display with `fmtDay` / `fmtDateTime`.
- Reuse next year: `last_year` exclusion reason is in the schema now; seeding it from the previous exchange
  is a later step, not this week.
- The earlier chat design said a post-reveal drop would hand the dropped scout's recipient to their giver.
  Changed here to "backup gift, no reassignment": after reveal, every scout already knows their match, and
  changing one would confuse families and could hint at who has whom.

## Build status (2026-12-06, branch `feat/secret-santa`)

Built and tested locally; **not shipped**. Shipping needs the migration pushed to production, then the merge.

- Built: the migration, the draw, join / wishlist / withdraw, the Members card, `/member/secret-santa` with the
  match and a printed gift tag, the leader screen (setup, who's in, keep apart, draw, reveal, dropped out,
  close, Show matches), and both emails with a preview before sending.
- Differences from the plan above:
  - Ids are `bigint` (the people and post keys are), not `integer`.
  - The gift tag prints from `/member/secret-santa` itself ("Print gift tag"); there is no separate `/tag` page.
  - The `npm run secret-santa-draw` fallback was not built: the leader screen draws, and a script would print pairs.
  - The database does not insist on one live exchange; "the exchange" is the newest one that is not closed.
  - Any change to who is taking part, or to Keep apart, after a draw clears that draw (back to "Joining is open").
  - Test people (`people.is_test`) cannot take part.
  - "Family" for the never-matched rule = shares a household, shares a parent or guardian, or is recorded as a sibling.
- Decided while building, for Patrick to confirm: parents see their own scouts' matches (OQ1 = yes); the migration
  grants `secret_santa.manage` to Patrick only (OQ3); a legacy leader-password session never gets it.
- After qa-lead's review (no security hole; three fixes before production, all made):
  - The database, not the app, keeps a draw honest. Triggers on `ss_participants` and `ss_exclusions` lock the
    exchange row, clear a draw that a roster or Keep-apart change has made wrong, and refuse a join or
    withdrawal after the reveal (`SS_ROSTER_CLOSED`). A join and a draw arriving together run one after the other.
  - `ss_reveal` locks the exchange and refuses unless the draw covers exactly the scouts taking part. It counts
    the assignments and returns none.
  - A leader's Add on a scout already taking part is refused, so it cannot blank a wishlist.
  - Also: the draw's search stops after 50,000 steps; a budget over $1,000 or a deleted party post is a readable
    refusal; the email audit row records which email was sent; the party picker lists dated posts only.
- Decided by Patrick (2026-12-06): closing keeps the matches. They are not confidential once the party is over,
  and next year's exchange can use them to avoid repeat matches (the `last_year` exclusion reason is in the
  schema; nothing seeds it yet).
- Known gaps: `merge_people` does not move `ss_*` rows; the nightly production → local sync copies matches to
  dev machines; `last_year` exclusions are in the schema but nothing seeds them.
