import { formatTimeOfDay } from '@/lib/calendar-shared';

/**
 * What a new agenda starts with (Plans/Completed/Posts-Admin-UX.md step 6, decision 10). A troop meeting gets the troop's
 * standing time and place; a committee or PLC meeting (Leadership / Planning) takes its own post's time and place,
 * never the troop's Sunday defaults.
 */
export interface AgendaDefaults {
  time_range: string | null;
  location: string | null;
  location_address: string | null;
}

export const TROOP_MEETING_DEFAULTS: AgendaDefaults = {
  time_range: '4:00 – 5:30 PM',
  location: 'Northwoods',
  location_address: '1572 E Capitol Drive, Milwaukee, WI'
};

export function agendaDefaults(post: {
  isTroopMeeting: boolean;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
}): AgendaDefaults {
  if (post.isTroopMeeting) return { ...TROOP_MEETING_DEFAULTS, location: post.location ?? TROOP_MEETING_DEFAULTS.location };
  const start = post.startTime ? formatTimeOfDay(post.startTime) : null;
  const end = post.endTime ? formatTimeOfDay(post.endTime) : null;
  return {
    time_range: start && end ? `${start} – ${end}` : start,
    location: post.location,
    location_address: null
  };
}
