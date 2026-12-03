/**
 * Calendar-entry columns a Clone never copies (calendar/actions.ts cloneCalendarEntry; tests/calendar-clone.test.ts
 * mirrors the same SQL). A plain module, not the 'use server' actions file, so the test can import the same list.
 *
 * id / created_at / updated_at belong to the row. A clone is a new post (Plans/Completed/Posts.md decision 8): the database
 * gives it its own slug, stamps published_at when it is published, and it is never born archived.
 */
export const CLONE_DROPPED_ENTRY_COLUMNS = [
  'id',
  'created_at',
  'updated_at',
  'slug',
  'published_at',
  'archived_at',
  'archived_by',
  // A copy is never anyone's recap (Posts 4c): the recap link belongs to the post that was written as the recap.
  'recap_of',
  // A copy keeps the original's list (Headline / In Other News) but takes no place in its order: two posts can't hold
  // one queue slot (step 7). It joins at its date position when published.
  'featured_order',
  'other_news_order'
] as const;
