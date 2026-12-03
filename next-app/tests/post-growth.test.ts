import { describe, it, expect } from 'vitest';
import { postGrowth, growthSteps, type GrowthInput } from '../src/lib/post-growth';

/** The editor's growth strip: the right steps and next-step button at every stage (Posts admin UX step 5, decisions 13–14). */
const base: GrowthInput = {
  isDated: true,
  status: 'published',
  archived: false,
  entryDate: '2027-01-15',
  endDate: '2027-01-17',
  signupStatus: null,
  kind: 'trip',
  hasAgenda: false,
  isMeeting: false,
  recapId: null,
  today: '2026-12-02'
};
const label = (g: ReturnType<typeof postGrowth>) => g.steps[g.current];

describe('growthSteps', () => {
  it('Trip_LeadsThroughSignupsToTheRecap', () => {
    expect(growthSteps('trip', false)).toEqual(['Story', 'Dated', 'Signups open', 'Happened', 'Recap']);
  });

  it('TroopMeeting_LeadsThroughItsAgenda_AndHasNoRecap', () => {
    expect(growthSteps('agenda', true)).toEqual(['Story', 'Dated', 'Agenda', 'Happened']);
  });

  it('Announcement_HasNoSignupStep', () => {
    expect(growthSteps('plain', false)).toEqual(['Story', 'Dated', 'Happened', 'Recap']);
  });
});

describe('postGrowth', () => {
  it('Proposal_ShowsTheStrip_PointingAtApprove', () => {
    const g = postGrowth({ ...base, isDated: false, status: 'pending' });
    expect([label(g), g.action, /Approve & publish/.test(g.sentence)]).toEqual(['Story', null, true]);
  });

  it('Story_IsOnStory_AndOffersAddADate', () => {
    expect(postGrowth({ ...base, isDated: false })).toMatchObject({ current: 0, action: 'add-date', actionLabel: '+ Add a date' });
  });

  it('DatedTrip_WithoutSignup_OffersEnableASignup', () => {
    expect(postGrowth(base)).toMatchObject({ current: 1, action: 'enable-signup' });
  });

  it('OpenSignup_IsOnSignupsOpen_AndOffersTheRoster', () => {
    const g = postGrowth({ ...base, signupStatus: 'open' });
    expect([label(g), g.action, g.sentence.includes('Jan 15, 2027')]).toEqual(['Signups open', 'open-roster', true]);
  });

  it('ClosedSignup_SaysSo', () => {
    expect(postGrowth({ ...base, signupStatus: 'closed' }).sentence).toMatch(/^Signups are closed/);
  });

  it('DatedAnnouncement_DoesNotAskForASignup', () => {
    expect(postGrowth({ ...base, kind: 'plain' })).toMatchObject({ current: 1, action: null });
  });

  it('MeetingWithoutAnAgenda_OffersToAddIt', () => {
    expect(postGrowth({ ...base, kind: 'agenda', isMeeting: true })).toMatchObject({ current: 1, action: 'open-agenda', actionLabel: '+ Add the agenda' });
  });

  it('MeetingWithAnAgenda_IsOnAgenda_AndOpensIt', () => {
    const g = postGrowth({ ...base, kind: 'agenda', isMeeting: true, hasAgenda: true });
    expect([label(g), g.actionLabel]).toEqual(['Agenda', 'Open the agenda']);
  });

  it('HappeningNow_OffersRollCall', () => {
    const g = postGrowth({ ...base, entryDate: '2026-12-01', endDate: '2026-12-03', signupStatus: 'closed' });
    expect([g.action, g.sentence.startsWith('Happening now')]).toEqual(['open-roll-call', true]);
  });

  it('PastTrip_OffersWriteTheRecap', () => {
    const g = postGrowth({ ...base, entryDate: '2026-11-01', endDate: null });
    expect([label(g), g.action]).toEqual(['Happened', 'write-recap']);
  });

  it('PastTroopMeeting_OffersRollCall_NotARecap', () => {
    expect(postGrowth({ ...base, kind: 'agenda', entryDate: '2026-11-01', endDate: null, isMeeting: true })).toMatchObject({ action: 'open-roll-call' });
  });

  it('PastCommitteeMeeting_OffersTheRecap', () => {
    expect(postGrowth({ ...base, kind: 'agenda', entryDate: '2026-11-01', endDate: null })).toMatchObject({ action: 'write-recap' });
  });

  it('ArchivedWithARecap_OffersToOpenIt', () => {
    const g = postGrowth({ ...base, archived: true, recapId: 9 });
    expect([label(g), g.action]).toEqual(['Recap', 'open-recap']);
  });

  it('ArchivedWithoutARecap_HasNoButton', () => {
    expect(postGrowth({ ...base, archived: true }).action).toBeNull();
  });

  it('Draft_SaysPublishPutsItOnTheSite', () => {
    expect(postGrowth({ ...base, status: 'draft' }).sentence).toMatch(/Publish puts it on the site/);
  });
});
