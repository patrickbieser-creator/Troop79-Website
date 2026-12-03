import { slugify } from '@/lib/slugify';

/**
 * The one post editor's form (Plans/Posts-Admin-UX.md step 5, Posts Phase 4e): what the form sends, read back into
 * typed fields, and the rules a save must pass before it writes. Pure, so the client marks problems in place with the
 * same words the server refuses with. The server action is `savePost` in admin/(workspace)/posts/actions.ts.
 */

/** Home page placement, as the form offers it. A story is either a headline or in the feed (decision 6: a published
 *  story is in the feed by itself); a dated post can also stay off the home page. Stored as home_placement (step 7);
 *  the legacy featured / show_on_homepage pair follows it by trigger until the contract. */
export type HomePlacement = 'none' | 'other' | 'headline';

export interface PostFormFields {
  title: string;
  /** A hand-typed web address, normalized by the server (lib/article-slug); blank follows the title until first
   *  publish. */
  slug: string;
  /** The summary: inline markdown, for cards and search results. */
  summary: string;
  body: string;
  category: string;
  heroMediaId: number | null;
  showHero: boolean;
  /** Blank keeps the current byline (or the session's name on create). */
  authorName: string;
  /** 'leader' | 'scout'; blank keeps the current one. */
  authorRole: string;
  /** 'YYYY-MM-DD'; blank leaves the publish instant alone. */
  publishedOn: string;
  autoArchiveAt: string | null;
  isDated: boolean;
  entryDate: string;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  dayNote: string | null;
  location: string | null;
  onCalendar: boolean;
  home: HomePlacement;
  promoStart: string | null;
  promoEnd: string | null;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^\d{2}:\d{2}(:\d{2})?$/;
const str = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const orNull = (s: string) => (s === '' ? null : s);

export function parsePostForm(fd: FormData): PostFormFields {
  const hero = str(fd, 'hero_media_id');
  const home = str(fd, 'home');
  const isDated = str(fd, 'is_dated') === '1';
  return {
    title: str(fd, 'title'),
    slug: str(fd, 'slug'),
    summary: str(fd, 'summary'),
    body: String(fd.get('body') ?? ''),
    category: str(fd, 'category'),
    heroMediaId: hero ? Number(hero) : null,
    showHero: str(fd, 'show_hero') !== '0',
    authorName: str(fd, 'author_name'),
    authorRole: str(fd, 'author_role'),
    publishedOn: str(fd, 'published_on'),
    autoArchiveAt: orNull(str(fd, 'auto_archive_at')),
    isDated,
    entryDate: str(fd, 'entry_date'),
    endDate: isDated ? orNull(str(fd, 'end_date')) : null,
    startTime: isDated ? orNull(str(fd, 'start_time')) : null,
    endTime: isDated ? orNull(str(fd, 'end_time')) : null,
    dayNote: isDated ? orNull(str(fd, 'day_note')) : null,
    location: isDated ? orNull(str(fd, 'location')) : null,
    onCalendar: isDated && str(fd, 'on_calendar') !== '0',
    home: home === 'headline' || home === 'other' ? home : 'none',
    promoStart: orNull(str(fd, 'promo_start')),
    promoEnd: orNull(str(fd, 'promo_end'))
  };
}

/** The field a problem belongs to, so the form can outline it and move focus there. */
export type PostField = 'title' | 'category' | 'entryDate' | 'endDate' | 'startTime' | 'endTime' | 'promoEnd';

export interface PostProblem {
  field: PostField;
  message: string;
}

/** Every reason the save can't go ahead yet, in form order, worded for "Can't save yet: …". Empty means it may write. */
export function postFormProblems(f: PostFormFields): PostProblem[] {
  const out: PostProblem[] = [];
  if (!f.title) out.push({ field: 'title', message: 'the post needs a title' });
  if (f.isDated) {
    // A dated post picks its category: it decides the calendar color and which tabs open (the old entry form's rule).
    if (!f.category) out.push({ field: 'category', message: 'pick a category' });
    if (!ISO_DAY.test(f.entryDate)) out.push({ field: 'entryDate', message: 'pick the date' });
    else if (f.endDate && (!ISO_DAY.test(f.endDate) || f.endDate < f.entryDate))
      out.push({ field: 'endDate', message: 'the last day is before the first day' });
    if (f.startTime && !HHMM.test(f.startTime)) out.push({ field: 'startTime', message: 'the start time looks wrong' });
    if (f.endTime && !HHMM.test(f.endTime)) out.push({ field: 'endTime', message: 'the end time looks wrong' });
  }
  // Show from / until are on screen only for a post on the home page (every story is); a hidden stale window never
  // blocks Save.
  if ((!f.isDated || f.home !== 'none') && f.promoStart && f.promoEnd && f.promoEnd < f.promoStart)
    out.push({ field: 'promoEnd', message: 'Show until is before Show from' });
  return out;
}

/** Placement → the legacy two columns, as the home_placement trigger mirrors them (the parity test's oracle; it goes
 *  with the columns at the contract). A story has no "off the home page": not a headline means in the feed. */
export function placementColumns(home: HomePlacement, isDated: boolean): { featured: boolean; show_on_homepage: boolean } {
  if (!isDated) return { featured: home === 'headline', show_on_homepage: false };
  return { featured: home === 'headline', show_on_homepage: home !== 'none' };
}

/** The form's placement → home_placement (step 7). A story can't be off the home page: not a headline is the feed. */
export function storedPlacement(home: HomePlacement, isDated: boolean): 'none' | 'headline' | 'other_news' {
  if (home === 'headline') return 'headline';
  return home === 'other' || !isDated ? 'other_news' : 'none';
}

/** home_placement → the form's placement. */
export function placementOf(row: { is_dated: boolean; home_placement: 'none' | 'headline' | 'other_news' }): HomePlacement {
  if (row.home_placement === 'headline') return 'headline';
  return row.home_placement === 'other_news' || !row.is_dated ? 'other' : 'none';
}

/** True when a slug is the one the title would make (with a small collision number, -2 … -99): such a slug follows a
 *  retitled draft. A slug typed by hand, imported, or made by the meeting rule (a date suffix) is kept (QA, step 5). */
export function slugFollowsTitle(slug: string, title: string): boolean {
  const base = slugify(title) || 'post';
  if (slug === base) return true;
  if (!slug.startsWith(`${base}-`)) return false;
  return /^\d{1,2}$/.test(slug.slice(base.length + 1));
}
