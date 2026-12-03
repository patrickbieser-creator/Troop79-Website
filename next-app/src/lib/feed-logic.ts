/**
 * Pure logic for the merged news feed (articles + promoted calendar entries)
 * — Plans/Event-News-Promotion.md, a port of OMG-Website's D-011 ("merge at
 * the feed, not the tables"). No Supabase/Next imports so it stays
 * unit-testable; the server loaders live in home-feed.ts.
 *
 * Generic over minimal base shapes rather than the concrete DB types, for
 * two reasons: the tests build small literals without dragging the whole
 * CalendarEntry row in, and callers keep their richer types (ArticleCard,
 * CalendarEntry & hero_media) through the merge without casts.
 *
 * Divergences from the OMG original, all deliberate:
 *  - No `active`/`is_recurring` checks — those columns don't exist here, and
 *    every calendar entry is dated, so a null promo_end means "through
 *    end_date ?? entry_date".
 *  - The hero used to be EVENT-WINS-WHILE-IN-WINDOW (Patrick, 2026-08-08);
 *    since 2026-08-21 the page follows an explicit FRONT-PAGE ORDER
 *    (orderFrontPage): the featured set — events and articles together — in
 *    the order the admin arranged, then everything else by date; the hero is
 *    simply the first card.
 */

export interface FeedArticleBase {
  id: number;
  published_at: string | null;
  created_at: string;
  /** Front-page curation (2026-08-21): featured + order = the curated slot. */
  featured: boolean;
  featured_order: number | null;
}

/** The promotion-relevant slice of a calendar_entries row. */
export interface PromotedEntryBase {
  id: number;
  entry_date: string;
  end_date: string | null;
  description: string | null;
  show_on_homepage: boolean;
  featured: boolean;
  featured_order: number | null;
  promo_start: string | null;
  promo_end: string | null;
  auto_archive_at: string | null;
  created_at: string;
}

export type FeedItem<A extends FeedArticleBase, E extends PromotedEntryBase> =
  | { kind: 'article'; article: A }
  | { kind: 'event'; entry: E };

/** Parse a Postgres `date` string as a LOCAL calendar date — `new Date(iso)`
 *  would parse as UTC midnight and land a day early west of UTC (the same
 *  off-by-one OMG documented as D-009 and this repo dodges in
 *  date-picker-field's parseISO). */
