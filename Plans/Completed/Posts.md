# Posts: News, Events and Meetings as One Thing That Grows

**Status:** SHIPPED v1.276.2–v1.277.1 (2026-12-01 to 2026-12-03). Phases 1–4b in v1.276.2; the admin UX (4c–4e,
Phase 5, Phase 6) in v1.277.0 per Plans/Completed/Posts-Admin-UX.md; QA fixes and the contract (articles and the
legacy home columns dropped) in v1.277.1. Decisions locked 2026-12-01; prototypes in `prototypes/posts/`.
**Started:** 2026-12-01
**Priority:** High (Patrick asked for the plan and prototypes the same day)
**Supersedes:** the "events are never articles" rule from Event→News promotion (D-079..D-084). It also absorbs the
home-page ordering question raised earlier on 2026-12-01.

## Overview

Patrick, 2026-12-01: entering content means deciding up front whether it is news, an event, a meeting or a hybrid,
and things often change type. A news story about HAT planning becomes an event with signups.

**The answer is one thing called a post.** A post starts as a title and a story. Adding a date puts it on the
calendar, and from there it can grow: open a signup, add an agenda, record attendance, write the recap. It stays
one row, one URL and one home-page card the whole way.

About two thirds of this is already built. Calendar Unification (2026-08-14) put meetings and events on one
spine, `calendar_entries`, and signups, money, logistics, the meeting board, planner, invites and attendance credit
all hang off `calendar_entry_id` (25 migrations). **News is the one type still separate** (the `articles` table).
This plan folds it in and renames the concept "post" everywhere a person sees it.

## Decisions Locked (2026-12-01, Patrick)

1. **"Post" is the unifying word and the URL.** Every news story, event and meeting is a post at `/posts/<slug>`.
   Admin says Posts. *(Slug rather than id: news URLs are slugs today and they read better when shared. Old
   `/events/<id>` and `/news/<slug>` links 301 to the post. Confirmed by Patrick, 2026-12-01.)*
2. **One post per real-world thing while it grows.** The HAT planning story becomes the trip and its signups on
   the same post. **The recap is a deliberate fork** (decision 8): the promo version is kept, never overwritten.
3. **One category per post.** Multiple categories (`article_categories`, the "extra topics") are not used and get
   dropped. The category also picks the page template, as it does today.
4. **Proposals stay stories.** A family- or scout-proposed post is story-only until a leader approves it. Only a
   leader can add a date, signup or agenda.
5. **An agenda can go on any post**, not just meeting-category ones. (This follows Calendar Unification decision
   5: templates never gate which layers attach.)
6. **One "New post" button.** It asks for title and story first. Category defaults to News and the date stays
   empty. Once a date is added, the post can start taking on the other layers.

### Round 2 (2026-12-01, Patrick, after the first prototypes)

7. **Placement is manual, with override everywhere.** Each post says where it appears:
   - **Home page:** *Headline*, *In Other News*, or neither, meaning it's not on the home page.
   - **Troop calendar:** a checkbox, offered only on dated posts. News never goes on the calendar.

   Automatic defaults (ordering, age-off) are conveniences; Patrick: "less of a concern as long as I have override
   ability." A post that was already showing stays up when it gets a date. It doesn't vanish into a look-ahead.
8. **Recap is a deliberate fork, and Clone is always available.** When a post reaches its recap stage, the editor
   asks; nothing changes silently. The choices:
   - **(a) recommended:** archive the promo version and clone it into a new recap post to edit;
   - **(b)** archive the post only, and write a new post yourself.

   **Clone** sits in More actions… on every post at every stage. The promo is kept so next year's repeat event can
   start from it.
9. **Recaps stay on the home page 60 days** by default, with a per-post override.
10. **Pinning only orders; pinned posts still age off.** (Agreed.)
11. **Approve publishes a family/scout proposal straight away, as News.** A layer can be removed until it holds
    data. (Agreed.)
12. **Who went is shown on the public post page:** adults by full name, scouts as "First L." (signed-in troop
    members keep seeing full scout names, per the existing troopScoutName rule).
13. **Meetings default out.** A meeting-category post defaults to no home-page placement, and the admin Posts list's
    Upcoming tab hides meetings unless "Include meetings" is ticked.
14. **"More This Week" is renamed "In Other News".**
15. **"Recognition" and "Ceremony / Recognition" merge** into one category.
16. **The archived original keeps the event** (Patrick, 2026-12-01): date, signups, money, attendance and its URL.
    The recap is a new post linked both ways (see Recap and Clone).
17. **An agenda on a non-meeting post is the agenda only:** the editor plus the public block. The planner, board,
    invites, family answers and attendance prompt stay with meeting-category posts, and the database guards are
    unchanged.
