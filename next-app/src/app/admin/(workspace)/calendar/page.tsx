import { redirect } from 'next/navigation';
import { postsListUrlFromCalendar } from '@/lib/posts-list-url';

/**
 * Admin › Calendar's list moved into the one Posts list (Plans/Posts.md, Phase 4a). Bookmarks and pinned shortcuts
 * land on the matching tab with their search, category and ?new=1 kept. The entry workbench (/admin/calendar/[id])
 * is unchanged. calendar-editor.tsx stays for the pieces the Posts list reuses (the Add Event form).
 */
export default async function CalendarListRedirect({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(postsListUrlFromCalendar(await searchParams));
}
