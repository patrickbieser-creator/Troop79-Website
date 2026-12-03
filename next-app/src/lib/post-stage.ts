/**
 * A post's stage and its Posts-list tab (Plans/Completed/Posts.md, "Stage isn't stored. It's derived from the layers that are
 * on"). Pure. The stage is what the Stage chip says; the tab is where the row lives. Archived wins over everything,
 * then a proposal, then a draft; a story is News; a dated post is Upcoming / Signups open / Happening / Past by its
 * days. (Recap arrives with Phase 4c's recap link.)
 */
export interface StageInput {
  isDated: boolean;
  status: 'pending' | 'draft' | 'published';
  archivedAt: string | null;
  /** 'YYYY-MM-DD'. For a story, its publish day. */
  entryDate: string;
  endDate: string | null;
  /** A signup that is open for families right now. */
  signupOpen: boolean;
}

export type StageKey = 'archived' | 'proposed' | 'draft' | 'news' | 'open' | 'upcoming' | 'happening' | 'past';
export type PostTab = 'drafts' | 'proposed' | 'news' | 'upcoming' | 'past' | 'archived';

const LABEL: Record<StageKey, string> = {
  archived: 'Archived',
  proposed: 'Proposed',
  draft: 'Draft',
  news: 'News',
  open: 'Signups open',
  upcoming: 'Upcoming',
  happening: 'Happening',
  past: 'Past'
};

function key(p: StageInput, today: string): StageKey {
  if (p.archivedAt) return 'archived';
  if (p.status === 'pending') return 'proposed';
  if (p.status === 'draft') return 'draft';
  if (!p.isDated) return 'news';
  if (p.entryDate > today) return p.signupOpen ? 'open' : 'upcoming';
  if ((p.endDate ?? p.entryDate) >= today) return 'happening';
  return 'past';
}

export function postStage(p: StageInput, today: string): { key: StageKey; label: string } {
  const k = key(p, today);
  return { key: k, label: LABEL[k] };
}

export function postTab(p: StageInput, today: string): PostTab {
  const k = key(p, today);
  if (k === 'archived') return 'archived';
  if (k === 'proposed') return 'proposed';
  if (k === 'draft') return 'drafts';
  if (k === 'news') return 'news';
  return k === 'past' ? 'past' : 'upcoming';
}