18. **Prototype round 2 answers (2026-12-01, Patrick):**
    - Keep the Assignments tab.
    - Adding a signup or agenda takes effect at once, as it does today.
    - Clone suggests the next year in the title (HAT 2027 → HAT 2028), as an editable suggestion.
    - Headline posts waiting in the queue **do** appear in In Other News until their turn.
19. **No lost functionality.** The unified editor and post page keep every feature the news editor, calendar
    workbench and meeting agenda have today, including the markdown editors with preview. See the Feature parity
    inventory.
20. **Signup round answers (2026-12-01, Patrick):**
    - A dated post with no signup shows a **Signup** tab (as today), which opens "Enable a signup". No "+ Add signup" tab.
    - The Bugle "Register Now" link points straight at `/posts/<slug>/signup` once Posts ships, not through the
      redirect.
    - The two live bugs the audit found were fixed at once (v1.276.2). The three standards breaks are fixed during the
      build (Phase 4).

21. **Admin UX review answers (2026-12-02, Patrick; Plans/Posts-Admin-UX.md decisions 4-18).** These amend earlier
    decisions here:
    - **Decision 7 (home page):** every published story stays in the home feed **automatically**: the headline plus
      up to 9 more: featured in the assigned order, then upcoming posts soonest first, then news newest first. Headline and In Other News are still
      placed by hand. The headline has a succession: the next queued headline, else the first item of the feed.
    - **Decision 10:** "arranging", not "pinning". `featured_order` is the Headline queue order;
      `other_news_order` (null = date order) arranges In Other News.
    - **Decisions 5 and 17 (agendas):** agendas only on **troop meetings and committee meetings**; committee meetings
      get theirs by turning the agenda on for the Leadership / Planning category. Other posts describe their plans in
      the story. The planner and its machinery stay troop-meeting only.
    - **Decision 9 and the home-page age-off:** a dated post leaves after its last day; **no 30/60-day timers** for
      stories or recaps. The 9-post cap and a per-post Show until do the rest.
    - **One editing right:** `news.write` and `calendar.write` merge.
    - The growth strip shows on proposals (next step: Approve & publish) and adapts to each kind of post.

## What we publish today (before)

| Attribute | News story | Calendar event | Meeting |
|---|---|---|---|
| **Table** | `articles` | `calendar_entries` | `calendar_entries` + `meetings` (agenda layer) |
| **Date** | none (publish date only) | required | required |
| **On calendar / ICS / sidebar** | never | yes, unless `on_calendar` off | always |
| **Story / summary / hero / byline** | `body`, `excerpt`, `hero_media_id`+`show_hero`, `author_name`+`author_role` | `details_md`, `description`, `hero_media_id`, `author_name` | agenda instead |
| **Families or scouts propose** | yes (`pending`) | no | no |
| **Sub-type** | `type` news / recognition | `category` → template | meeting template |
| **Categories** | several | one | one |
| **Home page** | always eligible; featured + order | opt-in inside a promo window; featured + order | not promoted |
| **Ages off** | `archived_at`, `auto_archive_at` | after last day / `promo_end` / `auto_archive_at` | n/a |
| **Signup, money, logistics** | no | yes | no |
| **Agenda, planner, invites** | no | no | yes |
| **Attendance / credit** | no | ledger credit via `calendar_entry_id` | roll call |
| **URL** | `/news/<slug>` | `/events/<id>` | `/events/<id>` |

## After: one post, layers turned on as it grows

| Layer | Turned on by | Who | Visible as |
|---|---|---|---|
| **Story** (title, summary, body, hero, byline) | always present | anyone who can post; proposals from families and scouts | the post page; a news card on the home page |
| **Date** (dates, times, location, on-calendar) | "Add a date" | leader | calendar, ICS, sidebar; home page sorts it by event date |
| **Placement** (Home page: Headline / In Other News / neither; Troop calendar ☐ if dated; show from–until) | set by hand; defaults below | leader | the home page, the calendar |
| **Signup** (prices, slots, questions, money, logistics) | the Signup tab → "Enable a signup" (needs a date) | leader | the signup block on the post page |
| **Agenda** (sessions, meeting board, planner) | "Add agenda" (needs a date), or seeded by a meeting category | leader | the agenda block on the post page; /planner |
| **Attendance** (roll call, ledger credit) | after the date passes | leader | ledger, scout records |

**Stage** isn't stored. It's derived from the layers that are on: *News* (no date), *Upcoming* (dated and in
the future), *Signups open*, *Happening* / *Past*, *Recap* (past with an updated story). The admin list
and the post page both show it.

## Home page (decisions 7, 9, 13, 14)

- **What appears is manual.** Only posts marked *Headline* or *In Other News* show. Nothing reaches the home page
  just because it was published.
- **Headline:** behavior unchanged (Patrick: "working perfectly"). The live Headline posts form a queue in Front page
  order. The first one shows, and when it ends the next one takes over.
