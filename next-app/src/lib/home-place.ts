import { HOME_MORE, type HomePosition } from '@/lib/feed-logic';

/**
 * How a post's place on the home page reads (Posts Phase 5, Plans/Completed/Posts-Admin-UX.md step 7): the Posts list's Home
 * pill and the editor's read-only Placement line both say it from feed-logic's homePositions(). Plain module.
 */
export type HomePillTone = 'info' | 'closed';

export interface HomePillView {
  text: string;
  label: string;
  tone: HomePillTone;
}

/**
 * The Home pill: navy while the post is on the page, grey when it is placed but not showing. A story past the page
 * gets no pill: every story is in the feed (decision 6), so "in the feed, not on the page" is the normal state of an
 * older story, not news worth a pill on every row.
 */
export function homePill(pos: HomePosition | undefined, isDated: boolean): HomePillView | null {
  if (!pos) return null;
  if (pos.state === 'showing' && pos.position === 0) {
    return { text: 'Headline', label: 'The headline on the home page today', tone: 'info' };
  }
  if (pos.state === 'queued') {
    return { text: 'Queued', label: `In the Headline queue: card ${pos.position} in In Other News until its turn`, tone: 'info' };
  }
  if (pos.state === 'showing') {
    return { text: `Other news ${pos.position}`, label: `Card ${pos.position} of ${HOME_MORE} in In Other News today`, tone: 'info' };
  }
  if (pos.state === 'beyond') {
    return isDated
      ? { text: 'Other news', label: `In In Other News, past the ${HOME_MORE} cards that fit today`, tone: 'closed' }
      : null;
  }
  if (pos.state === 'not-yet') {
    return { text: pos.list === 'headline' ? 'Headline' : 'Other news', label: 'On the home page from its Show from date', tone: 'closed' };
  }
  return { text: 'Ended', label: 'Placed on the home page, but its Show until (or last day) has passed', tone: 'closed' };
}

/** The editor's Placement line: where the saved post stands today. */
export function homePlaceSentence(pos: HomePosition | undefined, isDated: boolean): string {
  if (!pos) return isDated ? 'Not on the home page.' : 'In the news feed, behind newer stories.';
  switch (pos.state) {
    case 'showing':
      return pos.position === 0 ? 'The headline on the home page today.' : `Card ${pos.position} of ${HOME_MORE} in In Other News today.`;
    case 'queued':
      return `In the Headline queue: card ${pos.position} in In Other News until its turn.`;
    case 'beyond':
      return `In In Other News, past the ${HOME_MORE} cards that fit today: newer posts are ahead of it.`;
    case 'not-yet':
      return 'Placed; it shows from its Show from date.';
    case 'ended':
      return 'Placed, but its Show until (or last day) has passed, so it isn’t showing.';
  }
}
