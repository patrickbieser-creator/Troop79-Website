'use client';

/**
 * Admin › Posts — the one list (Plans/Posts.md, Phase 4a; UX target prototypes/posts/admin-posts-list.html). Replaces
 * the News list and the Calendar list: stories and dated posts in one table, tabbed by where each post is in its life.
 *
 * Server-listed: every filter is in the URL (useUrlSearch, the News list's pattern), the page reads one tab at a time.
 * Row actions dispatch to the EXISTING server actions by kind — the news actions for a story, the calendar actions for
 * a dated post — and reuse the calendar list's Clone dialog, Merge panel and Add Event form.
 */

import { Fragment, useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { CalendarCategoryRow } from '@/lib/calendar-categories';
import type { ListTab, PostsListRow, PostsSort } from '@/lib/posts-list';
import type { StageKey } from '@/lib/post-stage';
import { authorInitials, dateHover, dateLabel, goingLabel } from '@/lib/calendar-list';
import { postPath } from '@/lib/post-paths';
import { fmtDate } from '@/lib/format-date';
import { useUrlSearch } from '../_components/use-url-search';
import { TabStrip } from '../_components/tab-strip';
import { SortHeader } from '../_components/use-sortable';
import { ActionsMenu, type ActionsMenuOption } from '../_components/actions-menu';
import { Badge, type BadgeVariant } from '../_components/badge';
import { Notice } from '../_components/notice';
import { Dialog, DialogHeader, DialogBody, DialogActions } from '../_components/dialog';
import { HelpBadge } from '../../_components/help-badge';
import { Button } from '../../_components/button';
import { StatusPills } from '../calendar/status-pills';
import { CloneForm, MergePanel, type MergeTarget } from '../calendar/entry-list-actions';
import { CalendarEntryForm } from '../calendar/entry-form';
import {
  cloneCalendarEntry,
  createCalendarEntry,
  mergeCalendarEntries,
  setEntryPromoted,
  updateCalendarEntry
} from '../calendar/actions';
import { cloneArticle, publishArticle, setFeatured } from '../news/articles/actions';
import { archivePost, deletePost, loadMergeTargets, unarchivePost } from './actions';
import { RecapDialog } from './recap-dialog';
import { POSTS_PATH, POST_TABS, postsHref, tabHref, type PostsSearchParams } from './posts-url';
import calendarStyles from '../calendar/calendar.module.css';
import styles from './posts.module.css';

/** One row as the page hands it over: the post plus its layers (agenda, signup, roll call) and its derived stage. */
export interface PostRowVM extends PostsListRow {
  stageKey: StageKey;
  stageLabel: string;
  agendaId: number | null;
  agendaStatus: string | null;
  signupId: number | null;
  signupStatus: string | null;
  attendance: { scouts: number; adults: number } | null;
  going: number | null;
  /** Live money rows in the post's money scope (the Money pill). */
  moneyRows: number;
  /** The post written as this one's recap (the Recap pill). */
  recapId: number | null;
}

const STAGE_TONE: Record<StageKey, BadgeVariant> = {
  draft: 'neutral',
  proposed: 'warning',
  news: 'info',
  open: 'success',
  upcoming: 'info',
  happening: 'success',
  past: 'muted',
  archived: 'muted'
};

/** "Nothing here yet" — the empty state carries what the tab is for. "Nothing matches" is separate. */
const EMPTY: Record<ListTab, string> = {
  all: 'No posts yet. New post starts one.',
  drafts: 'No drafts. New post starts one.',
  proposed: 'Nothing waiting. Stories families and scouts send in land here.',
  news: 'No news posts yet.',
  upcoming: 'Nothing coming up.',
  past: 'Nothing past yet.',
  archived: 'Nothing archived. Archiving hides a post from the site without deleting it.'
};

type Result = { ok: boolean; error?: string };

interface Props {
  rows: PostRowVM[];
  /** The page's query, so tab links keep the search and category. */
  sp: PostsSearchParams;
  tab: ListTab;
  counts: Record<ListTab, number>;
  q: string;
  category: string;
  meetings: boolean;
  meetingsHidden: number;
  sort: PostsSort;
  dir: 'asc' | 'desc';
  categories: CalendarCategoryRow[];
  newOpen: boolean;
  /** Central calendar day, from the server, for the Home pill's "Ended". */
  today: string;
}

export function PostsList({
  rows,
  sp,
  tab,
  counts,
  q,
  category,
  meetings,
  meetingsHidden,
  sort,
  dir,
  categories,
  newOpen,
  today
}: Props) {
  const router = useRouter();
  const { setText, push, inputProps } = useUrlSearch({ path: POSTS_PATH, q, resetPage: true, keepScroll: true });
  const [, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rowErr, setRowErr] = useState<{ id: number; msg: string } | null>(null);

  // Clone (dated) and New event share one dialog, as on the Calendar list.
  const formRef = useRef<HTMLDialogElement>(null);
  const [cloneFor, setCloneFor] = useState<PostRowVM | null>(null);
  const formOpen = newOpen || cloneFor !== null;
  useEffect(() => {
    const dlg = formRef.current;
    if (!dlg) return;
    if (formOpen && !dlg.open) dlg.showModal();
    if (!formOpen && dlg.open) dlg.close();
  }, [formOpen]);
  function closeForm() {
    setCloneFor(null);
    // Back to the exact list it was opened from (push would also reset the page).
    if (newOpen) router.push(postsHref(sp, { new: null }), { scroll: false });
  }

  const [mergeFor, setMergeFor] = useState<PostRowVM | null>(null);
  const [mergeTargets, setMergeTargets] = useState<MergeTarget[] | null>(null);

  // Delete (Posts 4c, designed): the server checks first. A post with history can only be archived; otherwise the
  // danger dialog names the consequence and a second click deletes.
  const delRef = useRef<HTMLDialogElement>(null);
  const [del, setDel] = useState<
    { row: PostRowVM; phase: 'checking' | 'confirm' | 'blocked'; message: string } | null
  >(null);
  const [recapFor, setRecapFor] = useState<PostRowVM | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  useEffect(() => {
    const dlg = delRef.current;
    if (!dlg) return;
    if (del && !dlg.open) dlg.showModal();
    if (!del && dlg.open) dlg.close();
  }, [del]);

  const filtering = q !== '' || category !== '';
  const meetingLabels = new Set(categories.filter((c) => c.behavior === 'meeting').map((c) => c.label));

  /** Failures render inline on the row, never in an alert you must dismiss before you can see which row it was. */
  function run(row: PostRowVM, action: () => Promise<Result & { id?: number }>, after?: (id?: number) => void) {
    setBusyId(row.id);
    setRowErr(null);
    startTransition(async () => {
      const res = await action();
      setBusyId(null);
      if (!res.ok) {
        setRowErr({ id: row.id, msg: res.error ?? 'That action failed.' });
        return;
      }
      if (after) after(res.id);
      else router.refresh();
    });
  }

  function openMerge(row: PostRowVM) {
    setMergeFor(row);
    setMergeTargets(null);
    setRowErr(null);
    startTransition(async () => {
      const res = await loadMergeTargets(row.id, row.entry_date);
      if (!res.ok) {
        setMergeFor(null);
        setRowErr({ id: row.id, msg: res.error ?? 'Could not load the entries to merge into.' });
        return;
      }
      setMergeTargets(res.targets ?? []);
    });
  }

  function onAction(row: PostRowVM, action: string) {
    switch (action) {
      case 'publish':
        return run(row, () => publishArticle(row.id));
      case 'archive':
        return run(row, () => archivePost(row.id));
      case 'unarchive':
        return run(row, () => unarchivePost(row.id));
      // The quick home switch moved from its own column into the menu (the Home pill shows the state; B14).
      case 'home-on':
      case 'home-off': {
        const on = action === 'home-on';
        return run(row, () => (row.is_dated ? setEntryPromoted(row.id, on) : setFeatured(row.id, on, row.featured_order ?? 0)));
      }
      case 'recap':
        setRowErr(null);
        return setRecapFor(row);
      case 'clone':
        // A story copies as a draft in one click and opens; a dated post asks for the copy's date first.
        if (row.is_dated) return setCloneFor(row);
        return run(row, () => cloneArticle(row.id), (id) => (id ? router.push(`/admin/news/articles/${id}`) : router.refresh()));
      case 'merge':
        return openMerge(row);
      case 'delete':
        setRowErr(null);
        setDel({ row, phase: 'checking', message: '' });
        startTransition(async () => {
          const res = await deletePost(row.id, false);
          if (res.archiveInstead) return setDel({ row, phase: 'blocked', message: res.error ?? '' });
          if (res.needsConfirm) return setDel({ row, phase: 'confirm', message: res.consequence ?? '' });
          setDel(null);
          setRowErr({ id: row.id, msg: res.error ?? 'Delete failed.' });
        });
        return;
    }
  }

  function confirmDelete() {
    if (!del) return;
    const { row } = del;
    setDelBusy(true);
    startTransition(async () => {
      const res = del.phase === 'blocked' ? await archivePost(row.id) : await deletePost(row.id, true);
      setDelBusy(false);
      setDel(null);
      if (!res.ok) setRowErr({ id: row.id, msg: res.error ?? 'That didn’t work.' });
      router.refresh();
    });
  }

  // All is five tab queries laid end to end, each in its own order, so it has no column sort (step 4).
  const header = (label: string, key: PostsSort, className?: string) =>
    tab === 'all' ? (
      <th className={className}>{label}</th>
    ) : (
      <SortHeader label={label} colKey={key} sortKey={sort} sortDir={dir} toggle={toggleSort} className={className} />
    );

  function toggleSort(key: PostsSort) {
    const next = sort === key ? (dir === 'asc' ? 'desc' : 'asc') : 'asc';
    push({ sort: key, dir: next });
  }

  return (
    <>
      <TabStrip
        className={styles.tabsRow}
        ariaLabel="Posts"
        activeKey={tab}
        items={POST_TABS.map((t) => ({ key: t.key, label: t.label, count: counts[t.key], href: tabHref(sp, t.key) }))}
      />

      <div className={styles.toolbar}>
        <input
          type="search"
          className={styles.search}
          placeholder="Search by title…"
          aria-label="Search posts"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setText('');
          }}
          {...inputProps}
        />
        <select
          className={styles.select}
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
        {(tab === 'upcoming' || tab === 'all') && (
          <>
            <label className={styles.check}>
              <input type="checkbox" checked={meetings} onChange={(e) => push({ meetings: e.target.checked ? '1' : null })} />
              Include meetings
            </label>
            {!meetings && meetingsHidden > 0 && (
              <span className={styles.meta} aria-live="polite">
                {meetingsHidden} {meetingsHidden === 1 ? 'meeting' : 'meetings'} hidden
              </span>
            )}
          </>
        )}
      </div>

      {/* The four tones, once, above the table (plan: "a key above the table explains the four tones"). */}
      <p className={`${styles.pillKey} ${styles.hideMd}`}>
        Features:
        <span className={`${calendarStyles.pill} ${calendarStyles.pillLive}`}>live</span>
        <span className={`${calendarStyles.pill} ${calendarStyles.pillDraft}`}>draft</span>
        <span className={`${calendarStyles.pill} ${calendarStyles.pillClosed}`}>closed or not showing</span>
        <span className={`${calendarStyles.pill} ${calendarStyles.pillInfo}`}>home page</span>
      </p>
      <div className={styles.tableWrap} role="tabpanel">
        <table className={styles.table}>
          <thead>
            <tr>
              {header("When", "when")}
              {header("Title", "title")}
              {header("Category", "category", styles.hideLg)}
              <th className={styles.hideSm}>Stage</th>
              <th className={styles.hideMd}>
                Features <HelpBadge id="calendar.status" />
              </th>
              <th className={`${styles.numCell} ${styles.hideMd}`}>
                Going <HelpBadge id="calendar.going" />
              </th>
              {header("Author", "author", styles.hideXl)}
              <th className={styles.actionsCell}>
                <span className={styles.srOnly}>Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8} className={styles.empty}>
                  {filtering
                    ? 'No posts match that search or category in this tab.'
                    : (tab === 'upcoming' || tab === 'all') && meetingsHidden > 0
                      ? `Nothing coming up but meetings. Tick Include meetings to see ${meetingsHidden === 1 ? 'it' : 'them'}.`
                      : EMPTY[tab]}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <Fragment key={row.id}>
                  <PostRow
                    today={today}
                    isMeeting={meetingLabels.has(row.category)}
                    row={row}
                    busy={busyId === row.id}
                    error={rowErr?.id === row.id ? rowErr.msg : null}
                    mergeOpen={mergeFor !== null}
                    onAction={(a) => onAction(row, a)}
                  />
                  {mergeFor?.id === row.id && (
                    <tr className={styles.mergeRow}>
                      <td colSpan={8}>
                        <MergePanel
                          key={row.id}
                          source={row}
                          targets={mergeTargets}
                          onMerge={mergeCalendarEntries}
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
      </div>

      <Dialog ref={formRef} onClose={closeForm}>
        {newOpen && !cloneFor && (
          <CalendarEntryForm
            key="new"
            row={null}
            categories={categories}
            onCreate={createCalendarEntry}
            onUpdate={updateCalendarEntry}
            onClose={closeForm}
          />
        )}
        {cloneFor && (
          <CloneForm
            key={`clone-${cloneFor.id}`}
            source={cloneFor}
            onClone={cloneCalendarEntry}
            onClose={closeForm}
            onDone={(id) => router.push(`/admin/calendar/${id}`)}
          />
        )}
      </Dialog>

      <Dialog ref={delRef} danger={del?.phase !== 'blocked'} onClose={() => setDel(null)}>
        {del && (
          <>
            <DialogHeader
              title={
                del.phase === 'blocked'
                  ? `“${del.row.title}” can’t be deleted`
                  : `Delete “${del.row.title}”${del.row.is_dated ? ` (${fmtDate(del.row.entry_date)})` : ''}?`
              }
            />
            <DialogBody>
              {del.phase === 'checking' ? (
                <p>Checking what this post holds…</p>
              ) : del.phase === 'blocked' ? (
                <p>{del.message} Archive hides it from the lists and the home page; its page still opens.</p>
              ) : (
                <p>{del.message}</p>
              )}
            </DialogBody>
            <DialogActions>
              <Button size="sm" onClick={() => setDel(null)} disabled={delBusy}>
                Cancel
              </Button>
              {del.phase === 'blocked' ? (
                del.row.archived_at ? null : (
                  <Button variant="primary" onClick={confirmDelete} disabled={delBusy}>
                    {delBusy ? 'Archiving…' : 'Archive it instead'}
                  </Button>
                )
              ) : (
                <Button variant="dangerSolid" onClick={confirmDelete} disabled={delBusy || del.phase === 'checking'}>
                  {delBusy ? 'Deleting…' : 'Delete post'}
                </Button>
              )}
            </DialogActions>
          </>
        )}
      </Dialog>

      <RecapDialog
        post={recapFor}
        onClose={() => setRecapFor(null)}
        onDone={(recapId) => {
          setRecapFor(null);
          if (recapId) router.push(`/admin/news/articles/${recapId}`);
          else router.refresh();
        }}
      />
    </>
  );
}

