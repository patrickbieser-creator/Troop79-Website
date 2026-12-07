/**
 * Secret Santa: the types and small rules both the server and the browser read (Plans/Secret-Santa.md).
 * A plain module on purpose: a constant exported from a 'use client' file reaches server code as a reference.
 */

export type SantaEmailKind = 'join' | 'ready';

/** A leader's own words for one email (lib/secret-santa-wording). */
export interface SantaWording {
  /** Also the email's heading. */
  subject: string;
  body: string;
}

export type ExchangeStatus = 'draft' | 'open' | 'drawn' | 'revealed' | 'closed';
export type ParticipantStatus = 'active' | 'withdrawn' | 'dropped';

export interface Exchange {
  id: number;
  name: string;
  /** The party post: the date and place shown to families come from it. */
  postId: number | null;
  budgetMinCents: number;
  budgetMaxCents: number;
  /** An instant. Families may join and withdraw before it. */
  joinClosesAt: string;
  /** The day families are told matches come out. The reveal itself is a leader's action. */
  revealAt: string | null;
  status: ExchangeStatus;
  drawnAt: string | null;
  revealedAt: string | null;
  /** A leader's own words for each email; null = the site's default wording. */
  wording: Record<SantaEmailKind, SantaWording | null>;
}

export interface Party {
  title: string;
  /** 'YYYY-MM-DD': a calendar day, never an instant. */
  date: string;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  slug: string | null;
}

export const WISHLIST_MAX = 1000;
export const AVOID_MAX = 300;
/** A break-glass reason has to say something. */
export const REASON_MIN = 5;

const dollars = (cents: number) => (cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`);

/** "$20–$25", or "$20" when both ends are the same. */
export function budgetLabel(e: Pick<Exchange, 'budgetMinCents' | 'budgetMaxCents'>): string {
  return e.budgetMinCents === e.budgetMaxCents ? dollars(e.budgetMinCents) : `${dollars(e.budgetMinCents)}–${dollars(e.budgetMaxCents)}`;
}

/** Families may join or withdraw: joining is open and the close time has not passed. */
export function joinIsOpen(e: Pick<Exchange, 'status' | 'joinClosesAt'>, now: Date): boolean {
  return e.status === 'open' && now.getTime() < new Date(e.joinClosesAt).getTime();
}

/** A scout taking part may keep editing their wishlist until the exchange closes: the giver sees the latest. */
export function wishlistIsEditable(e: Pick<Exchange, 'status'>): boolean {
  return e.status === 'open' || e.status === 'drawn' || e.status === 'revealed';
}

/** Matches are visible to the family only after a leader reveals them. */
export function matchesAreOut(e: Pick<Exchange, 'status'>): boolean {
  return e.status === 'revealed';
}

/** A leader may still change who is taking part, or the exclusions, until matches are revealed. */
export function rosterIsOpen(e: Pick<Exchange, 'status'>): boolean {
  return e.status === 'draft' || e.status === 'open' || e.status === 'drawn';
}

export const STATUS_LABEL: Record<ExchangeStatus, string> = {
  draft: 'Not open yet',
  open: 'Joining is open',
  drawn: 'Drawn, not revealed',
  revealed: 'Matches revealed',
  closed: 'Closed'
};

/** Text a family typed: trimmed, line endings evened out, cut to the column's limit. */
export function cleanText(value: unknown, max: number): string {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max);
}
