'use client';

/**
 * The calendar entry workbench — one page per ENTRY, composing its layers.
 *
 * Entry-keyed on purpose: /admin/events/[id] is keyed by SIGNUP id, so an entry
 * with a story and no signup had no page at all, and `details_md` had no editor
 * anywhere in admin (it was reachable only by hand-writing SQL).
 *
 * The category's TEMPLATE decides which panels are offered and in what order.
 * It never decides which layers may exist — every panel here writes to its own
 * table, so an announcement that grows an agenda or a meeting that grows a
 * signup needs no conversion and no migration. Presentation adapts; the data
 * model does not.
 *
 * One TAB per layer (Patrick, 2026-08-24). The tabs are URL state now
 * (`?tab=`, 2026-08-25 — "the calendar page seems to be overloaded and is
 * getting much slower on prod"): the page loads ONLY the active tab's data,
 * and only that panel renders, instead of every layer's editor mounting
 * hidden on every visit (D-227's trade-off, retired). A tab click is a guarded
 * navigation — an unsaved Entry form gets the Discard-changes prompt rather
 * than vanishing.
 *
 * ONE flat bar (Patrick, 2026-10-13: "the current calendar has a two-level
 * navigation … condense all these into one top-level nav"): Entry · Agenda ·
 * Signup · Roster · [one tab per assignment set, or a greyed "Assignments"] ·
 * Money · Snapshot · Roll Call. A feature the entry doesn't use is greyed, not
 * hidden — a click explains "Not active for this event". Signup is the
 * builder (or "Enable a signup"); Roster / sets / Money / Snapshot are still
 * `?tab=signup&view=…` URLs (so every old link lands on the same view) and
 * render directly under the bar, so the entry's head and bar never leave
 * (Patrick: clicking Roster or Snapshot "change[s] the screen, losing the top
 * table"). Roll Call stays last — it is the day-of step.
 */

import { useState, useTransition, type ReactNode } from 'react';
import { Button } from '../../../_components/button';
import { PublicPageLink } from '../../../_components/public-page-link';
import { FormPanel } from '../../../_components/form-panel';
import { useRouter } from 'next/navigation';
import type { CalendarCategoryRow, CategoryTemplate } from '@/lib/calendar-categories';
import { TabStrip, type TabStripItem } from '../../_components/tab-strip';
import { EventBucketControl } from '../../finance/event-bucket-control';
import type { Bucket } from '@/lib/buckets';
import { BackNav } from '../../_components/back-nav';
import { useGuardedNav } from '../../_components/guarded-nav';
import { PostForm, type PostFormRow } from '../../posts/post-form';
import { GrowthStrip } from '../../posts/growth-strip';
import type { GrowthInput } from '@/lib/post-growth';
import { RollCall, type RollCallProps } from './roll-call/roll-call';
import { MeetingEditor, type MeetingEditorProps } from '../../advancement/meetings/[id]/meeting-editor';
import { BuilderPanels } from '../../events/[id]/builder-panels';
import type { EventNavKey } from '../../rosters/[id]/event-nav';
import type { EventNavData } from '../../rosters/[id]/event-nav-data';
import type { BuilderData } from '../../events/[id]/load-builder';
import styles from './workbench.module.css';
import { fmtDate, fmtRange } from '@/lib/format-date';
import { postPath } from '@/lib/post-paths';

/** 'entry' absorbed Details + Story (2026-08-25) — one form, one save. */
export type WorkbenchTab = 'entry' | 'agenda' | 'roll-call' | 'signup';

export interface WorkbenchEntry {
  id: number;
  /** Its public page is /posts/<slug>. */
  slug: string;
  title: string;
  entry_date: string;
  end_date: string | null;
  category: string;
  categoryColor: string;
  location: string | null;
  description: string | null;
  details_md: string | null;
  on_calendar: boolean;
  /** A story (no date) has only the Post tab; the rest grey with "Add a date first". */
  is_dated: boolean;
  home_placement: 'none' | 'headline' | 'other_news';
}

