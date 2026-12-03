import { describe, it, expect } from 'vitest';
import { agendaDefaults, TROOP_MEETING_DEFAULTS } from '../src/lib/agenda-defaults';

/** A new agenda's time and place (Posts admin UX step 6): troop meetings get the troop's, committee meetings their own. */
describe('agendaDefaults', () => {
  it('TroopMeeting_GetsTheTroopsStandingTimeAndPlace', () => {
    expect(agendaDefaults({ isTroopMeeting: true, startTime: null, endTime: null, location: null })).toEqual(TROOP_MEETING_DEFAULTS);
  });

  it('CommitteeMeeting_TakesItsPostsTimeAndPlace', () => {
    expect(agendaDefaults({ isTroopMeeting: false, startTime: '19:00:00', endTime: '20:30:00', location: 'Library' })).toEqual({
      time_range: '7:00 PM – 8:30 PM',
      location: 'Library',
      location_address: null
    });
  });

  it('CommitteeMeeting_WithNoTimes_LeavesThemBlank', () => {
    expect(agendaDefaults({ isTroopMeeting: false, startTime: null, endTime: null, location: null })).toEqual({
      time_range: null,
      location: null,
      location_address: null
    });
  });
});