function parseDateOnly(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Local midnight of `d` — all window math runs at day granularity. */
function dayStart(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * True once `dateStr` (auto_archive_at) is today or earlier — the row's first
 * hidden day. Mirrors the articles_public/articles_archived view predicate
 * (`auto_archive_at <= current_date`).
 */
export function isAutoArchivedOn(dateStr: string | null, today: Date): boolean {
  if (!dateStr) return false;
  return parseDateOnly(dateStr).getTime() <= dayStart(today);
}

/**
 * Is this calendar entry in the news surfaces today? Opt-in + not
 * auto-archived + inside the promo window. Null promo_end = through the
 * event's last day (end_date ?? entry_date).
 */
export function isPromoActive(entry: PromotedEntryBase, today: Date): boolean {
  if (!entry.show_on_homepage) return false;
  if (isAutoArchivedOn(entry.auto_archive_at, today)) return false;

  const todayMs = dayStart(today);
  if (entry.promo_start && parseDateOnly(entry.promo_start).getTime() > todayMs) return false;
  if (entry.promo_end) return parseDateOnly(entry.promo_end).getTime() >= todayMs;

  const lastDay = entry.end_date ?? entry.entry_date;
  return parseDateOnly(lastDay).getTime() >= todayMs;
}

/** Feed sort instant for an event card: promo_start day, else created_at. */
function entryFeedMs(entry: PromotedEntryBase): number {
  if (entry.promo_start) return parseDateOnly(entry.promo_start).getTime();
  return new Date(entry.created_at).getTime();
}

function feedItemMs(item: FeedItem<FeedArticleBase, PromotedEntryBase>): number {
  if (item.kind === 'article') {
    const a = item.article;
    return new Date(a.published_at ?? a.created_at).getTime();
  }
  return entryFeedMs(item.entry);
}

/** Articles + promoted entries as one feed, newest first. */
export function mergeFeed<A extends FeedArticleBase, E extends PromotedEntryBase>(
  articles: A[],
  entries: E[]
): FeedItem<A, E>[] {
  const items: FeedItem<A, E>[] = [
    ...articles.map((article) => ({ kind: 'article', article }) as FeedItem<A, E>),
    ...entries.map((entry) => ({ kind: 'event', entry }) as FeedItem<A, E>)
  ];
  return items.sort((x, y) => feedItemMs(y) - feedItemMs(x));
}

/**
 * The FRONT-PAGE ORDER (Patrick, 2026-08-21: "We clearly need a way to change
 * the display order of news on the home page"): the featured set — articles
 * AND promoted events together — comes first in featured_order (ordered ones
 * before unordered, then newest first), and everything else follows by date,
 * newest first. A featured event counts as featured only inside its promo
 * window; outside it, it's just a dated card (its flag is dormant, not wrong).
 * The admin News page's "Front page order" panel writes featured/featured_order;
 * this is the one place that reads them.
 */
export function orderFrontPage<A extends FeedArticleBase, E extends PromotedEntryBase>(
  articles: A[],
  entries: E[],
  today: Date
): FeedItem<A, E>[] {
  const items: FeedItem<A, E>[] = [
    ...articles.map((article) => ({ kind: 'article', article }) as FeedItem<A, E>),
    ...entries.map((entry) => ({ kind: 'event', entry }) as FeedItem<A, E>)
  ];
  const isFeatured = (it: FeedItem<A, E>) =>
    it.kind === 'article' ? it.article.featured : it.entry.featured && isPromoActive(it.entry, today);
  const orderOf = (it: FeedItem<A, E>) =>
    it.kind === 'article' ? it.article.featured_order : it.entry.featured_order;
  return items.sort((x, y) => {
    const fx = isFeatured(x);
    const fy = isFeatured(y);
    if (fx !== fy) return fx ? -1 : 1;
    if (fx && fy) {
      const ox = orderOf(x);
      const oy = orderOf(y);
      if (ox != null && oy != null && ox !== oy) return ox - oy;
      if (ox != null && oy == null) return -1;
      if (ox == null && oy != null) return 1;
    }
    return feedItemMs(y) - feedItemMs(x);
  });
}

/** Homepage hero = the first card of the front-page order (the top of the
 *  curated list when anything is featured; otherwise simply the newest). */
export function pickHero<A extends FeedArticleBase, E extends PromotedEntryBase>(
  items: FeedItem<A, E>[]
): FeedItem<A, E> | null {
  return items[0] ?? null;
}

/** Chip text for an article card: its first category from the ONE taxonomy
 *  (shared with calendar entries), or "News" when uncategorized — so article
 *  and event cards read the same way (Patrick, 2026-08-21). */
export function articleCategoryLabel(categories: readonly { label: string }[]): string {
  return categories[0]?.label ?? 'News';
}

const EXCERPT_MAX = 160;

/**
 * Any multi-line, possibly-marked-up text as one flat line, cut at a word
 * boundary. The `\s+` collapse is what makes it safe for single-line
 * surfaces — descriptions have been free-length since the admin field became
 * a textarea (2026-08-15), so newlines reach here routinely.
 *
 * Exported because a `<meta name="description">` needs exactly the same
 * treatment as a homepage card and for the same reason: both are one line of
 * summary, not the place to print the whole thing.
 */
export function plainSummary(text: string | null, max = EXCERPT_MAX): string | null {
  const trimmed = text?.trim();
  if (!trimmed) return null;

  const plain = trimmed
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '') // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links → text
    .replace(/^#{1,6}\s+/gm, '') // headings
    .replace(/[*_`>#|]/g, '') // emphasis/quote/table chars
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return null;
  if (plain.length <= max) return plain;

  const cut = plain.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > 0 ? lastSpace : max).trimEnd()}…`;
}

/**
 * Card summary for a promoted entry: the description flattened to plain
 * text and truncated at a word boundary. The separate `excerpt` column was
 * retired (Patrick, 2026-08-25: the two "seem to be doing the same thing")
 * and dropped 2026-08-26.
 */
export function eventCardExcerpt(entry: PromotedEntryBase): string | null {
  return plainSummary(entry.description);
}

// ── The home page's two lists (Posts Phase 5, Plans/Posts-Admin-UX.md step 7) ─────────────────────────────────────────
//
// Every post the home page could show, reduced to what places it. The Headline queue is posts placed as Headline,
// inside their show window, in featured_order (unordered last, then newest first: orderFrontPage's tie-break, so the
// headline handoff is unchanged). In Other News follows: the queued headlines until their turn, the hand-arranged
// posts, then upcoming dated posts soonest first, then news newest first (decision 7). The page is the headline plus
// up to 9 more (decision 6); when every headline has ended, the first of In Other News takes the spot (decision 5).

export type HomeList = 'headline' | 'other_news';

export interface HomePost<T> {
  item: T;
  id: number;
  placement: 'none' | HomeList;
  featuredOrder: number | null;
  otherNewsOrder: number | null;
  isDated: boolean;
  /** A dated post's first and last day ('YYYY-MM-DD'); null for a story. */
  entryDate: string | null;
  lastDay: string | null;
  promoStart: string | null;
  promoEnd: string | null;
  autoArchiveAt: string | null;
  /** The newest-first instant (published day for a story, Show from or created for a dated post). */
  sortMs: number;
}

/** The headline plus this many more. */
export const HOME_MORE = 9;

/**
 * The home page's "today" as the Date its window math expects: local midnight of a Central calendar day. Pass
 * homeDay(centralToday()), never new Date(): on a UTC server new Date() is tomorrow from 7 PM Central, so a post would
 * show (or end) a few hours early and the panel's string checks would disagree with these lists (tech-lead, step 7).
 */
export function homeDay(isoDay: string): Date {
  return parseDateOnly(isoDay);
}

/** What a post needs for the two lists, beyond the feed card. */
export interface HomeFieldsBase {
  home_placement: 'none' | HomeList;
  other_news_order: number | null;
  promo_start: string | null;
  promo_end: string | null;
  auto_archive_at: string | null;
}

/** Story cards and promoted-entry cards as HomePosts, with orderFrontPage's own sort instants. */
export function toHomePosts<A extends FeedArticleBase & HomeFieldsBase, E extends PromotedEntryBase & HomeFieldsBase>(
  articles: A[],
  entries: E[]
): HomePost<FeedItem<A, E>>[] {
  const fromArticle = (article: A): HomePost<FeedItem<A, E>> => ({
    item: { kind: 'article', article },
    id: article.id,
    placement: article.home_placement,
    featuredOrder: article.featured_order,
    otherNewsOrder: article.other_news_order,
    isDated: false,
    entryDate: null,
    lastDay: null,
    promoStart: article.promo_start,
    promoEnd: article.promo_end,
    autoArchiveAt: article.auto_archive_at,
    sortMs: feedItemMs({ kind: 'article', article })
  });
  const fromEntry = (entry: E): HomePost<FeedItem<A, E>> => ({
    item: { kind: 'event', entry },
    id: entry.id,
    placement: entry.home_placement,
    featuredOrder: entry.featured_order,
    otherNewsOrder: entry.other_news_order,
    isDated: true,
    entryDate: entry.entry_date,
    lastDay: entry.end_date ?? entry.entry_date,
    promoStart: entry.promo_start,
    promoEnd: entry.promo_end,
    autoArchiveAt: entry.auto_archive_at,
    sortMs: entryFeedMs(entry)
  });
  return [...articles.map(fromArticle), ...entries.map(fromEntry)];
}

/**
 * Is the post on the home page today? Placed, not auto-archived, after its Show from, and before its Show until; with
 * no Show until, a dated post ends after its last day (decision 19) and a story stays until newer posts push it off.
 */
export function inShowWindow(p: HomePost<unknown>, today: Date): boolean {
  if (p.placement === 'none') return false;
  if (isAutoArchivedOn(p.autoArchiveAt, today)) return false;
  const t = dayStart(today);
  if (p.promoStart && parseDateOnly(p.promoStart).getTime() > t) return false;
  if (p.promoEnd) return parseDateOnly(p.promoEnd).getTime() >= t;
  if (p.isDated && p.lastDay) return parseDateOnly(p.lastDay).getTime() >= t;
  return true;
}

/** The day a post stops showing ('YYYY-MM-DD'), or null for a story with no Show until. */
export function showUntil(p: HomePost<unknown>): string | null {
  return p.promoEnd ?? (p.isDated ? p.lastDay : null);
}

function byQueueOrder(x: HomePost<unknown>, y: HomePost<unknown>): number {
  const ox = x.featuredOrder;
  const oy = y.featuredOrder;
  if (ox != null && oy != null && ox !== oy) return ox - oy;
  if (ox != null && oy == null) return -1;
  if (ox == null && oy != null) return 1;
  return y.sortMs - x.sortMs;
}

/** The live Headline queue, in order; the first is the headline. */
export function headlineQueue<T>(posts: HomePost<T>[], today: Date): HomePost<T>[] {
  return posts.filter((p) => p.placement === 'headline' && inShowWindow(p, today)).sort(byQueueOrder);
}

/** In Other News, in order: queued headlines, arranged posts, upcoming soonest, news newest. */
export function otherNews<T>(posts: HomePost<T>[], today: Date): HomePost<T>[] {
  const queued = headlineQueue(posts, today).slice(1);
  const live = posts.filter((p) => p.placement === 'other_news' && inShowWindow(p, today));
  const arranged = live.filter((p) => p.otherNewsOrder != null).sort((x, y) => x.otherNewsOrder! - y.otherNewsOrder!);
  const rest = live.filter((p) => p.otherNewsOrder == null);
  const upcoming = rest
    .filter((p) => p.isDated)
    .sort((x, y) => (x.entryDate! < y.entryDate! ? -1 : x.entryDate! > y.entryDate! ? 1 : y.sortMs - x.sortMs));
  const news = rest.filter((p) => !p.isDated).sort((x, y) => y.sortMs - x.sortMs);
  return [...queued, ...arranged, ...upcoming, ...news];
}

/** The page: the headline (the queue's first, else the first of In Other News) and up to HOME_MORE more. */
export function composeHome<T>(posts: HomePost<T>[], today: Date): { hero: HomePost<T> | null; more: HomePost<T>[] } {
  const queue = headlineQueue(posts, today);
  const list = otherNews(posts, today);
  const hero = queue[0] ?? list[0] ?? null;
  const rest = queue[0] ? list : list.slice(1);
  return { hero, more: rest.slice(0, HOME_MORE) };
}

export type HomeState = 'showing' | 'queued' | 'beyond' | 'not-yet' | 'ended';

export interface HomePosition {
  list: HomeList;
  /** 0 = the headline spot; 1..HOME_MORE = its card in In Other News; past that it is beyond the page. Null when the
   *  post is not showing today. */
  position: number | null;
  state: HomeState;
}

/** Where each placed post is today: what the Home pill and the editor's Placement box say. */
export function homePositions<T>(posts: HomePost<T>[], today: Date): Map<number, HomePosition> {
  const out = new Map<number, HomePosition>();
  const queue = headlineQueue(posts, today);
  const list = otherNews(posts, today);
  const hero = queue[0] ?? list[0];
  const feed = queue[0] ? list : list.slice(1);
  if (hero) out.set(hero.id, { list: queue[0] ? 'headline' : 'other_news', position: 0, state: 'showing' });
  feed.forEach((p, i) => {
    if (out.has(p.id)) return;
    const n = i + 1;
    const state: HomeState = n > HOME_MORE ? 'beyond' : p.placement === 'headline' ? 'queued' : 'showing';
    out.set(p.id, { list: p.placement as HomeList, position: n, state });
  });
  const t = dayStart(today);
  for (const p of posts) {
    if (p.placement === 'none' || out.has(p.id)) continue;
    const notYet = p.promoStart != null && parseDateOnly(p.promoStart).getTime() > t;
    out.set(p.id, { list: p.placement, position: null, state: notYet ? 'not-yet' : 'ended' });
  }
  return out;
}

export interface HeadlineTurn {
  id: number;
  /** showing = the headline now; next = takes over when the one before ends; never = ends before its turn; waiting =
   *  the one before has no end date, so it waits until that one is taken off. */
  status: 'showing' | 'next' | 'never' | 'waiting';
  /** The day the queue ahead of it stops showing (its turn starts the day after); null for the first or when waiting. */
  after: string | null;
  until: string | null;
}

/** The Headline queue's handoffs, for the front page panel ("Next · takes over after Dec 20 · until Feb 21"). */
export function headlineSchedule<T>(queue: HomePost<T>[]): HeadlineTurn[] {
  const out: HeadlineTurn[] = [];
  let prevEnd: string | null = null;
  let open = false;
  queue.forEach((p, i) => {
    const until = showUntil(p);
    if (i === 0) out.push({ id: p.id, status: 'showing', after: null, until });
    else if (open) out.push({ id: p.id, status: 'waiting', after: null, until });
    else out.push({ id: p.id, status: until != null && prevEnd != null && until <= prevEnd ? 'never' : 'next', after: prevEnd, until });
    if (until == null) open = true;
    else if (prevEnd == null || until > prevEnd) prevEnd = until;
  });
  return out;
}