/** When the post is: its days for a dated post, else where the story is in its life. */
function WhenCell({ row }: { row: PostRowVM }) {
  if (row.is_dated) {
    return (
      <td className={styles.whenCell} title={dateHover(row)}>
        {dateLabel(row.entry_date, row.end_date)}
        {row.status !== 'published' && <span className={styles.sub}>Not published</span>}
      </td>
    );
  }
  if (row.status === 'pending') {
    return (
      <td className={styles.whenCell}>
        {fmtDate(row.created_at)}
        {row.author_name && <span className={styles.sub}>by {row.author_name}</span>}
      </td>
    );
  }
  return (
    <td className={styles.whenCell}>
      {row.status === 'published' && row.published_at ? (
        <>
          {fmtDate(row.published_at)}
          <span className={styles.sub}>Published</span>
        </>
      ) : (
        <span className={styles.muted}>Not published</span>
      )}
    </td>
  );
}

function rowOptions(row: PostRowVM, isMeeting: boolean): ActionsMenuOption[] {
  const archive: ActionsMenuOption = row.archived_at
    ? { value: 'unarchive', label: 'Unarchive' }
    : { value: 'archive', label: 'Archive' };
  const homeOn = row.is_dated ? row.show_on_homepage : row.featured;
  // Archived posts never show on the home page, so they get no switch.
  const home: ActionsMenuOption[] = row.archived_at
    ? []
    : [homeOn ? { value: 'home-off', label: 'Take off the home page' } : { value: 'home-on', label: 'Put on the home page' }];
  if (row.is_dated) {
    const out: ActionsMenuOption[] = [...home, { value: 'clone', label: 'Clone…' }];
    // The recap fork (decision 8) once the post's last day has passed. A troop meeting has none (B6).
    if (row.stageKey === 'past' && !isMeeting) out.push({ value: 'recap', label: 'Write the recap…' });
    out.push(archive, { value: 'merge', label: 'Merge…' }, { value: 'delete', label: 'Delete…' });
    return out;
  }
  const out: ActionsMenuOption[] = [];
  if (!row.archived_at && row.status !== 'published') out.push({ value: 'publish', label: 'Publish' });
  out.push(...home);
  out.push(archive, { value: 'clone', label: 'Clone' }, { value: 'delete', label: 'Delete…' });
  return out;
}