- **In Other News** (renamed from "More This Week"): the posts marked for it. Default order: pinned order first,
  then upcoming dated posts soonest first, then undated posts newest first. Drag to override.
- **Show from / until** (each post can override every default):
  - a dated post shows until its last day;
  - news shows until 30 days after publishing;
  - a recap shows until 60 days after publishing;
  - a meeting defaults to no placement.
  The defaults live in site settings, not code.
- One sort key: a post's **"when"** is its event date if it has one, otherwise its publish date.
- Storage: `show_on_homepage` + `featured` become one `home_placement` (`none` / `headline` / `other_news`).
  `featured_order` stays as the override order, and `promo_start`/`promo_end` stay as show from/until.

## Recap and Clone (decision 8)

- **"Write the recap"** appears in the editor once a dated post's last day has passed. It opens a dialog:
  - **(a) recommended:** "Archive this promo and start a recap from a copy";
  - **(b)** "Archive only". 
  
  Nothing happens without the click.
- **The archived original keeps** its date, signups, money, attendance and its URL. It is the record of the event,
  and the template for next year. Money and ledger rows never move.
- **The recap is a new post** with its own slug (`hat-2027-recap`). It copies the story, hero and category, gets
  a `recap_of` link back, and starts with no date, signup or agenda. The archived page shows "Read the recap →",
  and the recap shows "Planning page →". Who went (decision 12) is shown on the recap, read from the original's
  attendance.
- **Clone** (More actions…, any post, any stage): copies the story, category, hero, signup setup (prices, slots,
  questions, payment options) and agenda; never people, money, attendance or the date. It opens as a draft with
  the date empty.

## Feature parity inventory (decision 19; swept 2026-12-01)

Three read-only sweeps of the news editor, the calendar workbench and signup, and the meeting agenda and planner.
**Every row must exist in the unified post, unless the "Post" column says otherwise.** Paths are relative to
`next-app/src/`. `A/` = `app/admin/(workspace)/`, `P/` = `app/(public)/`.

### Editor: story and content (news and events already share these components)

| Feature | Today | Post |
|---|---|---|
| Split-pane markdown editor, live preview, always on (stacks below 900 px) | both (`A/_components/markdown-split-pane.tsx`) | keep, the one story editor |
| Preview identical to the public page (`ArticleBody`, `--admin-preview-*`, DB `--article-*` tokens) | both | keep |
| Insert toolbar: Image (caption, link none/full/URL), Gallery, Gallery Link (URL, caption, cover), Video, Table | both (`markdown-block-tools.tsx`) | keep |
| Click a preview block to edit that exact markdown span (stable `onEditBlock`) | both | keep |
| Markdown cheat sheet (collapsible) | both | keep |
| Media picker: newest 60, search, alt text required, drag-drop upload resized in browser, keep-original, Bunny | both (`news/_components/media-picker.tsx`) | keep |
| Hero image + Remove; `show_hero` (hidden hero still feeds card, og:image, JSON-LD) | news; events have a card image used only on the home page | one hero + "Show at the top of the post" |
| Summary: news excerpt (inline markdown, links off in cards, plain text for meta); event description (flattened, 160 characters) | split | one **Summary** (`description`) in inline markdown |
| Web address: follows the title until first publish, then frozen; manual change warns; unique; old path refreshed | news | keep, for every post |
| Published-on date with backdating (publish never overwrites a set date) | news | keep |
| Byline + Leader/Scout, "blank keeps current", session name by default | news (events: author stamped on create) | keep both behaviors |
| Category (news: several; events: one, which drives template, signup defaults, guests, presets, credit, menus, health) | split | one category (decision 3) |
| Draft / Published / Pending; Save draft · Save & Publish · Discard; dirty-gated; leave guard; Saving… → Done | both | keep (EditBar standard) |
| "View public page" / "Preview (unpublished)" link, draft banner + noindex | both | keep |
| Audit row on every action; author stamped on create | both | keep |
| Every save refreshes `/`, `/posts`, the post, `/calendar.ics`, admin lists, and the old path on a slug change | both (paths differ) | keep, with the new paths |

### Placement and visibility

| Feature | Today | Post |
|---|---|---|
| `status` (draft hides from feed, page and signup) | both | keep |
| `on_calendar` (off = page and feed only, never grid or ICS) | events | "Troop calendar" checkbox, dated posts only |
| Auto-archive date (hidden from lists; direct link still works); manual Archive/Unarchive | both / news | keep both |
| Featured checkbox (news row), Promoted checkbox + Hero tag (calendar row) | split | one placement: Headline / In Other News / neither (decision 7) |
| Promo start/end; form save clears promotion when off, list checkbox keeps dates | events | Show from / until; never silently cleared |
| Front page order (drag articles and events together; first = hero) | news list | Front page order on the Posts list |
| "N stories submitted" notice; admin home "News waiting to publish" | news | "N proposed" on the Posts list + the home inbox |

