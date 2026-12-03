'use client';

/**
 * Front page order (Plans/Completed/Posts-Admin-UX.md design §3, step 7): the home page's two lists, dragged. The Headline queue
 * hands the top spot from one post to the next as each one's Show until passes; In Other News runs in date order until
 * a leader drags it. One sticky save bar for both; Save writes both lists in one transaction (saveFrontPage). Rows
 * are the shared SortableList (drag, ↑ ↓, ×). Rules live in lib/front-page (unit-tested).
 */

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { SortableList, type SortableItem } from '../_components/sortable-list';
import { EditBar } from '../_components/edit-bar';
import { Notice } from '../_components/notice';
import { useDraftSnapshot } from '../_components/save-state';
import { Button } from '../../_components/button';
import { arrangedCount, dateOrder, headlineStatuses, otherNewsReason, removedIds, withAdded, type FrontPageRow } from '@/lib/front-page';
import { adminPostHref } from '@/lib/post-paths';
import { fmtDate } from '@/lib/format-date';
import type { FrontPageData } from './front-page-data';
import { saveFrontPage } from './actions';
import styles from './front-page.module.css';

type Item = FrontPageRow & SortableItem;

const asItem = (r: FrontPageRow): Item => ({ ...r, label: r.title });

export function FrontPageOrder({ data }: { data: FrontPageData }) {
  const router = useRouter();
  const [headline, setHeadline] = useState<Item[]>(() => data.headline.map(asItem));
  const [other, setOther] = useState<Item[]>(() => data.otherNews.map(asItem));
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  const draft = useMemo(() => ({ h: headline.map((r) => r.id), o: other.map((r) => r.id) }), [headline, other]);
  const { dirty, markSaved, saved } = useDraftSnapshot(draft);
  const [before, setBefore] = useState(() => [...data.headline, ...data.otherNews].map((r) => r.id));

  const byId = useMemo(() => {
    const m = new Map<number, Item>();
    for (const r of [...data.headline, ...data.otherNews, ...data.available]) m.set(r.id, asItem(r));
    for (const r of [...headline, ...other]) m.set(r.id, r);
    return m;
  }, [data, headline, other]);

  const statuses = headlineStatuses(headline);
  const arranged = arrangedCount(other) > 0;
  const live = headline.filter((r) => !r.startsOn);
  const queuedHere = live.slice(1);
  const onPage = new Set([...headline, ...other].map((r) => r.id));
  const offPage = [...byId.values()].filter((r) => !onPage.has(r.id) && r.isDated);

  const headlineItems: Item[] = headline.map((r, i) => ({
    ...r,
    label: (
      <span className={styles.rowText}>
        <Link href={adminPostHref(r.id)} className={styles.rowTitle}>
          {r.title}
        </Link>
        <span className={statuses[i].never ? styles.rowNever : styles.rowWhy}>{statuses[i].text}</span>
      </span>
    )
  }));
  const otherItems: Item[] = other.map((r) => ({
    ...r,
    removable: r.isDated,
    label: (
      <span className={styles.rowText}>
        <Link href={adminPostHref(r.id)} className={styles.rowTitle}>
          {r.title}
        </Link>
        <span className={styles.rowWhy}>{otherNewsReason(r)}</span>
      </span>
    )
  }));

  function touch() {
    setDone(false);
    setErr(null);
  }

  /** A row added to one list leaves the other: a post is in one list only. */
  function changeHeadline(next: Item[]) {
    touch();
    const ids = new Set(next.map((r) => r.id));
    const removed = headline.filter((r) => !ids.has(r.id));
    setHeadline(next.map((r) => byId.get(r.id) ?? r));
    let rest = other.filter((r) => !ids.has(r.id));
    // A story taken off the Headline queue goes back to the feed: it can't leave the home page.
    for (const r of removed) if (!r.isDated) rest = withAdded(rest, byId.get(r.id)!);
    setOther(rest);
  }

  function changeOther(next: Item[]) {
    touch();
    const ids = new Set(next.map((r) => r.id));
    const added = next.filter((r) => !other.some((o) => o.id === r.id));
    if (added.length) {
      let rows = next.filter((r) => !added.some((a) => a.id === r.id)).map((r) => byId.get(r.id) ?? r);
      for (const a of added) rows = withAdded(rows, byId.get(a.id)!);
      setOther(rows);
      setHeadline(headline.filter((r) => !ids.has(r.id)));
      return;
    }
    setOther(next.map((r) => byId.get(r.id) ?? r));
  }

  function discard() {
    touch();
    setHeadline(saved.h.map((id) => byId.get(id)!).filter(Boolean));
    setOther(saved.o.map((id) => byId.get(id)!).filter(Boolean));
  }

  function save() {
    touch();
    const h = headline.map((r) => r.id);
    const o = other.map((r) => r.id);
    start(async () => {
      const res = await saveFrontPage({ headline: h, otherNews: o, removed: removedIds(before, h, o), arrangedCount: arrangedCount(other) });
      if (!res.ok) {
        setErr(res.error ?? 'Could not save the order.');
        return;
      }
      markSaved();
      setBefore([...h, ...o]);
      setDone(true);
      router.refresh();
    });
  }

  const never = statuses.some((s) => s.never);
  const status = pending
    ? 'Saving the order…'
    : dirty
      ? 'Order changed — Save order to put it on the home page'
      : done
        ? 'Done — the home page matches this order'
        : 'The home page matches this order';

  return (
    <section id="front-page-order" className={styles.panel} aria-label="Front page order">
      <h2 className={styles.title}>Front page order</h2>
      <EditBar
        dirty={dirty}
        pending={pending}
        onSave={save}
        onDiscard={discard}
        saveLabel="Save order"
        status={status}
        ariaLabel="Save the front page order"
      />
      {err && <Notice variant="error">{err}</Notice>}

      <div className={styles.lists}>
        <div className={styles.list}>
          <h3 className={styles.listTitle}>Headline queue</h3>
          <p className={styles.hint}>The first is the headline; each one hands the spot to the next when its Show until passes.</p>
          {never && (
            <p className={styles.neverNote} role="status">
              A queued headline ends before its turn and would never show: move it up, or change its Show until.
            </p>
          )}
          <SortableList
            items={headlineItems}
            onChange={changeHeadline}
            available={[...other, ...offPage].map((r) => ({ ...r, label: r.title }))}
            addLabel="+ Add a headline"
            removeLabel="Take off the Headline queue"
            emptyLabel="No headline: the first post in In Other News leads the page."
          />
          <NotShowing rows={data.ended.headline} />
        </div>

        <div className={styles.list}>
          <div className={styles.listHead}>
            <h3 className={styles.listTitle}>In Other News</h3>
            <span className={styles.orderMode}>{arranged ? 'Arranged by hand' : 'Date order'}</span>
            {arranged && (
              <Button variant="quiet" size="sm" onClick={() => changeOther(dateOrder(other))}>
                Back to date order
              </Button>
            )}
          </div>
          <p className={styles.hint}>
            Upcoming posts soonest first, then news newest first. The first 9 show under the headline; the rest are on
            the news page.
          </p>
          {queuedHere.length > 0 && (
            <ul className={styles.fixedRows} aria-label="Queued headlines, shown here until their turn">
              {queuedHere.map((r) => (
                <li key={r.key} className={styles.fixedRow}>
                  <span className={styles.rowTitle}>{r.title}</span>
                  <span className={styles.rowWhy}>Headline queue · here until its turn</span>
                </li>
              ))}
            </ul>
          )}
          <SortableList
            items={otherItems}
            onChange={changeOther}
            available={[...headline, ...offPage].map((r) => ({ ...r, label: r.title }))}
            addLabel="+ Add to In Other News"
            removeLabel="Take off the home page"
            emptyLabel="Nothing here yet."
          />
          <NotShowing rows={[...data.ended.otherNews, ...data.otherNotYet]} />
        </div>
      </div>
    </section>
  );
}

/** Placed posts that aren't showing today: dimmed, with the reason and a way to change it. Save leaves them alone. */
function NotShowing({ rows }: { rows: FrontPageRow[] }) {
  if (rows.length === 0) return null;
  return (
    <div className={styles.notShowing}>
      <h4 className={styles.notShowingTitle}>Not showing now</h4>
      <ul className={styles.fixedRows}>
        {rows.map((r) => (
          <li key={r.key} className={`${styles.fixedRow} ${styles.dim}`}>
            <Link href={adminPostHref(r.id)} className={styles.rowTitle}>
              {r.title}
            </Link>
            <span className={styles.rowWhy}>
              {r.startsOn ? `Shows from ${fmtDate(r.startsOn)}` : `Ended ${r.until ? fmtDate(r.until) : ''}`} ·{' '}
              <Link href={adminPostHref(r.id)}>Change Show until ›</Link>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
