'use client';

import { Fragment, useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useUrlSearch } from '../_components/use-url-search';
import type { CalendarCategoryRow } from '@/lib/calendar-categories';
import { splitByTab } from '@/lib/calendar-tabs';
import { authorInitials, dateHover, dateLabel, goingLabel, truncate } from '@/lib/calendar-list';
import { TabStrip } from '../_components/tab-strip';
import { AddButton } from '../_components/add-button';
import { Notice } from '../_components/notice';
import { Dialog } from '../_components/dialog';
import { SortHeader, useSortable } from '../_components/use-sortable';
import { HelpBadge } from '../../_components/help-badge';
import { Button } from '../../_components/button';
import { CalendarEntryForm, type CalendarEntryRow } from './entry-form';
import { CloneForm, MergePanel, type CloneResult, type MergeResult } from './entry-list-actions';
import { StatusPills } from './status-pills';
import styles from './calendar.module.css';

import { fmtDate } from '@/lib/format-date';
type CalColKey = 'date' | 'category' | 'title' | 'author' | 'location';

/** Location shows this many characters; the rest is on hover (Patrick, 2026-08-24). */
const LOCATION_CHARS = 12;

/** Module scope on purpose — see the note on useSortable. */
function calendarValue(row: CalendarEntryRow, key: CalColKey): unknown {
  switch (key) {
    case 'date':
      return row.entry_date;
    case 'category':
      return row.category;
    case 'title':
      return row.title;
    case 'author':
      return row.author_name;
    case 'location':
      return row.location;
  }
}

type ActionResult = { ok: boolean; error?: string };

interface Props {
  rows: CalendarEntryRow[];
  /** The calendar_categories lookup in display order (D-082) — labels, colors
   *  and all. Managed under Lookups & Admin, not in code. */
  categories: CalendarCategoryRow[];
  /** List state, read from the URL by the page — bookmarkable and
   *  back-button-friendly, matching News. */
  q: string;
  category: string;
  tab: 'upcoming' | 'past';
  newOpen: boolean;
  /** True while the server read is limited to the rolling one-year window
   *  (perf item 14, 2026-08-27) — the Past tab links to `?past=all` to lift
   *  it. Never trims Upcoming, so this only matters on the Past tab. */
  windowActive: boolean;
  onCreate: (fd: FormData) => Promise<ActionResult>;
  onUpdate: (fd: FormData) => Promise<ActionResult>;
  onDelete: (
    id: number,
    confirm?: boolean
  ) => Promise<ActionResult & { needsConfirm?: boolean }>;
  onMerge: (keepId: number, loseId: number, confirm?: boolean) => Promise<MergeResult>;
  onClone: (fd: FormData) => Promise<CloneResult>;
  onSetPromoted: (id: number, on: boolean) => Promise<ActionResult>;
}

const formatDate = (iso: string): string => fmtDate(iso);

/** Local YYYY-MM-DD. Deliberately not toISOString(), which is UTC and can
 *  put an evening event on 'tomorrow' for anyone west of Greenwich. */
