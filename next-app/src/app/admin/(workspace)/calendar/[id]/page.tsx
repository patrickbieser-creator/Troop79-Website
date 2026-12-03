/**
 * /admin/calendar/[entryId] — the calendar entry workbench.
 *
 * ENTRY-keyed, which is the whole point: /admin/events/[id] is keyed by SIGNUP
 * id, so an entry without a signup could not be opened, and `details_md` had no
 * editor anywhere in admin.
 *
 * Panel composition comes from the category's template. Panel PERMISSION no
 * longer varies: calendar entries became leader-only to edit (Patrick,
 * 2026-08-14), so the panel-level scout split this page used to carry is gone —
 * a scout does not reach the calendar admin at all now. The routes behind each
 * panel still enforce leader-only themselves; hiding a panel was never the only
 * thing standing in the way, and still isn't.
 *
 * LOADS PER TAB (2026-08-25, Patrick: "overloaded … much slower on prod"):
 * the entry, its categories, the meeting and signup rows and the attendance
 * count are always read (cheap, they drive the tab strip); everything else —
 * the agenda editor's sessions and candidates, the roll-call sheet, the
 * signup builder, a roster / money / snapshot / assignments view — loads only
 * for the tab (and `?view=`) that is actually open.
 *
 * The ONE exception is the bar's own data (2026-10-13, the flat bar): with a
 * signup, every tab needs its assignment sets and money flag so Roster / sets /
 * Money / Snapshot can show (or grey). On the Signup tab it comes free from the
 * view's own load; on every other tab loadEventNav (5 cheap parallel counts) is
 * started alongside that tab's own load and awaited with it — no serial hop.
 */

import { notFound } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { homeDay, homePositions } from '@/lib/feed-logic';
import { loadHomePosts } from '@/lib/home-feed';
import { homePlaceSentence } from '@/lib/home-place';
import { requireCapability } from '@/lib/require-capability';
import { loadCalendarCategories } from '@/lib/calendar';
import { categoryColorMap, colorFor, templateOf } from '@/lib/calendar-categories';
import { creditRuleFor, defaultQtyFor, loadAttendance, loadCandidates } from '@/lib/attendance';
import { parseRosterOrder } from '@/lib/event-snapshot';
import {
  createMeeting,
  updateMeeting,
  setMeetingStatus,
  createSession,
  updateSession,
  deleteSession,
  moveSession,
  promotePlanSession,
  deleteMeeting
} from '../../advancement/meetings/actions';
import { loadAgendaEditorData } from '../../advancement/meetings/load-agenda';
import { loadBuilderData } from '../../events/[id]/load-builder';
import { enableSignup } from '../../events/actions';
import { loadEventNav, type EventNavData } from '../../rosters/[id]/event-nav-data';
import type { EventNavKey } from '../../rosters/[id]/event-nav';
import { loadRoster, RosterView, type RosterData } from '../../rosters/[id]/roster-view';
import { MoneyView } from '../../rosters/[id]/money/money-view';
import { SnapshotView } from '../../rosters/[id]/snapshot/snapshot-view';
import { activeSetFor, AssignmentsView, loadAssignments } from '../../rosters/[id]/assignments/assignments-view';
import type { Meeting } from '@/lib/supabase/types';
import { listBucketsAction } from '../../finance/bucket-actions';
import { markAttended, markAbsent, setAttendanceQty, seedFromSignup } from './roll-call/actions';
import type { PostFormRow } from '../../posts/post-form';
import type { GrowthInput } from '@/lib/post-growth';
import { centralToday } from '@/lib/dates';
import { Workbench, type WorkbenchEntry, type WorkbenchTab } from './workbench';

export const metadata = { title: 'Post — Troop 79' };

const TABS: WorkbenchTab[] = ['entry', 'agenda', 'roll-call', 'signup'];
/** Older links and bookmarks: Details and Story are both the Entry tab now. */
const LEGACY_TABS: Record<string, WorkbenchTab> = { details: 'entry', story: 'entry' };
type SignupViewName = 'roster' | 'assignments' | 'money' | 'snapshot';
const VIEWS: SignupViewName[] = ['roster', 'assignments', 'money', 'snapshot'];

