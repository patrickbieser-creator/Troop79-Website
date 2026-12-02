# Posts Admin UX: One Editor That Grows, Feature Pills, Two-List Front Page Order

**Status:** Designed (prototypes approved by Patrick, 2026-12-02); not started
**Started:** 2026-12-02
**Priority:** High (it shapes Posts Phase 4e and Phase 5)
**Builds on:** Plans/Posts.md (decisions 1–20). This plan changes no decision there. It settles how the admin
screens present them.
**Prototypes:** `Plans/Posts-Admin-UX/` (sources) and the live design canvas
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

## Design

### 1. Post editor (`Plans/Posts-Admin-UX/Main.dc.html`)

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

### 2. Posts list (`Plans/Posts-Admin-UX/Posts.dc.html`)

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

- [ ] One editor serves every stage; nothing routes between `/admin/news/articles/[id]` and
      `/admin/calendar/[id]` any more (Posts Phase 4e).
- [ ] The growth strip shows the right step and next-step button at every stage, and every button does what its
      label says without leaving the post.
- [ ] "+ Add a date" works inside the form with no save-first warning and no page change.
- [ ] The editor keeps every feature in Posts.md's parity inventory; nothing on the Post tab is lost compared
      with `prototypes/posts/admin-new-post.html`.
- [ ] Every row in the Posts list shows its features in seven aligned slots, each opening its tab.
- [ ] The All tab lists every post that isn't archived.
- [ ] The Headline queue reproduces today's headline handoff exactly (Posts.md acceptance: same posts, same
      handoff).
- [ ] In Other News runs in date order until a leader drags it, and "Back to date order" restores the default.
- [ ] A post moved by hand still leaves the home page on its Show until date.
- [ ] A queued headline that can never show is flagged before saving.
- [ ] Moving a post in the editor and in the list changes the same stored order.
- [ ] No pin control exists anywhere.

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

## Open Questions

- [ ] **Saving a move made in the editor.** It's saved with the post's Save, while the list uses Save order. Keep
      both, or make the editor box read-only with only "Arrange the whole front page ›"?
- [ ] **Calendar pill.** Confirm showing it when a post is on the calendar (today only off-calendar shows).
- [ ] **All tab.** Confirm it leaves out archived posts.
- [ ] **Home pill when not showing.** Plain grey "Headline" / "Other news" with no number. Or should it read
      "Ended"?

## Notes

- Prototype sources are in `Plans/Posts-Admin-UX/`. They are Design-canvas component files, so open them on
  the canvas link above; they don't run as plain HTML.
- Related: Plans/Posts.md (decisions 4, 5, 7, 8, 10, 13, 17, 18, 20; Phase 4e, Phase 5);
  `prototypes/posts/admin-new-post.html` and `admin-posts-list.html` (the approved editor and list this builds
  on); `front-page-order.tsx`, `front-page-data.ts`, `lib/feed-logic.ts` `orderFrontPage` (built 2026-08-21,
  commit 52da7325, v1.73.0).