function PostRow({
  row,
  today,
  isMeeting,
  busy,
  error,
  mergeOpen,
  onAction
}: {
  row: PostRowVM;
  today: string;
  /** The row's category is the troop-meeting one: no recap. */
  isMeeting: boolean;
  busy: boolean;
  error: string | null;
  mergeOpen: boolean;
  onAction: (action: string) => void;
}) {
  // The title opens the post's editor, by kind (one editor in Phase 4e).
  const editHref = row.is_dated ? `/admin/calendar/${row.id}` : `/admin/news/articles/${row.id}`;
  const options = rowOptions(row, isMeeting).map((o) =>
    o.value === 'merge' && mergeOpen ? { ...o, disabled: true } : o
  );

  return (
    <tr className={styles.rowLink}>
      <WhenCell row={row} />
      <td className={styles.titleCell}>
        <Link href={editHref}>{row.title}</Link>
        <span className={styles.slug}>{postPath(row.slug)}</span>
        {error && <Notice>{error}</Notice>}
      </td>
      <td className={`${styles.muted} ${styles.hideLg}`}>{row.category}</td>
      <td className={`${styles.nowrap} ${styles.hideSm}`}>
        <Badge variant={STAGE_TONE[row.stageKey]}>{row.stageLabel}</Badge>
      </td>
      <td className={`${styles.nowrap} ${styles.hideMd}`}>
        {/* Seven slots, empty when a feature is off, so the pills line up down the list. */}
        <StatusPills row={row} today={today} />
      </td>
      <td className={`${styles.numCell} ${styles.hideMd}`} title={row.going ? `${row.going} going` : undefined}>
        {goingLabel(row.going)}
      </td>
      {/* Initials, full name on hover, as the Calendar list did: the Features column needs the width (step 4). */}
      <td className={`${styles.nowrap} ${styles.hideXl}`} title={row.author_name ?? undefined}>
        {row.author_name ? authorInitials(row.author_name) : <span className={styles.muted}>—</span>}
      </td>
      <td className={styles.actionsCell}>
        {options.length > 0 && (
          <ActionsMenu
            options={options}
            onAction={onAction}
            placeholder="⋯"
            compact
            ariaLabel={`Actions for ${row.title}${row.is_dated ? `, ${dateLabel(row.entry_date, row.end_date)}` : ''}`}
            disabled={busy}
          />
        )}
      </td>
    </tr>
  );
}
