/**
 * /admin/posts — the one list of posts (Plans/Posts.md, Phase 4a; spec "4a spec" in Implementation Steps). Stories and
 * dated posts together, tabbed Drafts · Proposed · News · Upcoming · Past · Archived. Server-listed: tab, search,
 * category, meetings, sort, direction and page are all in the URL (lib/posts-list does the reads, 25 a page).
 */
import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase/server';
import { requireAnyOf } from '@/lib/require-capability';
import { loadCalendarCategories } from '@/lib/calendar';
import { centralToday } from '@/lib/dates';
import { countProposed, loadPostsList, loadPostsTabCounts, POSTS_PAGE_SIZE, type PostsListRow } from '@/lib/posts-list';
import { postStage } from '@/lib/post-stage';
import { PageTitle } from '../_components/page-title';
import { Notice } from '../_components/notice';
import { Button, buttonClass } from '../../_components/button';
import { FrontPageOrder } from '../news/articles/front-page-order';
import { loadFrontPage } from '../news/articles/front-page-data';
import { PostsList, type PostRowVM } from './posts-list';
import { parsePostsParams, postsHref, type PostsSearchParams } from './posts-url';
import styles from './posts.module.css';

export const metadata = {
  title: 'Posts — Troop 79'
};

/**
 * Each dated row's layers — agenda, signup, roll call, going — for the Status pills, the Going column and the stage
 * (an open signup is "Signups open"). The same three reads the Calendar list makes, restricted to this page's ids
 * (calendar_list_counts takes no argument; only this page's rows are kept from it). Stories have no layers.
 */
async function withLayers(sb: SupabaseClient, rows: PostsListRow[], today: string): Promise<PostRowVM[]> {
  const ids = rows.filter((r) => r.is_dated).map((r) => r.id);
  type Layer = { id: number; calendar_entry_id: number; status: string };
  type Count = { calendar_entry_id: number; scouts: number; adults: number; going: number };
  let agendas: Layer[] = [];
  let signups: Layer[] = [];
  let counts: Count[] = [];
  if (ids.length) {
    const [a, s, c] = await Promise.all([
      sb.from('meetings').select('id, calendar_entry_id, status').in('calendar_entry_id', ids).is('archived_at', null),
      sb.from('event_signups').select('id, calendar_entry_id, status').in('calendar_entry_id', ids),
      sb.rpc('calendar_list_counts')
    ]);
    if (a.error) throw new Error(`Meeting layers failed to load: ${a.error.message}`);
    if (s.error) throw new Error(`Signup layers failed to load: ${s.error.message}`);
    if (c.error) throw new Error(`Post counts failed to load: ${c.error.message}`);
    agendas = (a.data ?? []) as Layer[];
    signups = (s.data ?? []) as Layer[];
    const onPage = new Set(ids);
    counts = ((c.data ?? []) as Count[]).filter((x) => onPage.has(x.calendar_entry_id));
  }
  const agendaBy = new Map(agendas.map((m) => [m.calendar_entry_id, m]));
  const signupBy = new Map(signups.map((m) => [m.calendar_entry_id, m]));
  const countBy = new Map(counts.map((m) => [m.calendar_entry_id, m]));

  return rows.map((r) => {
    const agenda = r.is_dated ? agendaBy.get(r.id) : undefined;
    const signup = r.is_dated ? signupBy.get(r.id) : undefined;
    const c = r.is_dated ? countBy.get(r.id) : undefined;
    const present = (c?.scouts ?? 0) + (c?.adults ?? 0);
    const stage = postStage(
      {
        isDated: r.is_dated,
        status: r.status,
        archivedAt: r.archived_at,
        entryDate: r.entry_date,
        endDate: r.end_date,
        signupOpen: signup?.status === 'open'
      },
      today
    );
    return {
      ...r,
      stageKey: stage.key,
      stageLabel: stage.label,
      agendaId: agenda?.id ?? null,
      agendaStatus: agenda?.status ?? null,
      signupId: signup?.id ?? null,
      signupStatus: signup?.status ?? null,
      attendance: present > 0 ? { scouts: c!.scouts, adults: c!.adults } : null,
      going: signup ? (c?.going ?? 0) : null
    };
  });
}