### List screen

| Feature | Today | Post |
|---|---|---|
| Tabs (news: Current/Archived; calendar: Upcoming/Past with Show all) with counts that follow the filter | split | Drafts · Proposed · News · Upcoming · Past · Archived |
| URL-debounced search, status/category filter, sortable columns, 25 per page | both | keep (server-listed pattern) |
| Status pills A/S/R/O (Agenda, Signup, Roll call, On calendar), each linking to its layer | calendar | keep on every row |
| Going column (`calendar_list_counts`) | calendar | keep |
| + Add Event dialog that never sends `details_md` | calendar | "New post" page (title + story first) |
| Clone: copies agenda, signup, prices, jobs, questions, resources; shifts dates by an offset; drops people; signup starts closed, agenda draft; reports failures | calendar (news clone resets curation and dates) | Clone (decision 8); offset when a new date is picked |
| Merge (preview, then confirm; moves attendance, credit, resources, signup, agenda) | calendar | keep |
| Delete: agenda warning, dry run listing attendance and credit, second confirm | calendar (news: browser confirm) | keep the calendar version for every post |
| Admin record search (titles) | both | one search over posts |

### Layers (unchanged, attached to a dated post)

| Layer | What must keep working | Where |
|---|---|---|
| **Signup** | enable/remove (category defaults, deadline −5 days); toggles: attendance (off = job-first), drivers, guests none/count/named, permission slip, AHMR Part C, waitlist; deadline, capacity, audience, open/closed, payment note, household question, **Bugle "Register Now" link**; price tiers per event/day/role + backfill; jobs (shift/task, code, who, needed, attendance-required, duplicate); questions (types, who sees, leader-only, print-allowed); assignment sets; confirmation email (template/custom, recipients, preview) | `A/events/` |
| **Roster** | tiles, job coverage, confirmations + Resend, slip/paid ticks, jobs per person, rides, add a person or guest, cancel/restore/delete, CSV, donors, no-response list, email non-responders; rides/patrol/tent board | `A/rosters/[id]/` |
| **Money** | band, ledger, per-person panel (owed/custom/not paying, payment, refund, credit, void), expenses, deposit milestones, email those behind, bucket control | `A/rosters/[id]/money/`, `A/finance/` |
| **Snapshot / print** | patrol or A–Z, never medical | `A/rosters/[id]/snapshot/` |
| **Agenda** | logistics (time range, uniform, location + address, snack, flag, cleanup, duty roster); sessions in pre-meeting/agenda sections (time, title, description, track, leader, contact + phone, skill, MB, requirements, scouts; reorder); own draft/published status; plan tray → promote | `A/advancement/meetings/` |
| **Roll Call** | one tab per directory group (Scouts · Webelos · Leaders · Adults · Inactive scouts · Guests; empty groups have no tab), each pill = number **present**; credit note ("grants N <unit> in the ledger" + counts / does not count as a troop activity); search across the open tab that names other tabs with a match; alphabetical multi-column list reading down, present rows green; every check saves as you go (optimistic, no Save); quantity beside a present row only when the unit isn't "each"; with a signup: "signed up" badge, **Mark everyone who signed up**, and the mismatch box (signed up but not present / present but never signed up); "historical" badge on imported rows; credit by category `credit_kind`; `MTG:<date>` vs `EVT:<id>` ledger codes | `A/calendar/[id]/roll-call/` |
| **Resources** | event links shown on the page, carried by clone/merge (no editor today) | `event_resources` |

### Public post page and surfaces

| Feature | Today | Post |
|---|---|---|
| Category chip, headline, byline + date, hero, body, category links | news | keep |
| Facts grid When/Where/Signup/Cost, "No signup needed" | events (hidden by meeting template) | shown whenever the post is dated |
| Agenda block (summary card, pre-meeting, timeline, tracks, scouts, requirements, phone stripped, "agenda coming") | meeting template only | shown **whenever the post has an agenda** |
| Prev/next across agendas | all agendas | scoped to the post's category |
| Resources, outing menus, tiers + payment methods + milestones, job coverage bars, AHMR notice | events | keep |
| Signup page: troop password, verified adult, hinted sign-in from Bugle links, household picker, person-first and slot-first forms, guests, rides, Stripe card payment, cancel, analytics events | events | keep at `/posts/<slug>/signup` |
| Back to calendar returns to the exact view | events | keep |
| Calendar list + month grid, category filter, search, subscribe (Google/Apple/Outlook/copy), `calendar.ics` | events | keep; dated posts on the calendar only |
| `/news` index + `?archive=1`, `/category/[slug]` | news / both | `/posts` (+ archive), category page unchanged |
| Home: headline, card grid, Troop Calendar sidebar (next 5), category cloud | both | headline unchanged; "In Other News"; sidebar unchanged |
| `/news/submit` (sign-in, 120/20k limits, pending set in code, byline from session) | news | "Propose a post", same rules |
| SEO: Article and Event JSON-LD, breadcrumbs, og:image, sitemap, signup noindex | both | keep both shapes |
| Emails: signup confirmation (create/update/cancel, Maps link, change summary), reminders | events | keep; links → `/posts/<slug>` |