function todayLocal(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function CalendarEditor({
  rows,
  categories,
  q,
  category,
  tab,
  newOpen,
  windowActive,
  onCreate,
  onUpdate,
  onDelete,
  onMerge,
  onClone,
  onSetPromoted
}: Props) {
  const router = useRouter();

  /**
   * Filter state pushes to the URL rather than living in useState — the one
   * useUrlSearch hook (debounced q, focused-input guard), same as the News and
   * Ledger toolbars. keepScroll: the list must not jump on a filter change.
   */
  const { setText, push, inputProps } = useUrlSearch({ path: '/admin/calendar', q, keepScroll: true });

  /*
   * Row EDITING moved into the workbench, which is the single editor of record
   * for an entry. Two dialogs remain: Add Entry (opened from the page header
   * via `?new=1`) and Clone — the primary path, where you pick a date and
   * everything else comes along.
   */
  const [cloneFor, setCloneFor] = useState<CalendarEntryRow | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rowErr, setRowErr] = useState<{ id: number; msg: string } | null>(null);
  const [, startTransition] = useTransition();

  /** Merge — the alternative to Delete for genuine duplicates; the flow is
   *  MergePanel (entry-list-actions.tsx), opened inline under this row. */
  const [mergeFor, setMergeFor] = useState<CalendarEntryRow | null>(null);

  const today = todayLocal();
  // The multi-day rule and the newest-first Past ordering live in
  // lib/calendar-tabs.ts so they can be tested — they are retained behavior,
  // not incidental UI. Meetings now appear in these tabs too.
  const { upcoming, past } = splitByTab(rows, today);

  /*
   * Search and category filter apply WITHIN the selected tab, and the tab
   * counts show the filtered totals — so "Upcoming 3" after typing means three
   * matches ahead, not three entries total. A count that ignored the filter
   * would be the more confusing of the two options.
   *
   * Client-side like the rest of this screen: ~100 entries ship anyway for the
   * tab split, so filtering them here costs nothing and stays instant.
   */
  const needle = q.trim().toLowerCase();
  const matches = (r: CalendarEntryRow) => {
    if (category && r.category !== category) return false;
    if (!needle) return true;
    return `${r.title} ${r.location ?? ''} ${r.category} ${r.entry_date}`.toLowerCase().includes(needle);
  };
  const upcomingShown = upcoming.filter(matches);
  const pastShown = past.filter(matches);
  const shown = tab === 'upcoming' ? upcomingShown : pastShown;
  const filtering = needle !== '' || category !== '';

  // null initial key: each tab's own date order (upcoming soonest-first, past
  // newest-first, from splitByTab) IS the default; column sorting starts only
  // when a header is clicked, and a chosen sort persists across tab switches
  // as explicit user state.
  const {
    sorted: shownSorted,
    sortKey,
    sortDir,
    toggle: toggleSort
  } = useSortable<CalendarEntryRow, CalColKey>(shown, calendarValue, null);

  const dialogOpen = newOpen || cloneFor !== null;
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (dialogOpen && !dlg.open) dlg.showModal();
    if (!dialogOpen && dlg.open) dlg.close();
  }, [dialogOpen]);

  /** Add Entry is opened by the header link (`?new=1`), so closing it has to
   *  drop that param rather than flip local state. */
  function closeDialog() {
    setCloneFor(null);
    if (newOpen) push({ new: null });
  }

  function onPromoteToggle(row: CalendarEntryRow, on: boolean) {
    setBusyId(row.id);
    setRowErr(null);
    startTransition(async () => {
      const res = await onSetPromoted(row.id, on);
      setBusyId(null);
      if (!res.ok) setRowErr({ id: row.id, msg: res.error ?? 'Could not change promotion' });
      else router.refresh();
    });
  }

  function onDeleteClick(row: CalendarEntryRow) {
    // The entry is the spine: deleting it cascades into its agenda layer and
    // that agenda's sessions. Say so, the way the meetings list already does —
    // a leader deleting a stale calendar line should not silently lose a
    // written agenda. (Attendance is date-keyed and survives; the agenda does
    // not.)
    const warning = row.hasAgenda
      ? '\n\nThis entry has a meeting agenda — the agenda and its items go with it. Attendance records are kept.'
      : '';
    if (
      !window.confirm(
        `Delete "${row.title}" (${formatDate(row.entry_date)}) from the calendar?${warning}`
      )
    ) {
      return;
    }
    setBusyId(row.id);
    setRowErr(null);
    startTransition(async () => {
      // Dry run first: the server reports who/what is actually attached
      // (attendance + ledger credit) before anything is destroyed. Only a
      // second, explicit confirm proceeds past a non-empty dependency set —
      // see deleteCalendarEntry's own comment for why (2026-08-20 incident).
      const res = await onDelete(row.id, false);
      if (res.ok) {
        setBusyId(null);
        return;
      }
      if (res.needsConfirm) {
        if (!window.confirm(`${res.error}\n\nDelete anyway?`)) {
          setBusyId(null);
          return;
        }
        const confirmed = await onDelete(row.id, true);
        setBusyId(null);
        if (!confirmed.ok) setRowErr({ id: row.id, msg: confirmed.error ?? 'Delete failed' });
        return;
      }
      setBusyId(null);
      setRowErr({ id: row.id, msg: res.error ?? 'Delete failed' });
    });
  }

  return (
    <>
      <div className={styles.toolbar}>
        {/* Shared components (Phase A, 2026-08-21): the pill tabs and the green
            Add button (D-159 — always visible, far right of the tab strip).
            Actions ▾ and its one option, Import CSV, retired 2026-08-24
            (Patrick: a one-time import; resurrect from git if ever needed).
            Per-row Promote/Clone/Merge/Delete stay on the table. */}
        <TabStrip
          className={styles.toolbarTabs}
          ariaLabel="Calendar range"
          activeKey={tab}
          items={[
            {
              key: 'upcoming',
              label: 'Upcoming',
              count: upcomingShown.length,
              onSelect: () => push({ tab: null })
            },
            {
              key: 'past',
              label: 'Past',
              count: pastShown.length,
              onSelect: () => push({ tab: 'past' })
            }
          ]}
        />
        <AddButton onClick={() => push({ new: '1' })}>+ Add Event</AddButton>
      </div>

      <div className={styles.toolbarRow}>
        <input
          type="search"
          className={styles.filterInput}
          placeholder="Search title, location…"
          aria-label="Search calendar entries"
          {...inputProps}
        />
        <select
          className={styles.filterSelect}
          aria-label="Filter by category"
          value={category}
          onChange={(e) => push({ category: e.target.value })}
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.label} value={c.label}>
              {c.label}
            </option>
          ))}
        </select>
        {filtering && (
          <button
            type="button"
            className={styles.filterClear}
            onClick={() => {
              setText('');
              push({ q: null, category: null });
            }}
          >
            Clear
          </button>
        )}
        <span className={styles.filterSpacer} />
      </div>

      <table className={styles.table}>
        <thead>
          <tr>
            {/* One line per event (Patrick, 2026-08-24, when the Roll Call list
                folded in here): Date is the day only, Event is the title
                (ellipsis past the column), Category is the quiet grey text
                Roll Call used, Author is initials, Location is 12 characters —
                everything trimmed away is on the cell's hover. */}
            <SortHeader label="Date" colKey="date" sortKey={sortKey} sortDir={sortDir} toggle={toggleSort} />
            <SortHeader label="Event" colKey="title" sortKey={sortKey} sortDir={sortDir} toggle={toggleSort} />
            <SortHeader label="Category" colKey="category" sortKey={sortKey} sortDir={sortDir} toggle={toggleSort} />
            {/* Reference material lives beside the thing it explains (2026-08-25):
                the A/S/R/O legend and the Going definition are ? badges here,
                not paragraphs in the lede. Copy: admin/help.tsx. */}
            <th>
              Status <HelpBadge id="calendar.status" />
            </th>
            {/* Going (Patrick, 2026-08-25): the signup headcount, blank at
                zero and blank when there is no signup to count. */}
            <th className={styles.goingHead}>
              Going <HelpBadge id="calendar.going" />
            </th>
            <SortHeader label="Author" colKey="author" sortKey={sortKey} sortDir={sortDir} toggle={toggleSort} />
            <SortHeader label="Location" colKey="location" sortKey={sortKey} sortDir={sortDir} toggle={toggleSort} />
            <th>Promoted</th>
            <th className={styles.actionsCell}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 ? (
            <tr>
              <td colSpan={9} className={styles.muted}>
                {/* A filtered empty tab is a different situation from an empty
                    one — telling someone to add an entry when they have simply
                    mistyped a search is the wrong instruction. */}
                {filtering
                  ? 'No entries match that search or category in this tab.'
                  : tab === 'upcoming'
                    ? 'No upcoming entries. Add one above, or clone a past entry from the Past tab.'
                    : 'No past entries yet.'}
              </td>
            </tr>
          ) : (
            shownSorted.map((row) => (
              <Fragment key={row.id}>
              <tr className={styles.rowLink}>
                <td className={styles.dateCell} title={dateHover(row)}>
                  {dateLabel(row.entry_date, row.end_date)}
                </td>
                <td className={styles.titleCell}>
                  {/* The title is the way in, as it is on News. Clicking a row's
                      subject to edit it is the habit both screens should share. */}
                  <Link href={`/admin/calendar/${row.id}`} title={row.title}>
                    {row.title}
                  </Link>
                  {rowErr?.id === row.id && <Notice>{rowErr.msg}</Notice>}
                </td>
                <td className={`${styles.muted} ${styles.nowrap}`}>{row.category}</td>
                <td className={styles.nowrap}>
                  <StatusPills row={row} />
                </td>
                <td className={styles.goingCell} title={row.going ? `${row.going} going` : undefined}>
                  {goingLabel(row.going)}
                </td>
                <td className={`${styles.muted} ${styles.nowrap}`} title={row.author_name ?? undefined}>
                  {authorInitials(row.author_name)}
                </td>
                <td className={styles.nowrap} title={row.location ?? undefined}>
                  {row.location ? truncate(row.location, LOCATION_CHARS) : <span className={styles.muted}>—</span>}
                </td>
                <td className={styles.nowrap}>
                  {/* Flipped straight from the list, the way News flips
                      Featured. Turning it off parks the promo window rather than
                      clearing it, so turning it back on restores the setup. */}
                  <input
                    type="checkbox"
                    checked={row.show_on_homepage}
                    disabled={busyId === row.id}
                    aria-label={`Promote ${row.title} to the homepage`}
                    onChange={(e) => onPromoteToggle(row, e.target.checked)}
                  />
                  {/* "Hero" is a STRONGER form of promoted, not a separate
                      thing: a featured in-window entry takes the homepage hero
                      slot for its promo window, and the featured article
                      resumes when the window closes. Guarded on the checkbox
                      because a hero flag with promotion off does nothing — it
                      should never render as if it were in effect. */}
                  {row.show_on_homepage && row.featured && (
                    <span
                      className={styles.heroTag}
                      title="Takes the homepage hero slot for its promotion window"
                    >
                      Hero
                    </span>
                  )}
                </td>
                <td className={styles.actionsCell}>
                  {/* Edit is BACK (Patrick, 2026-08-21: "The calendar needs an
                      Edit button in addition to the three") — the stretched-
                      link sweep had left the title as the only way in; an
                      explicit control beside Clone/Merge/Delete is what the
                      row reads as needing. Same destination as the title. */}
                  <Button
                    href={`/admin/calendar/${row.id}`}
                    size="sm"
                    title="Open this entry in the workbench"
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => setCloneFor(row)}
                    disabled={busyId === row.id}
                    title="Copy this entry — write-up, agenda and signup structure — onto a new date"
                  >
                    Clone
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => setMergeFor(row)}
                    disabled={busyId === row.id || mergeFor !== null}
                    title="Fold this entry into another one — attendance and ledger credit come along, this row goes away"
                  >
                    Merge…
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => onDeleteClick(row)}
                    disabled={busyId === row.id}
                  >
                    {busyId === row.id ? '…' : 'Delete'}
                  </Button>
                </td>
              </tr>
              {mergeFor?.id === row.id && (
                <tr className={styles.editRow}>
                  <td colSpan={8}>
                    <MergePanel
                      source={mergeFor}
                      targets={rows}
                      onMerge={onMerge}
                      onCancel={() => setMergeFor(null)}
                      onDone={() => {
                        setMergeFor(null);
                        router.refresh();
                      }}
                    />
                  </td>
                </tr>
              )}
              </Fragment>
            ))
          )}
        </tbody>
      </table>

      {tab === 'past' && windowActive && (
        // Perf item 14 (2026-08-27): the server only reads the last year of
        // past entries by default — this is the escape hatch, not a dead
        // end. Only shown on Past; the window never trims Upcoming.
        <p className={styles.mutedFootnote}>
          Showing the last year of past entries.{' '}
          <Button variant="quiet" size="sm" onClick={() => push({ past: 'all' })}>
            Show all past entries
          </Button>
        </p>
      )}

      <Dialog ref={dialogRef} onClose={closeDialog}>
        {newOpen && !cloneFor && (
          <CalendarEntryForm
            key="new"
            row={null}
            categories={categories}
            onCreate={onCreate}
            onUpdate={onUpdate}
            onClose={closeDialog}
          />
        )}
        {cloneFor && (
          <CloneForm
            key={`clone-${cloneFor.id}`}
            source={cloneFor}
            onClone={onClone}
            onClose={closeDialog}
            onDone={(id) => router.push(`/admin/calendar/${id}`)}
          />
        )}
      </Dialog>
    </>
  );
}
