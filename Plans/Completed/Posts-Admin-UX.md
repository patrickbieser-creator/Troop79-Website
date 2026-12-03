# Posts Admin UX: One Editor That Grows, Feature Pills, Two-List Front Page Order

**Status:** SHIPPED v1.277.0–v1.277.1 (2026-12-02 order of work steps 1–8, decisions B1–B33; 2026-12-03 the
contract step, B34, after Patrick called the posts adequately tested).
**Started:** 2026-12-02
**Priority:** High (it shapes Posts Phase 4e and Phase 5)
**Builds on:** Plans/Posts.md (decisions 1–20). This plan changes no decision there. It settles how the admin
screens present them.
**Prototypes:** `Plans/Completed/Posts-Admin-UX/` (sources) and the live design canvas
https://claude.ai/artifact/JJPMrVtN6Bjb2HDbBgdDA1 (click through both artboards there).

## Overview

Posts merged news, events and meetings into one thing that grows. The admin screens still make that growth hard
to see and hard to reach. This plan covers three things:

1. **The post editor (Phase 4e).** One editor for every stage, as already prototyped in
   `prototypes/posts/admin-new-post.html`: the workbench tab bar, a Post tab with numbered sections and the live
   preview, and the sticky save bar. It adds a **growth strip** under the title: where the post is
   (Story → Dated → Signups open → Happened → Recap) and one button for the next step.
2. **The Posts list.** The A/S/R/O letters become **seven feature pills** in fixed slots: Home (with its
   position), Calendar, Signup, Agenda, Money, Roll call and Recap. There's also a new **All** tab.