### Meeting machinery stays meeting-only (by design)

Planner (This week, Emails, Focus sets, Has/Needs, Suggestions, Tonight drawer, Stations, print PDF), the member
meeting page, teacher invites `/i/<token>`, family answers `/i/plan/<token>`, teaching offers and the attendance
prompt are all gated by category behavior `'meeting'` (plus the "No Troop Meeting" title). That gate is in the code
**and in the database** (`meeting_board_mode()` and the guard RPCs). An agenda on a non-meeting post gets the
agenda editor and public block, **not** the planner. Sites that branch today:
- template: `P/events/[id]/page.tsx:173`, `A/calendar/[id]/workbench.tsx:141`, `lib/calendar-categories.ts:103`;
- behavior: `lib/meeting-board-shared.ts:33`, `lib/meeting-board.ts:74`, `lib/meeting-live.ts:70,115`,
  `lib/meeting-invites-db.ts:52`, `lib/people-lists.ts:103`, `P/planner/print/[entryId]/route.ts:38`.

The two template sites flip from "template = meeting" to "has an agenda".

### Gaps found in today's code (fix in the phase that touches them)

- **Bug, live:** cloning an entry with an agenda inserts `meetings.meeting_date`, which migration `20260830220000`
  dropped (`A/calendar/actions.ts:217`). The agenda copy fails and the clone reports "agenda". Fix ahead of Posts,
  test first.
- Media in-use check reads only `articles` (`news/media-manager/actions.ts` `findMediaUsage`). A calendar hero can be
  deleted from under a live event today.
- Byline/role has no edit gate (anyone with `news.write`); the plan's "author_role gate" means building one, not
  keeping one.
- No unpublish action exists anywhere; the Post editor's More actions… adds "Unpublish (back to draft)".
- `importCalendarEntries` server action has no screen (dead code); `event_resources` has no editor.
- ~~Stale: `types.ts` still lists `meeting_date` and `MeetingAttendanceLeader`.~~ Removed in v1.276.2, with the
  clone fix.
- Two meetings on one date collide on the `MTG:<date>` ledger code (pre-existing; out of scope, noted).
- **Signup parity audit (2026-12-01, two independent passes over the prototype vs. source)** confirmed two live bugs,
  both **fixed in v1.276.2**:
  - **A refused job edit or delete shows no message** unless the "Add a job" card happens to be open.
    `slotError` is drawn only inside that form (`events/[id]/builder-panels.tsx:797, 861, 972, 1080`).
  - **The job board's own troop-password panel can't be reached** (`slot-first-form.tsx:155-193`): the page-level
    gate always comes first (`signup/page.tsx:284-327, 440`). It's dead UI. Removed; `GateState` has no `'anon'`.
- **Live screens that break today's standards** (copied as-is into the prototype; fix in Phase 4, decision 20):
  - the Jobs "When" column prints raw ISO dates (`2027-07-17 05:00–21:00`), against the date standard;
  - the price and job edit Saves use the old `blocked` + tooltip shape, not "Can't save yet: …";
  - questions and assignment sets can only be removed, never edited.

## Acceptance Criteria

- A leader can create a post from title + story only, publish it, and see it on the home page as news.
- Adding a date to that post puts it on the calendar, ICS and sidebar with no new record and no URL change.
- Signup and agenda can be added to any dated post and behave exactly as they do on events and meetings today.
- Every existing article and event is reachable at its old URL (301 to `/posts/<slug>`) and renders the same content.
- Families and scouts can still propose a post. It stays story-only until a leader approves it.
- Calendar, ICS, sidebar, planner and roll call never show a dateless post.
- The home-page headline queue picks exactly what it picks today (same posts, same handoff); only posts marked
  *In Other News* appear below it, under that heading.
- "Write the recap" never changes anything without the dialog. The archived promo keeps its signups, money,
  attendance and URL, and Clone never copies people, money or attendance.
- `article_categories` and the `articles` table are gone after the soak; no code reads them.
- Edit and delete are designed:
  - A post is edited from the Posts list (selected row marked; "Editing <title>").
  - Delete is leader-only, enforced on the server.
  - A post with signups, money or attendance can't be deleted, only retired (archived), so ledger and payment
    history still read. The confirm names the consequence.

## Test Plan

Written before the implementation steps by design. Test names follow `{Persona}_{CanAction}_{WhenCondition}`.

- **feed-logic (unit):**
  - the "when" key: dated → event date, dateless → publish date;
  - pinned → upcoming soonest → news newest;
  - age-off for news at N days, dated posts after their last day, and the look-ahead window;
  - `Homepage_HeadlineUnchanged_ForTodaysFixture` (regression, built from a real sanitized feed snapshot).
