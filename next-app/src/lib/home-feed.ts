/**
 * Server loaders for the merged news feed (articles + promoted calendar
 * entries) — Plans/Event-News-Promotion.md, port of OMG D-011. Pure
 * merge/window logic lives in feed-logic.ts (unit-tested); this file is just
 * the Supabase queries, mirroring news-feed.ts's patterns.
 */

import { createAdminClient } from '@/lib/supabase/server';
import { mustList } from '@/lib/db';
import type { CalendarEntry, Media } from '@/lib/supabase/types';
import {
  composeHome,
  homeDay,
  HOME_MORE,
  isPromoActive,
  toHomePosts,
  type FeedItem as FeedItemG,
  type HomeFieldsBase,
  type HomePost
} from '@/lib/feed-logic';
import { loadHomeStoryCards, type ArticleCard } from '@/lib/news-feed';
import { datedEntries } from '@/lib/dated-entries';
import { centralToday } from '@/lib/dates';

/** A promoted calendar entry as the feed renders it: full row + hero image. */
export type PromotedEntry = CalendarEntry & { hero_media: Media | null };

export type FeedItem = FeedItemG<ArticleCard, PromotedEntry>;

/**
 * Every calendar entry currently opted into the news surfaces and inside its
 * promo window. The candidate set is a handful of rows (partial index on
 * show_on_homepage), so the window filter runs in unit-tested code.
 */
export async function loadPromotedEntries(today: Date = new Date()): Promise<PromotedEntry[]> {
  const supabase = createAdminClient();
  const res = await supabase
    .from('calendar_entries')
    .select('*, hero_media:hero_media_id(*)')
    .eq('status', 'published')
    .eq('show_on_homepage', true);
  return (mustList(res, 'homepage: promoted entries') as unknown as PromotedEntry[]).filter((e) =>
    isPromoActive(e, today)
  );
}

// ── The home page's two lists (Posts Phase 5) ────────────────────────────────────────────────────────────────────────

export type HomeStory = ArticleCard & HomeFieldsBase;
export type HomeEntry = PromotedEntry & HomeFieldsBase;
export type HomeFeedPost = HomePost<FeedItemG<HomeStory, HomeEntry>>;

/** How far back the front page panel looks for ended dated posts ("Not showing now"). */
const ENDED_LOOKBACK_DAYS = 60;

function daysBefore(isoDay: string, n: number): string {
  const d = new Date(`${isoDay}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

/**
 * Every post the home page's two lists can hold, read in bounded queries (no 1000-row reads): every Headline story and
 * every hand-arranged story; the newest stories in date order (enough to fill the page); and every placed dated post
 * whose window hasn't long passed. The lists themselves are feed-logic's (composeHome, homePositions).
 */
export async function loadHomePosts(): Promise<HomeFeedPost[]> {
  const sb = createAdminClient();
  const today = centralToday();
  const since = daysBefore(today, ENDED_LOOKBACK_DAYS);
  const [curated, newest, ended, entriesRes] = await Promise.all([
    loadHomeStoryCards((q) => q.or('home_placement.eq.headline,other_news_order.not.is.null')),
    // The newest stories inside their Show window: filtered here, before the limit, so a scheduled or expired story
    // can't take a live one's place in the read (tech-lead, step 7). Headroom past the 9 for sortMs ties.
    loadHomeStoryCards((q) =>
      q
        .eq('home_placement', 'other_news')
        .is('other_news_order', null)
        .or(`promo_start.is.null,promo_start.lte.${today}`)
        .or(`promo_end.is.null,promo_end.gte.${today}`)
        .order('published_at', { ascending: false })
        .limit(HOME_MORE * 2)
    ),
    // Stories whose own Show until passed lately: the panel lists them under "Not showing now".
    loadHomeStoryCards((q) => q.eq('home_placement', 'other_news').gte('promo_end', since).lt('promo_end', today).limit(30)),
    datedEntries(sb, '*, hero_media:hero_media_id(*)')
      .eq('status', 'published')
      .is('archived_at', null)
      .neq('home_placement', 'none')
      .or(`entry_date.gte.${since},end_date.gte.${since},promo_end.gte.${since},promo_start.gt.${today}`)
  ]);
  const seen = new Set<number>();
  const stories = [...curated, ...newest, ...ended].filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)));
  const entries = mustList(entriesRes, 'homepage: placed dated posts') as unknown as HomeEntry[];
  return toHomePosts<HomeStory, HomeEntry>(stories, entries);
}

export interface HomeFeed {
  hero: FeedItem | null;
  gridItems: FeedItem[];
}

/** The home page: the headline and up to 9 more (decisions 5-7). Older posts are on /posts. */
export async function loadHomeFeed(): Promise<HomeFeed> {
  const { hero, more } = composeHome(await loadHomePosts(), homeDay(centralToday()));
  return { hero: hero?.item ?? null, gridItems: more.map((p) => p.item) };
}