interface Props {
  entry: WorkbenchEntry;
  /** The full post, for the Post tab's form (the one post editor, Posts Phase 4e). */
  row: PostFormRow;
  categories: CalendarCategoryRow[];
  /** What hangs off the date (posts_dependents), for the form's Remove the date. */
  dependents: string | null;
  /** The growth strip's facts (lib/post-growth). */
  growth: GrowthInput;
  /** Where the saved post stands on the home page today (lib/home-place), for the form's Placement section. */
  homePlace?: string | null;
  template: CategoryTemplate;
  /** The active tab — URL state, resolved by the page. */
  tab: WorkbenchTab;
  /** The agenda layer, when one exists. */
  meeting: { id: number; status: string } | null;
  /** The agenda editor's data and writes — loaded only when the Agenda tab is
   *  the active one; it renders INSIDE the tab (Patrick, 2026-08-24). */
  agenda: Omit<MeetingEditorProps, 'entry' | 'embedded'> | null;
  /** The signup layer, when one exists. */
  signupId: number | null;
  /** The builder's data — loaded only for the Signup tab's Builder view. */
  builder: BuilderData | null;
  /** The sets and money flag the bar needs — loaded on every tab whenever the entry has a signup. */
  signupNav: EventNavData | null;
  /** A Signup view other than the builder (roster / assignments / money /
   *  snapshot), rendered on the server by the page and hosted here. */
  signupView: { key: EventNavKey; node: ReactNode } | null;
  /** People marked present so far — the Roll Call tab's count pill. */
  attendanceCount: number;
  /** The Roll Call sheet's data and writes — loaded only for its tab. Every
   *  checkbox saves on its own, so leaving the tab mid-roll loses nothing. */
  rollCall: Omit<RollCallProps, 'entryId' | 'entryTitle'> | null;
  onAddAgenda?: (fd: FormData) => Promise<{ ok: boolean; error?: string; id?: number }>;
  /** Enables a signup on this entry, in place (2026-08-25: the Calendar is
   *  the hub — no detour through the signups list to flip it on). */
  onEnableSignup?: (calendarEntryId: number) => Promise<{ ok: boolean; error?: string }>;
  /** The entry's bucket and the picker list — loaded only for the Entry tab (Plans/Buckets-Lookup.md). */
  bucket?: { bucketId: number | null; buckets: Bucket[] } | null;
}

const TEMPLATE_NOTE: Record<CategoryTemplate, string> = {
  meeting: 'Agenda template — this entry publishes a meeting agenda.',
  activity: 'Activity template — story and signup.',
  announcement: 'Announcement template — story only.'
};