3. **Front page order.** The built drag-to-arrange panel (v1.73.0, `front-page-order.tsx`) splits into the two
   lists that Posts decision 7 implies: a **Headline queue** and **In Other News**. Each can be dragged or moved
   with arrows, and both save with one Save order. The editor shows the post's place in its list. **There is no
   pin**: moving a post by hand replaces it (decision 10's "pinning only orders" becomes "arranging only orders").

## Problem / Opportunity

Patrick, 2026-12-02: the promotion steps aren't obvious or reachable, and some links are buried in odd places.
From the code at `61a69e88` (Phase 4b):

- **A post changes screens when it changes type.** "Add a date…" sits in the story editor's title area. It
  makes you save first, then sends you to the workbench (`post-date-controls.tsx`). "Remove the date…" sends you
  back to the story editor. The list's title link also goes to whichever editor fits the post.
- **The next layer is inside a tab.** "Enable a signup" only appears after you open the Signup tab. Agenda is
  greyed out unless the category is a meeting one (`workbench.tsx` `hasAgendaTab`), although decision 5 lets
  any dated post have an agenda.
- **No editor shows the stage.** The workbench header shows Promoted / Off calendar flags and a line naming the
  category's template. Neither editor says what stage the post has reached or what comes next.
- **Home-page settings are split.** The story editor has a Featured checkbox under "Article". The workbench has a
  separate "Homepage feed" section with promote from/until and a second card image.
- **The list hides most features.** A/S/R/O covers agenda, signup, roll call and off-calendar only. Home-page
  placement and money are invisible, and a post on the calendar shows nothing.
- **The design regressed front page order into a pin.** The built panel is one dragged list (first = hero, then
  date order). The first Posts prototype replaced the In Other News part with a "Pin to the top" checkbox. This
  plan restores dragging and splits it into the two lists the home page actually has.

## Decisions (2026-12-02, Patrick)

1. **Concept A: one editor, and the growth strip is the only new element.** Everything else matches what's built
   and prototyped: the tab bar (Post · Agenda · Signup · Roster · sets · Money · Snapshot · Roll Call, greyed
   with a reason, never hidden), the Post tab's three numbered sections with live preview, and the sticky save
   bar. A side panel listing the layers was tried and dropped: it hid the tab bar and lost editor features.
2. **No stage board.** The Posts list stays a table. It gets an **All** tab and feature pills.
3. **Front page order is two lists that you drag.** No pin anywhere.

### Review answers (2026-12-02, Patrick, after the plan review)

4. **`featured_order` is the Headline queue order**, as in the Technical Approach. "Arranging" (not "pinning") is
   the model: a hand-placed post keeps its place, nothing else.
5. **Headline end dates are optional.** A headline with no Show until stays until a leader takes it off. When every
   headline has ended, the **succession** fills the spot: the next headline in the queue, else the first item of
   the home feed (the order in 6). The spot is never empty while anything is published.
6. **Every published story stays in the home feed automatically** (supersedes the "manual only" part of Posts.md
   decision 7 for stories; Headline and In Other News still place posts by hand). Priority: headline → featured, in
   the assigned order → upcoming posts soonest first → news newest first. **The headline plus up to 9 more.**
7. **In Other News default is upcoming soonest.** Queued headlines stay where they are built today (at the top of
   the list, in featured order, until their turn).
8. **Grey for Calendar and Off cal.**, not red.
9. **The quick home-page switch on the Posts list stays** as designed and built in Phase 4a.
10. **Agendas only on troop meetings and committee meetings.** Every other post keeps "agenda" in its copy. This
    narrows Posts.md decisions 5 and 17. **Committee meetings get theirs by turning the agenda on for the whole
    Leadership / Planning category** (so PLC and planning sessions can have one too). Build note: today the agenda
    template also switches the public page to the meeting layout, with previous/next links across every published
    meeting. Leadership / Planning posts need the agenda block without joining the troop-meeting sequence, and the
    planner, board, invites and attendance prompt stay troop-meeting only.
11. **Remove date's reason comes from what actually depends on the date** (`posts_dependents()`), not a fixed list.
12. **One editing right.** `news.write` and `calendar.write` merge into one; nobody needs only one of them.
13. **Undated posts stay off the troop calendar** (as built). **The growth strip shows on a proposal too**: its next
    step is Approve & publish.
14. **The growth strip adapts to each kind of post**: a trip leads to signup → roster → roll call → recap; a troop
    or committee meeting leads to its agenda → roll call; a dated post that will never take a signup doesn't nag
    for one; Happening now and a closed or draft signup each get their own sentence.
15. **One image.** The workbench's "Card image" is the same hero; the editor keeps a single picker.
16. **The editor has no front-page reordering.** The Placement section shows the post's list and its place,
    read-only, with "Arrange the whole front page ›". Only the Posts list's panel writes the order.
17. **Calendar pill** shows when on (grey) and "Off cal." when off (grey). **All tab** leaves out archived posts.
    **Home pill** reads "Ended" when the post's Show until has passed.
18. **The order of work is Claude's call**, done in a logical order (see Implementation Steps).
19. **Age-off:** a dated post leaves the home page after its last day. **No 30- or 60-day timers** for stories or
    recaps (supersedes Posts.md decision 9): they stay until 9 newer posts push them off, or until a Show until
    date set on that post.

## Design

### 1. Post editor (`Plans/Completed/Posts-Admin-UX/Main.dc.html`)

Top to bottom:

- **Back nav and title.** "← Posts", EDITING, the title, then the stage chip, category dot, dates, a placement
  flag (HEADLINE / IN OTHER NEWS / NOT ON HOME PAGE) and "Read the recap →" once archived. "View public page" is
  on the right.
- **Growth strip (new).** Five steps: Story · Dated · Signups open · Happened · Recap. Done steps are green with
  a ✓, the current one is navy, the rest are outlined. On the right are one sentence and one forest button for
  the next step:

  | Stage | Sentence | Button → does |
  |---|---|---|
  | News (no date) | News until it has a date. A date puts it on the calendar and opens Signup, Agenda and Roll Call. | **+ Add a date** → opens the Date & place fields in the form (saved with Save) |
  | Dated, no signup | Dated. Open a signup when families can start committing. | **Enable a signup** → Signup tab |
  | Signups open | N families signed up. Roll Call opens <first day>; the recap after <last day>. | **Open the roster** → Roster tab |
  | Past | The trip is over. Take roll call, then write the recap. | **Write the recap…** → the recap dialog (decision 8) |
  | Archived | Archived as the record and next year's template. The recap is a new draft. | **Open the recap** |

  A proposal shows no strip until it's approved (decision 4).
- **Save bar** (sticky, unchanged from the prototype). Save changes / Saved, Discard changes, and the status
  ("N unsaved changes — Save to keep them", "Done"). On the right: Write the recap… (past only) and More
  actions… (Clone, Unpublish, Merge, Archive/Unarchive, Delete). Delete is disabled with "Has sign-ups, money or
  attendance: archive it instead".
- **Tab bar** (unchanged). Agenda reads "+ Add agenda" on a dated post that hasn't happened; it takes effect at
  once (decision 18). Signup is always "Signup" (decision 20). Roster and Roll Call show counts.
- **Post tab** (unchanged from `admin-new-post.html`), with the form on the left and the live preview on the
  right:
  1. **Story**: title, insert toolbar with its inline prompts, markdown, cheat sheet, summary, hero with "Show
     at the top of the post", category, "Written by a", byline, published on, web address.
  2. **Date & place**: "+ Add a date" (with a hint saying what a date unlocks), or the date fields plus "Remove
     date". Remove date is disabled with "Remove signup, agenda and attendance first".
  3. **Placement**: the three home-page radio cards, then **Front page order** (below), show from/until, troop
     calendar and archive on.
- **Front page order box (new, inside Placement).** Shown when the post is on the home page:
  - **The list it's in:** the Headline queue or In Other News, with this post highlighted.
  - **Moves:** ↑ Move up / ↓ Move down.
  - **Where it stands:** "4th of 6 in In Other News · date order" (or "· arranged by hand", or for a headline
    "3rd of 3 in the headline queue · takes over when Winter Camp '27 ends").
  - **Back to date order** appears once it has been moved.
  - **Arrange the whole front page ›** opens the Posts list's panel.
  - Switching between Headline and In Other News puts the post at its date position in the new list.

### 2. Posts list (`Plans/Completed/Posts-Admin-UX/Posts.dc.html`)

- Tabs: **All** (new: every post except archived, grouped proposed → drafts → upcoming → news → past) ·
  Drafts · Proposed · News · Upcoming · Past · Archived, with counts. "Include meetings" and the "N proposed"
  notice stay as built.
- Columns: When · Title (+ /posts/slug) · Category · Stage · **Features** · Going · Author · ⋯.
- **Feature pills.** Seven fixed slots, so pills line up down the list. An empty slot means that feature is off.
  Each pill opens its tab in the editor; the full wording is on hover.

  | Slot | Shows | Tone |
  |---|---|---|
  | Home | "Headline 1", "Other news 4"; plain "Headline" / "Other news" when it's not showing now | info (navy); grey when not showing |
  | Calendar | "Calendar" when dated and on the calendar; "Off cal." when dated and off | green / red |
  | Signup | "Signup" | green open, yellow draft, grey closed |
  | Agenda | "Agenda" | green published, yellow draft |
  | Money | "Money" (hover: amount paid) | green |
  | Roll call | "Roll call 24" | green |
  | Recap | "Recap" on a promo that has a recap | green |

  A key above the table explains the four tones. **Change from built:** Calendar now shows when it's on; today
  the O pill appears only for off-calendar posts.

### 3. Front page order (Posts list, below the table; the toolbar's "Front page order ↓" jumps to it)

- **One sticky save bar for both lists:** Save order / Saved, Discard changes, and the status ("Order changed —
  Save order to put it on the home page", "Done", "The home page matches this order").
- **Headline queue.** Posts placed as Headline, in your order. Row 1 is "Showing now · until Dec 20". The rest
  say "Next · takes over after Dec 20 · until Feb 21". If a queued post would end before its turn, its row turns
  red: "Ends Dec 20, before its turn: it would never show".
- **In Other News.** By default, upcoming posts soonest first, then news newest first. Each row says why it's
  there ("Upcoming · Jan 23 · until Jan 23", "News · Nov 24 · until Dec 24"). Queued headlines also appear here
  ("Headline queue · here until its turn", decision 18). Dragging switches the header from "Date order" to
  "Arranged by hand" and shows "Back to date order". A post added later slots in by date after the arranged
  ones.
- **Every row has** a drag handle, ↑ ↓ (keyboard path), × "Take off the home page", and its title linking to the
  editor.
- **Not showing now.** Each list ends with the posts placed there whose Show until date has passed, dimmed with
  the reason ("Ended Nov 24 (30 days after publishing)") and "Change Show until ›". They keep their place.
- **+ Add** under each list picks from published posts not on the home page.

## Acceptance Criteria

- [x] One editor serves every stage; nothing routes between `/admin/news/articles/[id]` and
      `/admin/calendar/[id]` any more (Posts Phase 4e).
- [x] The growth strip shows the right step and next-step button at every stage, and every button does what its
      label says without leaving the post.
- [x] "+ Add a date" works inside the form with no save-first warning and no page change.
- [x] The editor keeps every feature in Posts.md's parity inventory; nothing on the Post tab is lost compared
      with `prototypes/posts/admin-new-post.html`.
- [x] Every row in the Posts list shows its features in seven aligned slots, each opening its tab.
- [x] The All tab lists every post that isn't archived.
- [x] The Headline queue reproduces today's headline handoff exactly (Posts.md acceptance: same posts, same
      handoff).
- [x] In Other News runs in date order until a leader drags it, and "Back to date order" restores the default.
- [x] A post moved by hand still leaves the home page on its Show until date.
- [x] A queued headline that can never show is flagged before saving.
- [x] Moving a post in the editor and in the list changes the same stored order.
- [x] No pin control exists anywhere.

## Test Plan

Written before the implementation steps, as Posts.md does.

- **feed-logic (unit):**
  - `Visitor_SeesFirstLiveHeadline_WhenQueueHasSeveral`
  - `Visitor_SeesNextHeadline_WhenFirstEnds`
  - `Visitor_SeesQueuedHeadlineInOtherNews_UntilItsTurn`
  - `Visitor_SeesOtherNewsInDateOrder_WhenNothingArranged` (upcoming soonest, then news newest)
  - `Visitor_SeesArrangedOrder_WhenLeaderDragged`
  - `Visitor_DoesNotSeeArrangedPost_AfterShowUntil`
  - `Homepage_HeadlineUnchanged_ForTodaysFixture` (shared with Posts.md)
- **front page order (dom):**
  - `Leader_CanReorderHeadlineQueue_ByDragAndByArrows`
  - `Leader_SeesNeverShowsWarning_WhenQueuedHeadlineEndsFirst`
  - `Leader_CanResetOtherNews_ToDateOrder`
  - `Leader_CannotSaveOrder_WhenNothingChanged` (Saved, disabled)
  - `Leader_SeesNotShowingNow_ForPostsPastShowUntil`
- **editor (dom):**
  - `Leader_SeesNextStep_ForEachStage`
  - `Leader_CanAddDate_WithoutLeavingTheEditor`
  - `Leader_CanMovePostInItsList_FromPlacement`
  - `Leader_PostResetsToDatePosition_WhenPlacementChanges`
  - `Leader_SeesNoGrowthStrip_OnAProposal`
- **list (dom):**
  - `Leader_SeesSevenAlignedFeatureSlots_OnEveryRow`
  - `Leader_SeesHomePosition_InHomePill`
  - `Leader_SeesAllTab_WithoutArchived`
  - extend `statusPills` tests for Calendar on, Home, Money and Recap.
- **db:** `OtherNewsOrder_IsNull_ForDateOrder`, and the two orders survive a placement change only in the new
  list (the old list's order clears).

## Technical Approach

- **Storage.** Phase 5's `home_placement` (`none` / `headline` / `other_news`) plus two orders:
  - `featured_order` stays as the **Headline queue** order (today's meaning: the curated front of the page).
  - Add `other_news_order int null`. **Null means date order.** "Back to date order" nulls it for every row in
    the list.
  - Changing placement clears the order for the list being left.

  No pinned column, now or later.
- **Feed logic.** `orderFrontPage` in `lib/feed-logic.ts` splits into `headlineQueue()` (placement `headline`,
  inside its show window, by `featured_order`; the first is the headline) and `otherNews()` (placement
  `other_news` plus the queued headlines, inside the window; arranged rows by `other_news_order` first, then the
  rest by date). Both stay pure and unit-tested.
- **Panel.** `FrontPageOrder` grows from one `SortableList` to two, with one dirty-gated Save order (the save
  standard: `useDraftSnapshot`, `SaveButton`, `DiscardButton`). `loadFrontPage` returns both lists plus the
  not-showing rows. `saveFrontPageOrder` takes `{ headline: id[], otherNews: id[] | null }`. It moves from
  `news/articles/` to `posts/` with the news editor's retirement.
- **Editor box.** It reads the same two lists and writes the same order through the post's Save (see Open
  Questions).
- **Pills.** `statusPills` / `PILL_COLUMNS` in `lib/calendar-list.ts` go from four to seven slots. `StatusPills`
  keeps the slot-per-column layout (`empty` still renders empty slots). Titles carry the full wording, and every
  pill except Calendar links to its tab.
- **Growth strip.** A small client component fed by `lib/post-stage.ts` (already the list's stage source) plus
  the layer flags the workbench page already loads. No new queries.
- **Editor.** This plan is the visual spec for Posts Phase 4e. The workbench takes the story fields, and
  `/admin/news/articles/[id]` retires, as Posts.md already says.

## Implementation Steps

Each step ships on its own.

1. **Feature pills and All tab (list only).** Seven slots, Calendar shown when on, Home without a position
   until step 3. Full quality gate (logic change).
2. **Growth strip and in-form "+ Add a date"**, on the workbench as it stands. This works before 4e and removes
   the save-first page jump at once.
3. **Two-list front page order** (with Posts Phase 5's `home_placement`): migration for `other_news_order`, the
   feed-logic split, the two-list panel, Home pills with positions. Rehearse on the prod-mirror DB; the headline
   regression fixture must pass unchanged.
4. **Posts Phase 4e: one editor**, built to `Main.dc.html`, including the Placement front page order box. Retire
   `/admin/news/articles/[id]` and "New event with a date".

### Order of work (2026-12-02, after the review; decision 18)

Each ships on its own, and each one puts in place what the next one needs:

1. **One editing right.** Merge `news.write` and `calendar.write` (capability, grants, registry, guards). Small, and the
   one editor depends on it.
2. **Posts 4d, the three standards fixes.** Small, independent.
3. **Posts 4c: Recap fork, Clone on any post, designed delete, archive for dated posts.** The growth strip's Past
   step and the Recap pill need it.
4. **Feature pills + All tab** (step 1 above): seven slots, grey Calendar, Home without a position yet, Money
   from a new per-page query, Recap from 4c. The quick home-page switch stays.
5. **Posts 4e, one editor, with the growth strip and the in-form date** (steps 2 and 4 above, together: the strip's
   "+ Add a date" only avoids the page jump once stories open in the same editor). Read-only front-page place.
6. **Agendas on Leadership / Planning**, without the troop-meeting sequence or planner machinery.
7. **Posts Phase 5, the home page** (step 3 above): automatic feed, headline plus up to 9, succession,
   `home_placement` + `other_news_order` with a backfill that keeps today's page, the two-list panel, Home pill
   positions and "Ended". Regression fixture first.
8. **Posts Phase 6, cleanup** (drop `article_categories`, then `articles` after the soak).

## Open Questions

- [x] **Saving a move made in the editor:** answered, the editor box is read-only (decision 16). The Design
      section's "Moves" and "Back to date order" in the editor box are superseded; only the list panel writes.
- [x] **Calendar pill:** answered, shown when on, grey either way (decisions 8, 17).
- [x] **All tab:** answered, archived posts left out (decision 17).
- [x] **Home pill when not showing:** answered, "Ended" once Show until has passed (decision 17).

## Build decisions (made by Claude during the build, 2026-12-02; Patrick may overturn any)

- **B1. Ship authority.** "Complete the plan" is read as the ship word for steps 1–7 (D-404), under the session-65
  gate: lint, typecheck, full suite, build, tech-lead review, qa-lead PASS, then `db push` before the code push.
  Step 8 drops `article_categories` only; the guarded drop of `articles` waits for the soak.
- **B2. The merged right is `posts.write`** ("Publish posts and pages"): a new id, because it also gates site pages,
  media and photo albums, which neither old name describes. Its migration only expands: it grants `posts.write`
  to every holder of either old right and keeps the old rows, so the code that's live during the deploy keeps
  working. Step 8 re-runs that grant, deletes the old rows, then narrows the CHECK (QA: in that order).
- **B3. Steps 1 and 2 ship together**: both are small, and step 2 has no migration.
- **B4. One recap per post.** `recap_of` is a unique (partial) index, `ON DELETE SET NULL`.
- **B5. "Part of the record" is one SQL function, `posts_history()`**: sign-ups, attendance, live ledger credit,
  card payments, money and reimbursements. Delete refuses while it's non-null and offers Archive instead. An empty
  signup, an agenda or a menu still deletes, and the confirm names them. It's enforced in the server action, not by a
  DB delete trigger: Merge and test fixtures delete entries legitimately.
- **B6. A troop meeting has no recap** (its strip leads to roll call; decision 14). Recap is offered from the Past
  stage only.
- **B7. Recap title** is "<title> Recap". The recap is an undated draft that copies the story, hero and category, and
  the promo is archived in the same action.
- **B8. Clone's title suggestion only bumps a year** ("HAT 2027" → "HAT 2028"). With no year, a dated post keeps
  its title (its date tells the copies apart, and weekly meetings keep their name), and a story gets "(copy)". The
  dated Clone dialog gains an editable Title field.
- **B9. Who went on a recap**: anyone on the scout roster, and any guest (a guest may be a child), is named the
  scout way (`troopScoutName`); everyone else by full name; test people never.
- **B10. Archive is one action for every post** (`archivePost`), replacing the story-only archive in the list.
- **B11. The Money pill's hover gives the number of ledger entries, not the amount paid.** "Paid" on the Money tab
  is per person (owed vs paid, fee covers, refunds); a list-level total would disagree with it. The pill counts live
  rows in the Money tab's own scope (the post's rows plus its bucket's), from `posts_list_layers()`.
- **B12. Upcoming stays the default tab.** All comes first in the strip but isn't the landing tab. All has no column
  sort: it is five tab queries laid end to end, each in its own order.
- **B13. Steps 3 and 4 ship together**, one gate, as steps 1 and 2 did (QA fixes on step 3 landed while step 4 was
  being built).
- **B14. The quick home switch moved into the row's ⋯ menu** ("Put on the home page" / "Take off the home page").
  The Home pill shows the state, and the plan's column list has no Home page column. To fit the seven slots on a
  laptop screen, Author shows as initials and hides below 1600px, Category hides below 1400px (its filter stays),
  and "Published" sits under the date. The ⋯ menu got a `compact` width (`ActionsMenu`).
- **Step 3 QA fixes:** the old `deleteCalendarEntry` / `deleteArticle` actions are gone (they bypassed the designed
  delete), and starting a recap is one transaction (`posts_start_recap()`). Dead `calendar-editor.tsx` was removed
  early (step 8 had it).
- **Step 4 QA fix:** a post with ledger money but no signup shows Money as a plain flag (no link), since the Money
  tab lives under the signup.
- **B15. Steps 3, 4 and 5 ship together.** Step 5's edits run through the same files (calendar-list, posts-list,
  the census), and one gate pass costs less than two.
- **B16. The editor stays at `/admin/calendar/<id>` for now**, behind one helper (`adminPostHref`). Every editor link
  goes through it, so moving to `/admin/posts/<id>` is a one-line change plus a redirect, left for step 8.
- **B17. The Entry tab is now "Post"** and keeps its `?tab=entry` key, so old links and bookmarks still open it.
  A story greys every other tab with "Add a date first: the post's Date & place section".
- **B18. One save, `savePost`** (`posts/save-post.ts`), replaces `createArticle`/`updateArticle`/`publishArticle`,
  `createCalendarEntry`/`updateCalendarEntry` and `addPostDate`/`removePostDate`. Adding or removing the date is
  part of Save, not a separate action, and the database trigger stays the last word on what may lose its date.
  `publishPost` approves a proposal; `unpublishPost` is "Back to a draft" in More actions.
- **B19. "+ Add a date" in the strip opens the form's Date & place fields** (a window event the form listens for),
  without saving. The leader fills the date and presses Save, the same as any other edit.
- **B20. Story placement is two choices** (Headline / In the news feed), since a story is in the feed by itself; a dated
  post has three (Headline / In Other News / Not on the home page), with Show from/until.
- **B21. New post is a page** (`/admin/posts/new`), not a dialog. `?do=dated` (the registry's "Add a calendar entry"
  and old `?new=1` links) opens it with the date fields open. The list's "New event with a date" button is retired.
  Clone and Merge stay in the list's ⋯ menu.
- **B22. Old news-editor addresses redirect** to the post's editor: a story with that id first, then an old article
  id's post (`post_redirects`), then any post with that id.
- **B23. Step 5 QA fixes:** a draft's stored slug follows a retitle only when it came from the title
  (`slugFollowsTitle`: the title's slug, or it plus -2 … -99); a typed, imported or date-suffixed slug is kept. A dated
  post needs a category. The Show window is checked only when it's on screen. A blocked Save focuses the first bad
  field. Removing the date warns that the money bucket goes too. Not done: moving `article-editor.module.css`
  (the page editor still owns it) and an optimistic-concurrency guard on Save (no editor here has one).
- **B24. The strip adapts by template (decisions 13, 14):** activity = trip (Signups open), meeting = agenda (Agenda),
  announcement = plain (no middle step); the troop-meeting category has no Recap step. A proposal shows the strip
  with no button, since Approve & publish is already the bar's primary. "Happening now" offers Roll Call.
- **B25. Step 6 needs no migration:** Leadership / Planning already has `template = 'meeting'` (since 2026-08-14).
  The fixes: the public date strip and archive list only troop meetings (`getPublishedMeetingNav` filters on the
  `behavior = 'meeting'` category), a new committee agenda takes its post's time and place (`lib/agenda-defaults`),
  and the editor hides the Meeting Planner tray. The planner, board, invites and This week already select by the
  meeting category, so committee agendas never reach them. The two existing committee agendas keep the troop
  defaults they were created with; a leader can edit them.
- **B26. Step 7 storage:** `home_placement` (none / headline / other_news) + `other_news_order` on calendar_entries
  (migration 20270115100000). A trigger keeps the legacy `featured` / `show_on_homepage` pair in step both ways while
  old code may still write them (the Posts list's row-menu toggles still do), and clears a list's order when a post
  leaves it. A story can't be `none` (CHECK). `save_front_page` writes both lists in one transaction. The legacy
  columns and `orderFrontPage` go at the contract, after the soak (with the articles table).
- **B27. "Arranged by hand" covers only the leading rows a leader moved:** Save stores an order for the shortest
  leading run after which the rest is already in date order; those rows stay unarranged, so a newer post still slots
  in by date after the arranged ones (design §3). Lifting one story arranges one row, not the whole list.
- **B28. The home page is the headline plus 9 (decisions 6, 19); the pager is gone.** "More news and events →" links
  to /posts; an old `?page=` link just opens the home page. Rehearsed on the production mirror: same headline, same
  cards; the four events' order changed from created-newest to soonest-first (decision 7, by design). The backfill
  also clears one stale `featured_order` on a post that wasn't a headline.
- **B29. Home pill wording:** Headline / Queued / Other news N in navy; grey "Other news" past the 9 that fit (dated
  posts only: an older story past the page is the normal state, so it gets no pill) and grey Ended. "Headline 1" from
  the design table became "Headline" + "Queued" (one headline shows at a time, so a number added nothing).
- **B30. The editor's Placement line is read-only, with "Arrange the whole front page ›".** No ↑ ↓ in the editor:
  one stored order arranged in one place, so the editor and the list can't disagree (acceptance: "moving a post in
  the editor and in the list changes the same stored order" holds trivially). The line shows only while the
  placement control matches what is saved. Switching Headline ↔ In Other News in the editor puts the post at its
  date position (the trigger clears the old list's order).
- **B31. Stories get Show from / Show until (decision 19)**, and a backwards window on a story now blocks Save (it
  is on screen). SortableList gained `removable` (a story has no ×: it can't leave the feed) and `removeLabel`; it
  has no styleguide specimen (it needs a client onChange), so none was added.
- **B32. Step 7 tech-lead fixes:** `save_front_page` sets every listed row's place explicitly and leaves unlisted
  posts (not showing yet, ended) alone; the home page's newest-stories read filters on the Show window before its
  limit, and ended stories with a Show until are read for "Not showing now"; all window math takes one Central day
  (`homeDay(centralToday())`, never `new Date()`, which is tomorrow on a UTC server from 7 PM); "+ Add" offers trips
  already under way and sorts as the feed does; a clone drops `featured_order` / `other_news_order`. Accepted, not
  fixed: `save_front_page` has no staleness guard (a second leader's panel overwrites the first's; a post published
  after the panel opened keeps its place since unlisted posts are untouched). Fine for a troop this size. The
  Phase 6 contract must move the Posts list's row-menu toggles (`setFeatured`, `setEntryPromoted`) to
  `home_placement` before the legacy columns go. `posts-phase3-migration-db` no longer compares `featured_order`
  (the panel renumbers it by design).
- **B33. Step 8 (migration 20270116100000) contracts only what nothing live reads:** the posts.write grant re-run,
  the old `calendar.write` / `news.write` rows deleted, the CHECK narrowed (B2's order), and `article_categories`
  dropped. Two Phase 3 migration checks retired with the table (the category backfill check and the re-run check,
  which needs the table); every other Phase 3 check stays through the soak. **Left for after the soak (not done):**
  the guarded drop of `articles` and `post_redirects`' dependence on it, and the legacy home columns (`featured`,
  `show_on_homepage`, the mirror trigger, `orderFrontPage`), which first needs the Posts list's row-menu toggles
  (`setFeatured`, `setEntryPromoted`) moved to `home_placement` (B32).
  Once this is on production, rolling the app back to a deploy older than 2026-12-02's step 1 would lock out every
  leader (no old-right rows left); the nightly production-to-local sync should run only after the push, so local
  never takes a pre-cleanup dump.
- **B34. The contract (2026-12-03, migration 20270118100000; QA fixes first in 20270117100000).** Patrick: "The posts
  have been adequately tested", so the soak ended. App first, then the migration:
  - One action, `setPostHome(id, placement)` in `posts/actions.ts`, replaced `setFeatured` and `setEntryPromoted`.
    The row menu offers a dated post **Put on / Take off the home page** (In Other News / off) and a story, which is
    always in the feed, **Make it a headline / Take out of the headline**. A new headline goes to the end of the
    queue (featured_order = the largest + 1).
  - `featured` and `show_on_homepage` dropped; `featured_order` stays as the Headline queue order. The mirror
    trigger became `calendar_entries_home_rules` (a story is always in the feed; leaving a list clears its order).
    `orderFrontPage`, `pickHero`, `loadHomeArticles` and `placementColumns` deleted; the headline-handoff regression
    test keeps the old order's answer for its fixture as a literal.
  - `articles`, `articles_public`, `articles_archived` and `articles_read_only` dropped, guarded by "every article has
    a post_redirects row". `posts_slug_taken` already read `post_redirects.old_slug` (20270117100000), so old news
    addresses stay reserved. `scripts/seed-news.ts` (seeded the articles table) deleted.

## Notes

- Prototype sources are in `Plans/Completed/Posts-Admin-UX/`. They are Design-canvas component files, so open them on
  the canvas link above; they don't run as plain HTML.
- Related: Plans/Posts.md (decisions 4, 5, 7, 8, 10, 13, 17, 18, 20; Phase 4e, Phase 5);
  `prototypes/posts/admin-new-post.html` and `admin-posts-list.html` (the approved editor and list this builds
  on); `front-page-order.tsx`, `front-page-data.ts`, `lib/feed-logic.ts` `orderFrontPage` (built 2026-08-21,
  commit 52da7325, v1.73.0).
