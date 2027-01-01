import { loadAllCalendarEntries } from '@/lib/calendar';
import { buildCalendar, type IcsEvent } from '@/lib/ics';
import { spellOutLinks } from '@/lib/article-body/excerpt-text';
import { siteUrl } from '@/lib/site-url';
import { postPath } from '@/lib/post-paths';

// Regenerate at most every 30 minutes — plenty fresh for a troop calendar,
// and matches the interval Google/Outlook themselves poll subscribed feeds at.
export const revalidate = 1800;

export async function GET() {
  const base = siteUrl();
  let uidHost = 'troop79.local';
  try {
    uidHost = new URL(base).hostname;
  } catch {
    // keep fallback — NEXT_PUBLIC_SITE_URL is malformed or unset
  }

  const entries = await loadAllCalendarEntries();
  const events: IcsEvent[] = entries.map((e) => ({
    uid: `calendar-entry-${e.id}@${uidHost}`,
    startDate: e.entry_date,
    endDate: e.end_date,
    startTime: e.start_time,
    endTime: e.end_time,
    summary: e.title,
    description: spellOutLinks(e.description),
    location: e.location,
    // The event's own page — carries the signup when one exists. Replaces the
    // retired article link (Event→News promotion; OMG made the same swap).
    url: e.hasSignup ? `${base}${postPath(e.slug)}` : null
  }));

  const body = buildCalendar({
    calendarName: 'Troop 79 Bugle Calendar',
    timeZoneId: 'America/Chicago',
    events
  });

  return new Response(body, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="troop79-calendar.ics"',
      'Cache-Control': 'public, max-age=1800'
    }
  });
}