export default async function PostsPage({ searchParams }: { searchParams: Promise<PostsSearchParams> }) {
  const actor = await requireAnyOf(['calendar.write', 'news.write']);
  const sp = await searchParams;
  const state = parsePostsParams(sp);
  const canCalendar = actor.capabilities.has('calendar.write');
  const canNews = actor.capabilities.has('news.write');
  const today = centralToday();
  const sb = createAdminClient();
  const filters = { q: state.q || undefined, category: state.category || undefined };

  const [list, counts, proposed, categories, frontPage] = await Promise.all([
    loadPostsList(
      sb,
      { tab: state.tab, ...filters, meetings: state.meetings, page: state.page, sort: state.sort, dir: state.dir },
      today
    ),
    loadPostsTabCounts(sb, { ...filters, meetings: state.meetings }, today),
    countProposed(sb),
    loadCalendarCategories(),
    // The front page order is news.write's to save, and has nothing to say about the archive.
    state.tab !== 'archived' && canNews ? loadFrontPage() : Promise.resolve(null)
  ]);
  const rows = await withLayers(sb, list.rows, today);

  const totalPages = Math.max(1, Math.ceil(list.total / POSTS_PAGE_SIZE));
  const pageStart = list.total === 0 ? 0 : (state.page - 1) * POSTS_PAGE_SIZE + 1;
  const pageEnd = Math.min(state.page * POSTS_PAGE_SIZE, list.total);
  // Plain strings only, for the client's tab links.
  const spPlain: PostsSearchParams = Object.fromEntries(
    Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])
  );

  return (
    <>
      <PageTitle back={null} title="Posts" sub="News, events and meetings. A post with a date can go on the calendar.">
        <div className={styles.headActions}>
          {canCalendar && (
            <Button variant="quiet" href={postsHref(spPlain, { new: '1' })}>
              New event with a date
            </Button>
          )}
          {canNews && (
            <Button variant="primary" href="/admin/news/articles/new">
              New post
            </Button>
          )}
        </div>
      </PageTitle>

      {/* A "something is waiting" signal: never narrowed by the search or tab, hidden only where it points. */}
      {proposed > 0 && state.tab !== 'proposed' && (
        <Notice variant="warning" className={styles.notice}>
          <strong>
            {proposed} {proposed === 1 ? 'story' : 'stories'} waiting for review
          </strong>
          , sent in by families and scouts.{' '}
          <Link href="/admin/posts?tab=proposed">Review {proposed === 1 ? 'it' : 'them'}</Link>
        </Notice>
      )}

      <PostsList
        rows={rows}
        sp={spPlain}
        tab={state.tab}
        counts={counts}
        q={state.q}
        category={state.category}
        meetings={state.meetings}
        meetingsHidden={list.meetingsHidden}
        sort={state.sort}
        dir={state.dir}
        categories={categories}
        canCalendar={canCalendar}
        canNews={canNews}
        newOpen={state.newOpen}
      />

      {list.total > 0 && (
        <div className={styles.pager}>
          <Link
            href={postsHref(spPlain, { page: state.page > 2 ? String(state.page - 1) : null })}
            className={buttonClass('secondary', 'sm', state.page <= 1 ? styles.pagerBtnDisabled : undefined)}
            aria-disabled={state.page <= 1}
          >
            ← Previous
          </Link>
          <Link
            href={postsHref(spPlain, { page: String(state.page + 1) })}
            className={buttonClass('secondary', 'sm', state.page >= totalPages ? styles.pagerBtnDisabled : undefined)}
            aria-disabled={state.page >= totalPages}
          >
            Next →
          </Link>
          <span>
            Showing {pageStart}–{pageEnd} of {list.total} · page {state.page} / {totalPages}
          </span>
        </div>
      )}

      {frontPage && (
        <div className={styles.frontPage}>
          <FrontPageOrder ordered={frontPage.ordered} available={frontPage.available} />
        </div>
      )}
    </>
  );
}