export default async function CalendarEntryPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; view?: string; set?: string; order?: string }>;
}) {
  await requireCapability('posts.write');
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const entryId = Number(id);
  if (!Number.isInteger(entryId) || entryId <= 0) notFound();
  const tab: WorkbenchTab = TABS.find((t) => t === sp.tab) ?? (sp.tab ? LEGACY_TABS[sp.tab] : undefined) ?? 'entry';
  const view = VIEWS.find((v) => v === sp.view) ?? null;

  const supabase = createAdminClient();
  // Entry+categories and meeting/signup/count used to be two serial
  // Promise.all phases — nothing in the second phase reads anything from the
  // first (all five key off entryId or nothing at all), so one round trip
  // covers what the tab strip needs, always: the full entry (plus the
  // promotion hero — the Entry panel is the full entry editor, not a
  // summary), which layers exist, and how many were present (the Roll Call
  // count pill) (Plans/Performance-Review-2026-08-27.md #7).
  const [{ data: entry }, categories, { data: meeting }, { data: signup }, { count: attendanceCount }, { data: recap }] = await Promise.all([
    supabase
      .from('calendar_entries')
      .select('*, hero_media:hero_media_id(*)')
      .eq('id', entryId)
      .maybeSingle(),
    loadCalendarCategories(),
    supabase
      .from('meetings')
      .select('*')
      .eq('calendar_entry_id', entryId)
      .is('archived_at', null)
      .maybeSingle(),
    supabase.from('event_signups').select('id, status').eq('calendar_entry_id', entryId).maybeSingle(),
    supabase.from('event_attendance').select('id', { count: 'exact', head: true }).eq('calendar_entry_id', entryId),
    // The growth strip's "Open the recap" (Posts admin UX step 5).
    supabase.from('calendar_entries').select('id').eq('recap_of', entryId).maybeSingle()
  ]);
  if (!entry) notFound();

  const row = entry as unknown as PostFormRow & { bucket_id: number | null; description: string | null; other_news_order: number | null };
  const template = templateOf(categories, row.category);
  const rule = creditRuleFor(categories as Parameters<typeof creditRuleFor>[0], row.category);
  const signupId = signup ? (signup.id as number) : null;

  // ── the bar's data, on every non-Signup tab (the Signup tab's own load returns it) ──
  const navPromise: Promise<EventNavData | null> =
    tab !== 'signup' && signupId ? loadEventNav(supabase, signupId, entryId) : Promise.resolve(null);

  // ── the active tab's own data ──
  const agendaPromise =
    tab === 'agenda' && meeting
      ? loadAgendaEditorData(meeting.id as number, entryId)
      : Promise.resolve(null);
  const rollCallPromise =
    tab === 'roll-call' ? Promise.all([loadAttendance(entryId), loadCandidates(entryId)]) : Promise.resolve(null);
  const [agenda, rollCallData, otherTabNav] = await Promise.all([agendaPromise, rollCallPromise, navPromise]);
  const [attendance, candidates] = rollCallData ?? [null, null];

  let builder: Awaited<ReturnType<typeof loadBuilderData>> = null;
  let signupNav: EventNavData | null = otherTabNav;
  let signupView: { key: EventNavKey; node: React.ReactNode } | null = null;
  if (tab === 'signup' && signupId) {
    if (!view) {
      builder = await loadBuilderData(signupId);
      signupNav = builder?.nav ?? null;
    } else {
      const base = `/admin/calendar/${entryId}?tab=signup`;
      // loadRoster/loadAssignments already compute the same nav internally
      // (loadEventNav) and return it — a separate await for signupNav before
      // them was a wholly redundant extra round trip, serial with the load
      // it duplicated. Money and Snapshot don't load nav-bearing data of
      // their own, so they still fetch it directly (item 7).
      if (view === 'roster') {
        const data = await loadRoster(signupId);
        signupNav = data?.nav ?? null;
        if (data && data.entry) signupView = { key: 'roster', node: <RosterView data={data as RosterData} signupId={signupId} /> };
      } else if (view === 'money') {
        signupNav = await loadEventNav(supabase, signupId, entryId);
        signupView = { key: 'money', node: <MoneyView signupId={signupId} calendarEntryId={entryId} /> };
      } else if (view === 'snapshot') {
        signupNav = await loadEventNav(supabase, signupId, entryId);
        const order = parseRosterOrder(sp.order);
        signupView = {
          key: 'snapshot',
          node: (
            <SnapshotView
              signupId={signupId}
              order={order}
              orderHref={(o) => `${base}&view=snapshot${o === 'patrol' ? '' : `&order=${o}`}`}
            />
          )
        };
      } else if (view === 'assignments') {
        const data = await loadAssignments(signupId);
        signupNav = data?.nav ?? null;
        if (data && data.entry) {
          const activeSetId = activeSetFor(data, Number(sp.set));
          signupView = {
            key: activeSetId != null ? `set:${activeSetId}` : 'assignments',
            node: <AssignmentsView data={data} signupId={signupId} activeSetId={activeSetId} />
          };
        }
      }
    }
  }

  // The Post tab's Remove the date says what hangs off the date (the same rule the database enforces).
  const dependents =
    tab === 'entry' && row.is_dated
      ? (((await supabase.rpc('posts_dependents', { p_entry: entryId })).data as string | null) ?? null)
      : null;

  // The Post tab's bucket control (Plans/Buckets-Lookup.md) — the list only when that tab is open.
  const bucket =
    tab === 'entry' && row.is_dated
      ? { bucketId: ((row as { bucket_id?: number | null }).bucket_id ?? null) as number | null, buckets: await listBucketsAction() }
      : null;

  const workbenchEntry: WorkbenchEntry = {
    id: row.id,
    slug: row.slug,
    title: row.title,
    entry_date: row.entry_date,
    end_date: row.end_date ?? null,
    category: row.category,
    categoryColor: colorFor(categoryColorMap(categories), row.category),
    location: row.location ?? null,
    description: row.description ?? null,
    details_md: row.details_md ?? null,
    on_calendar: row.on_calendar,
    is_dated: row.is_dated,
    home_placement: row.home_placement
  };
  // Where the saved post stands on the home page today: the Post tab's Placement line (step 7). Read only there.
  let homePlace: string | null = null;
  if (tab === 'entry') {
    const pos = homePositions(await loadHomePosts(), homeDay(centralToday())).get(entryId);
    const byHand = pos?.list === 'other_news' && pos.state !== 'ended' && pos.state !== 'not-yet' && row.other_news_order != null;
    homePlace = homePlaceSentence(pos, row.is_dated) + (byHand ? ' Arranged by hand.' : '');
  }
  const growth: GrowthInput = {
    isDated: row.is_dated,
    status: row.status,
    archived: row.archived_at != null,
    entryDate: row.entry_date,
    endDate: row.end_date ?? null,
    signupStatus: signup ? (signup.status as string) : null,
    // The strip follows the category's template (decision 14): trips ask for a signup, meetings for an agenda.
    kind: template === 'meeting' ? 'agenda' : template === 'announcement' ? 'plain' : 'trip',
    hasAgenda: meeting != null,
    isMeeting: categories.find((c) => c.label === row.category)?.behavior === 'meeting',
    recapId: recap ? Number(recap.id) : null,
    today: centralToday()
  };

  return (
    <Workbench
      entry={workbenchEntry}
      // The full row feeds the Post tab's form: the one post editor (Posts Phase 4e).
      row={row}
      categories={categories}
      dependents={dependents}
      growth={growth}
      homePlace={homePlace}
      template={template}
      tab={tab}
      meeting={meeting ? { id: meeting.id as number, status: meeting.status as string } : null}
      agenda={
        meeting && agenda
          ? {
              meeting: meeting as Meeting,
              sessions: agenda.sessions,
              // The planner tray is troop meetings only; a committee agenda is built by hand (step 6).
              board: growth.isMeeting ? agenda.board : undefined,
              onUpdateMeeting: updateMeeting,
              onSetStatus: setMeetingStatus,
              onCreateSession: createSession,
              onUpdateSession: updateSession,
              onDeleteSession: deleteSession,
              onMoveSession: moveSession,
              onPromote: promotePlanSession,
              onDeleteMeeting: deleteMeeting
            }
          : null
      }
      signupId={signupId}
      builder={builder}
      signupNav={signupNav}
      signupView={signupView}
      attendanceCount={attendanceCount ?? 0}
      rollCall={
        attendance && candidates
          ? {
              creditKind: rule.creditKind,
              creditUnit: rule.creditUnit,
              countsAsActivity: rule.countsAsActivity,
              defaultQty: defaultQtyFor(rule.creditKind, row.entry_date, row.end_date ?? null),
              hasSignup: signup !== null,
              candidates,
              attendance,
              onMark: markAttended,
              onUnmark: markAbsent,
              onSetQty: setAttendanceQty,
              onSeed: seedFromSignup
            }
          : null
      }
      onAddAgenda={createMeeting}
      onEnableSignup={enableSignup}
      bucket={bucket}
    />
  );
}
