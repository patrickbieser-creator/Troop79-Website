import { fmtDate } from '@/lib/format-date';

/**
 * The editor's growth strip (Plans/Completed/Posts-Admin-UX.md, design §1, decisions 13 and 14): where a post is, one sentence,
 * and the one button for its next step. Pure; the strip renders what this returns. The steps adapt to the kind of
 * post: a trip leads to signup → roster → roll call → recap; a troop or committee meeting leads to its agenda → roll
 * call; a dated post that will never take a signup (an announcement) doesn't ask for one. A proposal shows the strip
 * too, pointing at Approve & publish.
 */
/** The strip's "+ Add a date" asks the Post tab's form to open its date fields (no page change, saved with Save). */
export const ADD_DATE_EVENT = 'post:add-date';

export type GrowthAction =
  | 'add-date'
  | 'enable-signup'
  | 'open-signup'
  | 'open-roster'
  | 'open-agenda'
  | 'write-recap'
  | 'open-roll-call'
  | 'open-recap'
  | null;

/** What the post's category makes of it (lib/calendar-categories templates). */
export type GrowthKind = 'trip' | 'agenda' | 'plain';

export interface GrowthInput {
  isDated: boolean;
  status: 'pending' | 'draft' | 'published';
  archived: boolean;
  /** 'YYYY-MM-DD' first and last day; ignored for a story. */
  entryDate: string;
  endDate: string | null;
  signupStatus: string | null;
  /** trip = activity template (signups), agenda = meeting template (an agenda), plain = announcement. */
  kind: GrowthKind;
  /** The agenda exists (agenda kind only). */
  hasAgenda: boolean;
  /** The troop-meeting category: no recap (B6). */
  isMeeting: boolean;
  recapId: number | null;
  today: string;
}

export interface Growth {
  /** The step labels for this kind of post, in order. */
  steps: string[];
  /** Index into steps of the current step; every earlier step is done. */
  current: number;
  sentence: string;
  action: GrowthAction;
  actionLabel: string | null;
}

export function growthSteps(kind: GrowthKind, isMeeting: boolean): string[] {
  const middle = kind === 'trip' ? ['Signups open'] : kind === 'agenda' ? ['Agenda'] : [];
  return ['Story', 'Dated', ...middle, 'Happened', ...(isMeeting ? [] : ['Recap'])];
}

export function postGrowth(p: GrowthInput): Growth {
  const steps = growthSteps(p.kind, p.isMeeting);
  const at = (label: string) => steps.indexOf(label);
  const g = (label: string, sentence: string, action: GrowthAction = null, actionLabel: string | null = null): Growth => ({
    steps,
    current: at(label) >= 0 ? at(label) : steps.length - 1,
    sentence,
    action,
    actionLabel
  });

  if (p.status === 'pending') {
    return g('Story', 'A proposal. Approve & publish puts it on the site; after that it can take a date.');
  }
  const draft = p.status === 'draft' ? ' It’s a draft: Publish puts it on the site.' : '';
  if (p.archived) {
    return p.recapId != null
      ? g('Recap', 'Archived as the record and next year’s template. The recap is its own post.', 'open-recap', 'Open the recap')
      : g('Recap', 'Archived as the record and next year’s template.');
  }
  if (!p.isDated) {
    return g(
      'Story',
      `News until it has a date. A date puts it on the calendar and opens Signup, Agenda and Roll Call.${draft}`,
      'add-date',
      '+ Add a date'
    );
  }

  const last = p.endDate ?? p.entryDate;
  if (last < p.today) {
    if (p.isMeeting) return g('Happened', 'The meeting is over. Take roll call if you haven’t.', 'open-roll-call', 'Open Roll Call');
    return g('Happened', 'It’s over. Take roll call, then write the recap.', 'write-recap', 'Write the recap…');
  }
  if (p.entryDate <= p.today) {
    return g('Happened', `Happening now. Take roll call as people arrive.${draft}`, 'open-roll-call', 'Open Roll Call');
  }

  const when = `Roll Call opens ${fmtDate(p.entryDate)}`;
  if (p.kind === 'agenda') {
    return p.hasAgenda
      ? g('Agenda', `The agenda is ready. ${when}.${draft}`, 'open-agenda', 'Open the agenda')
      : g('Dated', `On the calendar. Add the agenda when you start planning the meeting.${draft}`, 'open-agenda', '+ Add the agenda');
  }
  if (p.kind === 'plain') {
    return g('Dated', `On the calendar.${p.isMeeting ? '' : ` The recap comes after ${fmtDate(last)}.`}${draft}`);
  }
  if (p.signupStatus === 'open') {
    return g('Signups open', `Signups are open. ${when}; the recap after ${fmtDate(last)}.${draft}`, 'open-roster', 'Open the roster');
  }
  if (p.signupStatus === 'closed') {
    return g('Signups open', `Signups are closed. ${when}.${draft}`, 'open-roster', 'Open the roster');
  }
  if (p.signupStatus) {
    return g('Signups open', `The signup is ${p.signupStatus}.${draft}`, 'open-signup', 'Open the signup');
  }
  return g('Dated', `Dated. Open a signup when families can start committing.${draft}`, 'enable-signup', 'Enable a signup');
}