export function Workbench({
  entry,
  row,
  categories,
  dependents,
  growth,
  homePlace,
  template,
  tab,
  meeting,
  agenda,
  signupId,
  builder,
  signupNav,
  signupView,
  attendanceCount,
  rollCall,
  onAddAgenda,
  onEnableSignup,
  bucket
}: Props) {
  const router = useRouter();
  const { navigate, dialog } = useGuardedNav();
  const hasAgendaTab = template === 'meeting';
  const hasSignup = signupId !== null;
  const [err, setErr] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function addAgenda() {
    if (!onAddAgenda) return;
    setErr(null);
    const fd = new FormData();
    fd.set('calendar_entry_id', String(entry.id));
    fd.set('title', entry.title);
    startTransition(async () => {
      const res = await onAddAgenda(fd);
      if (!res.ok || !res.id) {
        setErr(res.error ?? 'Could not add the agenda.');
        return;
      }
      // The editor renders in this tab once the page re-reads the layer.
      router.refresh();
    });
  }

  function enableSignupHere() {
    if (!onEnableSignup) return;
    setErr(null);
    startTransition(async () => {
      const res = await onEnableSignup(entry.id);
      if (!res.ok) {
        setErr(res.error ?? 'Could not enable the signup.');
        return;
      }
      // The builder renders in this tab once the page re-reads the layer.
      router.refresh();
    });
  }

  const dateLabel = entry.end_date ? fmtRange(entry.entry_date, entry.end_date) : fmtDate(entry.entry_date);
  // The placement flag (design §1). A story that isn't a headline is in the feed by itself (decision 6).
  const homeFlag =
    entry.home_placement === 'headline'
      ? 'Headline'
      : entry.home_placement === 'other_news' || !entry.is_dated
        ? 'In Other News'
        : 'Not on the home page';
  const base = `/admin/calendar/${entry.id}`;
  const go = (href: string, isActive: boolean) => () => {
    if (!isActive) navigate(href);
  };

  // Which bar item is lit: a Signup view (?view=) lights its own tab, the
  // builder lights Signup, every other tab is itself.
  // `view=assignments` with no `&set=` arrives as 'assignments' only when there are
  // no sets; the page already resolves it to the first set (activeSetFor), and this
  // maps it too so the bar can never light nothing.
  const viewKey = signupView?.key === 'assignments' && (signupNav?.sets.length ?? 0) > 0 ? `set:${signupNav!.sets[0].id}` : signupView?.key;
  const activeKey = tab === 'signup' ? (viewKey && viewKey !== 'builder' ? viewKey : 'signup') : tab;
  // A story has only the Post tab (Posts Phase 4e): every layer hangs off a date.
  const undated = !entry.is_dated;
  const item = (key: string, label: string, href: string, inactive = false, reason?: string): TabStripItem => ({
    key,
    label,
    // Whatever tab you are ON is never greyed: Money opened from a link stays reachable.
    inactive: (undated && key !== 'entry') || (inactive && key !== activeKey),
    inactiveReason: undated && key !== 'entry' ? 'Add a date first: the post’s Date & place section' : reason,
    onSelect: go(href, key === activeKey)
  });
  const sets = hasSignup ? (signupNav?.sets ?? []) : [];
  const signupBase = `${base}?tab=signup`;
  const tabs: TabStripItem[] = [
    item('entry', 'Post', `${base}?tab=entry`),
    item('agenda', 'Agenda', `${base}?tab=agenda`, !hasAgendaTab),
    // Signup before Roll Call (Patrick, 2026-08-25): you build the signup
    // weeks ahead; roll call is the day-of step. Always on — with no signup it
    // is where "Enable a signup" lives.
    item('signup', 'Signup', signupBase),
    item('roster', 'Roster', `${signupBase}&view=roster`, !hasSignup),
    ...(sets.length > 0
      ? sets.map((s) => item(`set:${s.id}`, s.label, `${signupBase}&view=assignments&set=${s.id}`))
      : [item('assignments', 'Assignments', `${signupBase}&view=assignments`, true)]),
    item('money', 'Money', `${signupBase}&view=money`, !hasSignup || !(signupNav?.hasMoney ?? false)),
    item('snapshot', 'Snapshot', `${signupBase}&view=snapshot`, !hasSignup),
    { ...item('roll-call', 'Roll Call', `${base}?tab=roll-call`), count: attendanceCount > 0 ? attendanceCount : undefined }
  ];

  return (
    <>
      <div className={styles.head}>
        <div>
          <BackNav back={{ label: 'Posts', href: '/admin/posts' }} current={entry.title} />
          <h1>{entry.title}</h1>
          <p className={styles.headMeta}>
            {/* inline: dynamic — per-category color from the lookup table */}
            <span className={styles.cat} style={{ background: entry.categoryColor }}>
              {entry.category}
            </span>
            {entry.is_dated && <span>{dateLabel}</span>}
            {entry.is_dated && entry.location && <span>{entry.location}</span>}
            {entry.is_dated && !entry.on_calendar && <span className={styles.flag}>Off calendar</span>}
            <span className={styles.flag}>{homeFlag}</span>
          </p>
          {entry.is_dated && <p className={styles.templateNote}>{TEMPLATE_NOTE[template]}</p>}
        </div>
        <div className={styles.headActions}>
          <PublicPageLink href={postPath(entry.slug)} draft={row.status !== 'published'} />
        </div>
      </div>

      <GrowthStrip postId={entry.id} title={entry.title} input={growth} onEnableSignup={onEnableSignup ? enableSignupHere : undefined} />

      {err && <div className={styles.error}>{err}</div>}

      <TabStrip ariaLabel="Entry layers" activeKey={activeKey} items={tabs} className={styles.tabs} scroll />
      {dialog}

      {/* ── the entry: its own fields AND the story, one form ──
          Editable here, not read-only. This panel is why "Edit" disappeared
          from the list: the workbench is the entry's editor. The Story used to
          be its own tab with its own Save (Patrick, 2026-08-25: "consolidate
          Details and story" on the news editor's pattern). */}
      {tab === 'entry' && (
        <div role="tabpanel" aria-label="Post">
          <PostForm post={row} categories={categories} dependents={dependents} homePlace={homePlace ?? null} />
        </div>
      )}
      {/* The entry's money bucket — one click, saves at once, so it sits outside the entry form and its Save.
          Here so an event with no sign-up (no Money tab) can have one too (Patrick, 2026-10-18). */}
      {tab === 'entry' && entry.is_dated && bucket && (
        <FormPanel aria-label="Bucket">
          <EventBucketControl calendarEntryId={entry.id} bucketId={bucket.bucketId} buckets={bucket.buckets} />
        </FormPanel>
      )}

      {/* ── agenda layer (meeting template, leaders only) ── */}
      {tab === 'agenda' && hasAgendaTab && (
        <FormPanel
          title={meeting && agenda ? undefined : 'Agenda'}
          actions={
            meeting && agenda ? undefined : (
              <Button variant="primary" onClick={addAgenda} disabled={isPending}>
                {isPending ? 'Adding…' : 'Add an agenda'}
              </Button>
            )
          }
          note={meeting && agenda ? undefined : 'No agenda yet. Adding one makes this entry publish as a meeting.'}
          role="tabpanel"
          aria-label="Agenda"
        >
          {/* The editor itself lives here (Patrick, 2026-08-24) — its own
              header (status, Publish, Delete agenda) sits under this one. */}
          {meeting && agenda && (
            <MeetingEditor {...agenda} entry={{ id: entry.id, entry_date: entry.entry_date, slug: entry.slug }} embedded />
          )}
        </FormPanel>
      )}

      {/* ── attendance layer ──
          Every entry has one, not just meetings — that is the whole point of
          Roll Call. The sheet renders right here (Patrick, 2026-08-24); its
          Scouts / Leaders / Adults strip is a SUB-tab bar under this one. */}
      {tab === 'roll-call' && rollCall && (
        <FormPanel
          title="Roll Call"
          note="Who was at this event. Seeded from the signup where there is one, and correctable by
            hand for anyone who told you verbally or turned up on the day. Every check saves as you go."
          role="tabpanel"
          aria-label="Roll Call"
        >
          <RollCall entryId={entry.id} entryTitle={entry.title} {...rollCall} />
        </FormPanel>
      )}

      {/* ── signup layer ──
          The Signup tab is the builder; Roster, each assignment set, Money and
          Snapshot are their own tabs in the one bar above and render here,
          under it (2026-10-13). Before a signup exists the tab offers to
          enable one. */}
      {tab === 'signup' && (
        <FormPanel
          title={signupId && signupNav ? undefined : 'Signup'}
          actions={
            signupId && signupNav ? undefined : (
              <Button type="button" onClick={enableSignupHere} disabled={isPending || !onEnableSignup}>
                Enable a signup
              </Button>
            )
          }
          note={signupId && signupNav ? undefined : 'No signup on this entry. Not every event needs one — some you just come to.'}
          role="tabpanel"
          aria-label="Signup"
        >
          {signupId && signupNav && (
            signupView ? (
              signupView.node
            ) : builder && builder.entry ? (
              <BuilderPanels
                signupId={signupId}
                calendarEntryId={entry.id}
                entrySlug={entry.slug}
                entryDate={entry.entry_date}
                endDate={entry.end_date}
                signup={builder.signup}
                prices={builder.prices}
                slots={builder.slots}
                questions={builder.questions}
                sets={builder.sets}
                category={entry.category}
                templates={builder.templates}
                previewCtx={builder.previewCtx}
              />
            ) : null
          )}
        </FormPanel>
      )}
    </>
  );
}
