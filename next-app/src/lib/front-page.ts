import { fmtDate } from '@/lib/format-date';

/**
 * The Posts list's Front page order panel (Plans/Completed/Posts-Admin-UX.md design §3, step 7): its rows and the rules it
 * recomputes as a leader drags. Pure and client-safe; the home page's own lists are feed-logic's.
 */
export interface FrontPageRow {
  /** SortableList key. */
  key: string;
  id: number;
  title: string;
  isDated: boolean;
  /** A dated post's first day ('YYYY-MM-DD'), for date order and the reason line. */
  entryDate: string | null;
  /** The day it stops showing (Show until, else a dated post's last day), or null (a story with no Show until). */
  until: string | null;
  /** Show from, when it is still ahead: the post is placed but not showing yet. */
  startsOn: string | null;
  /** Newest-first instant, for news in date order. */
  sortMs: number;
  /** The day it was published, for a story's reason line. */
  publishedDay: string | null;
}

/** In Other News' default order (decision 7): upcoming dated posts soonest first, then news newest first. */
export function dateOrder<T extends FrontPageRow>(rows: T[]): T[] {
  const dated = rows.filter((r) => r.isDated).sort((a, b) => (a.entryDate! < b.entryDate! ? -1 : a.entryDate! > b.entryDate! ? 1 : b.sortMs - a.sortMs));
  const news = rows.filter((r) => !r.isDated).sort((a, b) => b.sortMs - a.sortMs);
  return [...dated, ...news];
}

/** Why a post is where it is in In Other News ("Upcoming · Jan 23 · until Jan 23", "News · Nov 24"). */
export function otherNewsReason(r: FrontPageRow): string {
  const until = r.until ? ` · until ${fmtDate(r.until)}` : '';
  if (r.startsOn) return `Shows from ${fmtDate(r.startsOn)}${until}`;
  if (r.isDated) return `Upcoming · ${fmtDate(r.entryDate!)}${until}`;
  return `News${r.publishedDay ? ` · ${fmtDate(r.publishedDay)}` : ''}${until}`;
}

export interface HeadlineRowStatus {
  text: string;
  /** It can never show: it ends before the queue reaches it. */
  never: boolean;
}

/**
 * Each Headline queue row's line, in the order shown (decision 5): the first live one is "Showing now", the rest
 * "Next · takes over after …", and a row that ends before its turn is flagged. A row whose Show from is ahead says so
 * and waits; a headline with no end date holds the spot until a leader takes it off.
 */
export function headlineStatuses(rows: FrontPageRow[]): HeadlineRowStatus[] {
  let prevEnd: string | null = null;
  let open = false;
  let first = true;
  return rows.map((r) => {
    const until = r.until ? ` · until ${fmtDate(r.until)}` : ' · no end date';
    if (r.startsOn) return { text: `Shows from ${fmtDate(r.startsOn)}${until}`, never: false };
    let out: HeadlineRowStatus;
    if (first) out = { text: `Showing now${until}`, never: false };
    else if (open) out = { text: `Next · waits until the headline above it is taken off${until}`, never: false };
    else if (r.until != null && prevEnd != null && r.until <= prevEnd)
      out = { text: `Ends ${fmtDate(r.until)}, before its turn: it would never show`, never: true };
    else out = { text: `Next · takes over after ${fmtDate(prevEnd!)}${until}`, never: false };
    first = false;
    if (r.until == null) open = true;
    else if (prevEnd == null || r.until > prevEnd) prevEnd = r.until;
    return out;
  });
}

/**
 * How many leading In Other News rows to store as arranged (B27): the shortest leading run after which the rest of the
 * list is already in date order among itself. Lifting one story to the top arranges one row, not the whole list; the
 * rest stay unarranged, so a newer post still slots in among them and arranging never freezes the feed. 0 = date order.
 */
export function arrangedCount(rows: FrontPageRow[]): number {
  for (let n = 0; n < rows.length; n++) {
    const rest = rows.slice(n);
    if (dateOrder(rest).every((r, i) => r.key === rest[i].key)) return n;
  }
  return rows.length;
}

/** Puts a newly added row into In Other News: after the arranged rows, at its date-order place among the rest. */
export function withAdded<T extends FrontPageRow>(rows: T[], added: T): T[] {
  const n = arrangedCount(rows);
  return [...rows.slice(0, n), ...dateOrder([...rows.slice(n), added])];
}

/** Posts that were in a list when the panel opened and are in neither list now: the leader took them off. */
export function removedIds(before: readonly number[], headline: readonly number[], otherNews: readonly number[]): number[] {
  const now = new Set([...headline, ...otherNews]);
  return before.filter((id) => !now.has(id));
}