- **db:**
  - nullable `entry_date`: every calendar surface (month grid, ICS, sidebar, `/planner`, roll call) excludes
    dateless posts;
  - signup and agenda refuse a dateless post (DB check + server action);
  - a proposal can't carry a date, signup or agenda.
- **migration:**
  - every article has exactly one post with an identical body, summary, hero, byline, status and published date;
  - every old article slug and event id resolves to a post slug;
  - slugs are unique;
  - no article category is lost when the first one becomes the post's category (report any article with more
    than one before migrating).
- **routes:** `/news/<slug>` and `/events/<id>` 301 to `/posts/<slug>`; `/posts/<slug>` renders each template.
- **delete:** `Leader_CannotDeletePost_WhenItHasSignupsOrLedgerRows`, and retire keeps history readable.
- **tech-lead additions (2026-12-01):**
  - an undated entry cannot own a dependent row (signup, agenda, attendance, ledger, card payment, money,
    reimbursement, menu, health reminder) and can't use the meeting category. That is how every RPC and trigger that
    reads `entry_date` fails closed: `entry_date` is never NULL, so per-RPC guards would be dead code (tech-lead,
    2026-12-01). No SQL function scans `calendar_entries` by date range (checked 2026-12-01);
  - the census test passes: no raw calendar read outside the dated filter;
  - redirects keep the query string and the `/signup` path;
  - signup-confirmation email, preview and Stripe return URLs point at `/posts/<slug>`;
  - sitemap and JSON-LD cover dated and undated posts;
  - a pending submission works end to end, and an anonymous visitor can't read a pending post;
  - the migration is idempotent, and it's rehearsed on the prod-mirror DB;
  - slug collisions get suffixes;
  - update `news-submission.test.ts`, `article-show-hero.test.ts` and `taxonomy.test.ts`;
  - the feature-registry test passes with the Posts page.

## Technical Approach

- **Keep the table, rename the concept.** `calendar_entries` stays the storage name. Renaming it is churn across
  25 migrations and 56 files for no change in behavior. Code-facing types get a `Post` alias; every human-facing
  label says Post.
- **`entry_date` stays NOT NULL; add `is_dated boolean not null default true`.** This is tech-lead's change
  (2026-12-01), replacing the nullable-date idea. A dateless post keeps its publish date (its creation date while it's
  a draft) in `entry_date`, which is already the plan's "when" sort key. So the feed sort needs no special case,
  and no existing RPC, index or type changes.
  - **Why not nullable:** about 200 `entry_date` reads in 52 files, plus 62 in 24 migrations. Plpgsql guards like
    `if (select entry_date …) < today` (e.g. `20261229100000_planner_iii_retire_rotations.sql`) would see NULL and
    fail OPEN silently.
  - **Adding a date** sets `is_dated = true` and replaces `entry_date` with the event date. Removing it (allowed only
    while no signup, agenda or attendance exists) goes back to the publish date.
  - **CHECK:** when `is_dated = false`, then `end_date`, `start_time`, `end_time` and `bucket_id` are null and
    `on_calendar` is false. Triggers refuse, for an undated post: the meeting category; a signup, agenda,
    attendance, ledger, card payment, money, reimbursement, menu or health-reminder row; and un-dating while any of
    those exist. **Money needs a dated post** (troop79-specialist): a fundraiser that takes money gets a date. A
    category can't become the meeting category while undated posts use it.
  - **One shared dated filter:** every calendar surface (month grid, ICS, sidebar, planner, roll call, meeting board,
    invites, admin Upcoming/Past) reads through `datedEntries()` (`lib/dated-entries.ts`), so a missed call site
    can't leak a dateless post. No view: a `select *` view freezes its column list (tech-lead). The census test
    (`tests/dated-entries-census.test.ts`) fails on a raw `from('calendar_entries')` outside a per-file allowlist
    that gives each file's reason. Deliberately unfiltered: sitemap, admin search, home feed, the attendance audit and
    the bucket-delete count.
- **Story fields converge on the entry's names.** `details_md` (body), `description` (summary), `hero_media_id`.
  Add the article-only fields entries lack: `slug` (unique), `show_hero`, `author_role`, `published_at`, `pending`
  status, `archived_at`/`archived_by`. `type = recognition` becomes a category ("Recognition").
- **Migrate articles into entries** in one guarded, idempotent migration. It records the old article id/slug →
  entry id map in `post_redirects`, which is **permanent and never dropped** (old emails live in inboxes forever).
  Rehearse it on the prod-mirror local DB, and pause the nightly sync while the schema change is in flight.
