import { createAdminClient } from '@/lib/supabase/server';
import { datedEntries } from '@/lib/dated-entries';
import { centralToday, instantToCentral } from '@/lib/dates';
import { headlineQueue, homeDay, inShowWindow, otherNews, showUntil, type HomePost } from '@/lib/feed-logic';
import type { HomeFeedPost } from '@/lib/home-feed';
import type { FrontPageRow } from '@/lib/front-page';

/**
 * The Front page order panel's data (Plans/Completed/Posts-Admin-UX.md design §3, step 7), from the same loadHomePosts() read
 * the Posts list's Home pills use. Headline: the queue, live and not-yet, in order. In Other News: everything placed
 * there that is showing, in its current order (one not showing yet is listed dimmed); queued headlines are shown above it as fixed rows. Each
 * list's ended posts are listed dimmed and left alone by Save. "+ Add" offers upcoming dated posts not on the page.
 */
export interface FrontPageData {
  headline: FrontPageRow[];
  otherNews: FrontPageRow[];
  /** Queued headlines, shown at the top of In Other News "until their turn" (not sortable there). */
  queuedHere: FrontPageRow[];
  ended: { headline: FrontPageRow[]; otherNews: FrontPageRow[] };
  /** Placed in In Other News with a Show from still ahead: listed dimmed, outside the order (they'd skew date order). */
  otherNotYet: FrontPageRow[];
  /** Upcoming dated posts not on the home page. */
  available: FrontPageRow[];
  /** In Other News has a hand order. */
  arranged: boolean;
}

type Titled = { title: string; published_at?: string | null };

function itemOf(p: HomeFeedPost): Titled {
  return p.item.kind === 'article' ? p.item.article : p.item.entry;
}

function toRow(p: HomeFeedPost, today: string): FrontPageRow {
  const it = itemOf(p);
  return {
    key: `p${p.id}`,
    id: p.id,
    title: it.title,
    isDated: p.isDated,
    entryDate: p.entryDate,
    until: showUntil(p),
    startsOn: p.promoStart && p.promoStart > today ? p.promoStart : null,
    sortMs: p.sortMs,
    publishedDay: it.published_at ? instantToCentral(it.published_at).date : null
  };
}

/** `today` is a Central calendar day: the string checks here and feed-logic's lists then agree on what shows. */
export async function loadFrontPage(posts: HomeFeedPost[], today: string = centralToday()): Promise<FrontPageData> {
  const now = homeDay(today);
  const isNotYet = (p: HomePost<unknown>) => p.promoStart != null && p.promoStart > today;
  const ended = (p: HomePost<unknown>) => !inShowWindow(p, now) && !isNotYet(p);

  const queue = headlineQueue(posts, now);
  const notYetHeadlines = posts.filter((p) => p.placement === 'headline' && isNotYet(p));
  const otherLive = otherNews(posts, now).filter((p) => p.placement === 'other_news');
  const notYetOther = posts.filter((p) => p.placement === 'other_news' && isNotYet(p));

  const { data: open } = await datedEntries(createAdminClient(), 'id, title, entry_date, end_date, promo_start, promo_end, created_at')
    .eq('status', 'published')
    .is('archived_at', null)
    .eq('home_placement', 'none')
    // Upcoming, or under way (a trip that started yesterday can still go on the page).
    .or(`entry_date.gte.${today},end_date.gte.${today}`)
    .order('entry_date')
    .limit(60);
  const available: FrontPageRow[] = ((open ?? []) as {
    id: number;
    title: string;
    entry_date: string;
    end_date: string | null;
    promo_start: string | null;
    promo_end: string | null;
    created_at: string;
  }[]).map((e) => ({
    key: `p${e.id}`,
    id: e.id,
    title: e.title,
    isDated: true,
    entryDate: e.entry_date,
    until: e.promo_end ?? e.end_date ?? e.entry_date,
    startsOn: e.promo_start && e.promo_start > today ? e.promo_start : null,
    // The feed's own newest-first instant (feed-logic entryFeedMs), so date order agrees with the home page.
    sortMs: e.promo_start ? homeDay(e.promo_start).getTime() : new Date(e.created_at).getTime(),
    publishedDay: null
  }));

  return {
    headline: [...queue, ...notYetHeadlines].map((p) => toRow(p, today)),
    otherNews: otherLive.map((p) => toRow(p, today)),
    otherNotYet: notYetOther.map((p) => toRow(p, today)),
    queuedHere: queue.slice(1).map((p) => toRow(p, today)),
    ended: {
      headline: posts.filter((p) => p.placement === 'headline' && ended(p)).map((p) => toRow(p, today)),
      // A story with no Show until never ends (it is only pushed down, decision 19); one whose Show until passed is
      // listed so a leader can find it and change the date.
      otherNews: posts.filter((p) => p.placement === 'other_news' && (p.isDated || p.promoEnd != null) && ended(p)).map((p) => toRow(p, today))
    },
    available,
    arranged: posts.some((p) => p.placement === 'other_news' && p.otherNewsOrder != null)
  };
}
