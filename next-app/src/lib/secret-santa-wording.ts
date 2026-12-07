/**
 * The words of Secret Santa's two emails: the site's default, or a leader's own saved on the exchange. A plain
 * module (no server import), so the leader screen shows, as it is typed, exactly what the mailer will be handed.
 *
 * Wording may carry placeholders, filled in when the email is built, so changing the budget or a date after the
 * wording was saved still reaches the email. No versions or history (Patrick, 2026-12-07): a save overwrites, and a
 * wording equal to the default is stored as null so it keeps following the default.
 */
import { blocksToHtml, blocksToText, mapBlockText, parseBlocks } from '@/lib/email-blocks';
import { fmtDateTime, fmtDay } from '@/lib/format-date';
import { budgetLabel, type Exchange, type Party, type SantaEmailKind, type SantaWording } from '@/lib/secret-santa-shared';

export type { SantaEmailKind, SantaWording };

export const SUBJECT_MAX = 150;
export const BODY_MAX = 4000;

/** Every placeholder a leader may use, with what it becomes. {button} is the sign-in button (lib/email-blocks). */
export const PLACEHOLDERS = {
  party: 'the party and its day: “the Holiday Party on Sun, Dec 13”',
  budget: 'the gift budget: “$20–$25”',
  join_by: 'when joining closes, day and time',
  join_day: 'the day joining closes: “Wed, Dec 9”',
  reveal_day: 'the day matches come out',
  button: 'the button that opens the Secret Santa page'
} as const;

export type WordingValues = Record<Exclude<keyof typeof PLACEHOLDERS, 'button'>, string>;

const ACTION_LABEL: Record<SantaEmailKind, string> = { join: 'Join Secret Santa', ready: 'See the match' };

export function defaultWording(kind: SantaEmailKind, hasRevealDay: boolean): SantaWording {
  if (kind === 'join') {
    return {
      subject: 'Secret Santa: join by {join_day}',
      body: [
        'The scouts are doing a Secret Santa at {party}. Each scout who joins is given one other scout to buy a gift for, and brings it to the party.',
        [
          '- Gift budget: {budget}.',
          '- Join and write a wishlist by {join_by}.',
          ...(hasRevealDay ? ['- Matches come out {reveal_day}, on the Members page.'] : []),
          '- A scout signs in and joins for themself, or a parent signs in and joins for them.'
        ].join('\n'),
        '{button}',
        'Joining is optional. Only scouts who join are matched.'
      ].join('\n\n')
    };
  }
  return {
    subject: 'Your Secret Santa match is ready',
    body: [
      'Sign in to see who your scout is buying for, and their wishlist. We don’t put names in email, so the surprise stays a surprise.',
      '- Gift budget: {budget}.\n- Bring the wrapped gift to {party}.',
      '{button}'
    ].join('\n\n')
  };
}

export function wordingValues(e: Exchange, party: Party | null): WordingValues {
  const partyDay = party ? fmtDay(party.date) : null;
  return {
    party: party ? `the ${party.title}${partyDay ? ` on ${partyDay}` : ''}` : 'the party',
    budget: budgetLabel(e),
    join_by: fmtDateTime(e.joinClosesAt),
    join_day: fmtDay(e.joinClosesAt),
    reveal_day: e.revealAt ? fmtDay(e.revealAt) : 'soon'
  };
}

const TOKEN = /\{([a-z_]+)\}/g;

export function fillWording(text: string, values: WordingValues): string {
  return text.replace(TOKEN, (whole, name: string) => (name in values ? values[name as keyof WordingValues] : whole));
}

export function unknownPlaceholders(text: string): string[] {
  return [...new Set([...text.matchAll(TOKEN)].filter((m) => !(m[1] in PLACEHOLDERS)).map((m) => m[0]))];
}

/** What is wrong with a wording, in words, or null. The server asks the same question before saving. */
export function wordingProblem(w: SantaWording): string | null {
  if (!w.subject.trim()) return 'The subject is empty.';
  if (!w.body.trim()) return 'The message is empty.';
  if (w.subject.trim().length > SUBJECT_MAX) return `The subject is too long (${SUBJECT_MAX} characters at most).`;
  if (w.body.trim().length > BODY_MAX) return `The message is too long (${BODY_MAX} characters at most).`;
  if (w.subject.includes('{button}')) return 'The button goes in the message, not the subject.';
  const unknown = unknownPlaceholders(`${w.subject}\n${w.body}`);
  if (unknown.length) return `The site doesn’t know ${unknown.join(', ')}. Fix or remove ${unknown.length === 1 ? 'it' : 'them'}.`;
  return null;
}

/** Line endings evened out and ends trimmed: how a wording is compared and stored. */
export function cleanWording(w: SantaWording): SantaWording {
  // A NUL character can't be stored (Postgres refuses it), so it is dropped rather than faulting the save.
  const noNul = (t: string) => t.replace(/\u0000/g, '');
  return { subject: noNul(w.subject).replace(/\s+/g, ' ').trim(), body: noNul(w.body).replace(/\r\n?/g, '\n').trim() };
}

export function sameWording(a: SantaWording, b: SantaWording): boolean {
  const x = cleanWording(a);
  const y = cleanWording(b);
  return x.subject === y.subject && x.body === y.body;
}

/** One email, built: the saved wording when there is one, else the default. */
export function santaMessage(kind: SantaEmailKind, saved: SantaWording | null, e: Exchange, party: Party | null, url: string): { subject: string; html: string; text: string } {
  const w = saved ?? defaultWording(kind, e.revealAt != null);
  const values = wordingValues(e, party);
  const subject = fillWording(cleanWording(w).subject, values);
  // Layout first, then the values: a party title can't turn into a list or a new paragraph.
  const blocks = mapBlockText(parseBlocks(cleanWording(w).body), (t) => fillWording(t, values));
  const action = { url, label: ACTION_LABEL[kind] };
  return { subject, html: blocksToHtml(subject, blocks, action), text: blocksToText(subject, blocks, action) };
}