- **Article carry-over checklist (tech-lead):**
  - the status CHECK from `20260816170000_publish_status.sql` must allow `pending` on entries;
  - recreate `articles_public` / `articles_archived` as views over `calendar_entries`, with the same grants
    (service-role only);
  - the post page uses the article body renderer, so `{{gallery}}`, `{{gallerylink}}` and `{{video}}` tokens and
    `show_hero` render;
  - the `author_role` edit gate (scouts edit their own proposals);
  - og tags and JSON-LD for both shapes (`lib/seo.ts`);
  - media-in-use checks cover `hero_media_id`;
  - the `/category/[slug]` route and the Bugle link field.
- **Slugs** (built in Phase 1): filled by a database trigger on every insert path, the first free candidate of:
  meeting category → `title-YYYY-MM-DD` (`troop-meeting-2026-12-06`); a title already ending in a year → the title;
  otherwise title, title-year, title-date (`winter-camp`, `winter-camp-2027`, a monthly
  `troop-committee-meeting-2027-03-11`); then `-2`, `-3`. Taken = another entry, an article slug, or a reserved
  `/posts/` word (`submit`, `new`, `edit`…). Accents folded, apostrophes dropped, cut at 50 characters on a word.
  The backfill runs in (entry_date, id) order and gives every instance of a recurring title its year (or its date,
  when it recurs within a year). A slug is fixed once `published_at` is set (DB trigger); a deliberate rename is a
  later RPC with a redirect.
- **published_at** (Phase 1): stamped by the database on first publish. Backfill for existing published entries:
  `least(created_at, entry_date noon Central)`, since the historical rows were imported after the fact.
- **Routes:** `/posts/[slug]` replaces `/events/[id]` and `/news/[slug]`, and both old routes become permanent
  redirects through the map. `/events/<id>/signup` → `/posts/<slug>/signup` too, **keeping the query string**
  (`?household=`, `?saved=1`, `?welcome=1`). Drafts 404 on the post page, as at `lib/event-signup.ts:428`.
