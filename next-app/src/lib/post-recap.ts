/**
 * Posts 4c (Plans/Completed/Posts.md decision 8): the recap fork, and Clone's title suggestion (decision 18). Pure.
 *
 * "Write the recap…" offers (a) archive this promo and start a recap from a copy, or (b) archive only. The archived
 * original keeps its date, signups, money, attendance and URL; the recap is a new undated draft with recap_of set.
 * Troop meetings have no recap (their next step is roll call; Plans/Completed/Posts-Admin-UX.md decision 14).
 */

const YEAR = /\b(19|20)\d{2}\b/g;

/** "HAT 2027" → "HAT 2028" (the last year in the title). No year: unchanged, or "Winter Camp (copy)" with markCopy (a
 *  story; a dated copy is told apart by its date, and weekly meetings keep their name). An editable suggestion. */
export function suggestCloneTitle(title: string, o: { markCopy?: boolean } = {}): string {
  const matches = [...title.matchAll(YEAR)];
  const last = matches.at(-1);
  if (!last || last.index === undefined) return o.markCopy ? `${title} (copy)` : title;
  const next = String(Number(last[0]) + 1);
  return title.slice(0, last.index) + next + title.slice(last.index + last[0].length);
}

/** "HAT 2027" → "HAT 2027 Recap"; a title that already ends in "recap" is kept. */
export function recapTitle(title: string): string {
  return /\brecap\s*$/i.test(title) ? title : `${title} Recap`;
}

export interface RecapInput {
  isDated: boolean;
  /** 'YYYY-MM-DD': the post's last day (end date, else its date). */
  lastDay: string;
  today: string;
  /** The post's category is the troop-meeting one. */
  isMeeting: boolean;
  hasRecap: boolean;
  archived: boolean;
}

/** Why "Write the recap" can't run, or null. `copy` = (a) archive + start a recap; `archive` = (b) archive only. */
export function recapRefusal(p: RecapInput, mode: 'copy' | 'archive'): string | null {
  if (!p.isDated) return 'Only a dated post has a recap.';
  if (p.archived) return 'This post is already archived.';
  if (p.isMeeting) return 'A troop meeting has no recap: take roll call instead.';
  if (p.lastDay >= p.today) return 'A recap can be written after its last day.';
  if (mode === 'copy' && p.hasRecap) return 'This post already has a recap.';
  return null;
}