- **Links that embed `/events/<id>`** move to the post URL in the same ship:
  - `lib/signup-confirmation-send.ts:311`
  - `lib/signup-confirmation-preview.ts:40`
  - `lib/event-pay/card.ts:125` (the Stripe return URL; sessions in flight during cutover land on the redirect)
  - `lib/event-signup-shared.ts:34-36` (revalidate paths)
  - `lib/seo.ts:279/318/431/434` `/news` (the index) becomes `/posts`, and the public nav's News & Events link points
  there. Calendar stays Calendar (it's a view of dated posts).
- **Admin:** a single Posts list replaces Admin › News and the Calendar entry list. Tabs: Drafts · Proposed · News
  · Upcoming · Past. The workbench (`/admin/calendar/[id]` → `/admin/posts/[id]`) handles a dateless post, with
  the layer panels shown as "Add …" rows once a date exists. Register it in `feature-registry.ts` and add the
  reserved slug `posts` in `site-pages-tree.ts`.
- **Drop** `article_categories` and, after a soak, `articles` (guarded drop: refuse if any row lacks a mapped post).

## Implementation Steps (phased; each phase ships on its own)

1. **Prototypes** (`prototypes/posts/`): New post, Posts list, post page through each stage, home page.
   Patrick reviews them before any code.
2. **Phase 1, schema + dated filter:** add `is_dated` (default true, so every existing row is unchanged), the
   CHECK and trigger, the article fields and the slug backfill. Route every calendar read through the shared dated
   filter, with the census test. Nothing visible changes.
3. **Phase 2, post URL:** the `/posts/[slug]` route for existing entries; 301s from `/events/<id>` and
   `/events/<id>/signup`; email, Stripe, SEO and revalidate links move. Shippable alone: news is still articles.
   Built: `lib/post-paths` builds every link (`tests/post-links-census` fails on a hand-built `/events/<id>`);
   actions flush the `/posts/[slug]` route pattern; the redirect stubs live at `app/(public)/events/[id]`, never
   removed. **Moved to Phase 3:** the `/posts` index and the nav link (`/news` → `/posts`), since news is still
   articles until then.
4. **Phase 3, migrate articles:** the guarded migration and id map, **plus every reader and writer retargeted in
   the same ship**: `lib/news-feed.ts`, `/news/submit`, `admin/news/articles/actions.ts`,
   `admin-record-search.ts:79`, `sitemap.ts`, `news/media-manager/actions.ts`. `/news/<slug>` 301s. The home page
   keeps today's ordering until Phase 5. `articles` stays read-only through the soak.
   Built: `lib/news-posts` maps an undated post to the old Article view model (the news editor, feed and /posts
   keep their screens until Phase 4); `articles`/`article_categories` are read-only by trigger (only the two
   FK-cascade changes pass); a census fails on any source read of them. The one multi-category story
   (rummage-sale) kept Fundraiser. `/news` → `/posts` (the index moved), `/news/<slug>` → its post via
   `post_redirects`, old admin article ids → their post. The editor's category is a single choice.
5. **Phase 4, admin:** the Posts list and the dateless workbench with "Add a date / signup / agenda"; the proposal
   flow writes posts. Retire Admin › News.
   Split to ship in pieces (2026-12-01):
   - **4a, Posts list:** one list replaces Admin › News and the Calendar list (Drafts · Proposed · News · Upcoming ·
     Past; Upcoming hides meetings unless "Include meetings", decision 13); one New post button; the old lists
     forward to it.
   **4a spec (2026-12-01, from the code):**
   - Route `/admin/posts` (guard `requireAnyOf(['calendar.write','news.write'])`). `/admin/calendar` and
     `/admin/news/articles` list pages become redirects through pure `lib/posts-list-url.ts` (`?tab=past`→past,
     `status=pending`→proposed, `status=draft`→drafts, `archived=1`→archived, else news; q/category kept, `new=1` kept).
     Registry keys unchanged: `content.calendar` → label Posts, href /admin/posts; `content.news` → /admin/posts?tab=news;
     UNLISTED gains the two redirect routes. Guards: tests/admin-feature-registry.test.ts.
   - Tabs (25 per page, URL-driven, today = centralToday()): Drafts (status draft, both kinds) · Proposed (pending,
     undated) · News (undated published) · Upcoming (dated published, last day ≥ today; meetings hidden unless
     `?meetings=1`, "N meetings hidden") · Past · Archived (archived_at set, both kinds). Counts follow q/category;
     the proposed notice count does not. Search title/description/location/slug, escaping `,()`. Sort when/title/
     category/author. `?past=all` retired. Raw two-kind reads live in `lib/posts-list.ts` (census allowlist).
   - Columns: When · Title (+ /posts/<slug>) · Category · Stage (`lib/post-stage.ts`) · Status pills A/S/R/O
     (reuse StatusPills/statusPills) · Going · Author · Home page (story: featured; dated: show_on_homepage + Hero) ·
     ⋯ menu. Title links by kind and capability: dated → /admin/calendar/[id], story → /admin/news/articles/[id].
     Back nav on both editors (and rosters, meeting editor, help, admin home, attention items → ?tab=proposed) →
     "Posts". Revalidate /admin/posts from calendar, news and signup actions.
   - New post → /admin/news/articles/new; quiet "New event with a date" keeps the CalendarEntryForm until 4b.
     FrontPageOrder moves onto the list unchanged. Behaviour change: dated drafts move to Drafts.
   - Row actions kept: Publish/Archive/Unarchive (stories), Clone (both), Merge (dated, light target query),
     Delete (calendar dry-run + confirm; news confirm), inline row errors, empty states (no match vs empty).
   - **4b, the editor takes a dateless post:** story fields, "Add a date" / "Remove date" (only while nothing hangs
     off the date); Approve publishes a proposal as News (decision 11); signup and agenda once dated.
   **4b as built (2026-12-02):** the two editors stay, joined by Add a date (story editor → the workbench) and Remove
   the date (workbench → the story editor; refused with the reason while anything hangs off the date, or while the
   category is the meeting one). Proposals: "Approve & publish", and no date until approved. **One editor screen**
   (the workbench taking story fields) is deferred to **4e**, after 4c/4d, so the layer rules settle first; the Posts
   list keeps "New event with a date" until then.
   - **4c, Recap fork, Clone on any post, designed delete** (leader-only; a post with signups or money retires).
   - **4d, the three standards fixes** (decision 20).
   - **4e, one editor:** the workbench takes the story fields (markdown + preview, hero, byline, slug, published on,
     auto-archive, category) so /admin/news/articles retires; "New event with a date" goes.
6. **Phase 5, home page:** the unified order and age-off rules.
7. **Phase 6, cleanup:** drop `article_categories`; after a soak, the guarded drop of `articles`.
   `article_categories` and the retired `calendar.write` / `news.write` rights were dropped 2026-12-02
   (migration 20270116100000, Posts-Admin-UX B33); the `articles` drop and the legacy home columns wait for the soak.

Migrations wait on a branch until Patrick says ship (D-404).

## Open Questions

- ~~Slug vs id in the URL~~: answered, slug (decision 1).
- ~~Signup tab label, Bugle link target~~: answered (decision 20).
- ~~Age-off defaults~~: answered, site settings with per-post override (decisions 7, 9).
- ~~Dated post home-page default~~: answered, all placement is manual (decision 7).
- The ledger `events` lookup (Fast Entry's event names) is a fourth, older list of things that happened. Out of
  scope; ledger rows already link to posts through `calendar_entry_id`.

## Notes

- Related: Plans/Calendar-Unification.md (built; meetings joined the spine), Plans/Event-News-Promotion.md (the rule
  this reverses), memory event-news-taxonomy, feedback-simplify-dont-layer.
