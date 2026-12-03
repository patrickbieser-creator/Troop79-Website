/**
 * Admin calendar list — pure row helpers (Patrick, 2026-08-24: "Merge 'roll
 * call and agendas' into 'calendar' … All events must fit onto one line").
 *
 * The list absorbed the Roll Call work list, so every row now carries the
 * state of each layer as a single-letter pill and the date/author/location
 * cells compress to one line with the rest on hover. The rules live here so
 * they are tested without rendering; the editor only lays them out.
 */

import { adminPostHref } from '@/lib/post-paths';
import type { HomePosition } from '@/lib/feed-logic';
import { homePill } from '@/lib/home-place';
import { fmtDate, fmtDateFull, fmtRange } from '@/lib/format-date';
import { formatTimeOfDay } from '@/lib/calendar-shared';

/** "Patrick Bieser" → "PBieser"; "Maya Sankpal-Tatera" → "MSankpal-Tatera";
 *  "John Q. Public" → "JPublic"; a single word passes through; blank → "—". */
export function authorInitials(name: string | null | undefined): string {
  const t = (name ?? '').trim();
  if (!t) return '—';
  const parts = t.split(/\s+/);
  if (parts.length === 1) return t;
  return `${parts[0][0].toUpperCase()}${parts[parts.length - 1]}`;
}

/** First `max` characters plus an ellipsis; untouched when it already fits. */
export function truncate(s: string | null | undefined, max: number): string {
  const t = (s ?? '').trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max).trimEnd()}…`;
}

/** One-line date: 'Aug 30, 2026' for a day; 'Oct 9–11' / 'Jul 30 – Aug 2' for
 *  a span (the year is dropped on a same-year span — Patrick, 2026-08-24). */
export function dateLabel(entryDate: string, endDate: string | null | undefined): string {
  if (!endDate || endDate === entryDate) return fmtDate(entryDate);
  const range = fmtRange(entryDate, endDate);
  return entryDate.slice(0, 4) === endDate.slice(0, 4) ? range.replace(/,\s*\d{4}$/, '') : range;
}

/** What the date cell's hover carries: weekday, the time range, the day note. */
export function dateHover(row: {
  entry_date: string;
  end_date?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  day_note?: string | null;
}): string {
  const parts = [fmtDateFull(row.entry_date)];
  if (row.end_date && row.end_date !== row.entry_date) parts.push(`through ${fmtDateFull(row.end_date)}`);
  if (row.start_time) {
    parts.push(
      row.end_time
        ? `${formatTimeOfDay(row.start_time)} – ${formatTimeOfDay(row.end_time)}`
        : formatTimeOfDay(row.start_time)
    );
  }
  if (row.day_note) parts.push(row.day_note);
  return parts.join(' · ');
}

export type PillTone = 'live' | 'draft' | 'closed' | 'info';

/** The seven feature slots (Plans/Completed/Posts-Admin-UX.md, step 4), in column order. */
export type PillSlot = 'home' | 'calendar' | 'signup' | 'agenda' | 'money' | 'rollcall' | 'recap';

export interface StatusPill {
  slot: PillSlot;
  /** The word on the pill ("Signup", "Roll call 24"). */
  text: string;
  /** The hover text: the full wording, plus detail. */
  label: string;
  tone: PillTone;
  /** The editor tab the pill opens, or null (the Calendar pill is a flag, not a way in). */
  href: string | null;
}

export interface StatusPillInput {
  id: number;
  /** Stories carry only the Home slot. Missing means dated (the old Calendar list passes no flag). */
  is_dated?: boolean;
  on_calendar: boolean;
  /** The post's home page list (home_placement), for the pill when no homePos is passed. */
  home_placement?: 'none' | 'headline' | 'other_news';
  promo_start?: string | null;
  promo_end?: string | null;
  agendaId?: number | null;
  agendaStatus: string | null;
  signupId?: number | null;
  signupStatus: string | null;
  attendance?: { scouts: number; adults: number } | null;
  /** Live money rows in the post's money scope (posts_list_layers). */
  moneyRows?: number;
  /** The post written as this one's recap. */
  recapId?: number | null;
  /** Where the post stands on the home page today (feed-logic homePositions); null = not placed. When given, it
   *  replaces the flag-based Home pill (Posts Phase 5). */
  homePos?: HomePosition | null;
}

/**
 * The Features column (Plans/Completed/Posts-Admin-UX.md, decisions 8 and 17): seven fixed slots, a word per pill, an empty slot
 * when the feature is off. Green is live, yellow a draft, grey closed or not showing, navy the home page. Every pill
 * but Calendar opens its tab in the editor. Home reads the post's place today when the caller passes it (homePos, step 7:
 * "Headline", "Queued", "Other news 4", grey "Ended"); without it, the flags: "Headline" / "Other news" / "Ended".
 * `today` is a Central calendar day (centralToday()).
 */
export function statusPills(row: StatusPillInput, today: string): StatusPill[] {
  const pills: StatusPill[] = [];
  const dated = row.is_dated !== false;
  const editor = adminPostHref(row.id);

  const placed = row.homePos !== undefined ? homePill(row.homePos ?? undefined, dated) : null;
  if (placed) {
    pills.push({ slot: 'home', text: placed.text, label: placed.label, tone: placed.tone, href: editor });
  }
  const headline = row.homePos === undefined && row.home_placement === 'headline';
  const otherNews = row.homePos === undefined && dated && row.home_placement === 'other_news';
  if (headline || otherNews) {
    const word = headline ? 'Headline' : 'Other news';
    const ended = row.promo_end != null && row.promo_end < today;
    const notYet = !ended && row.promo_start != null && row.promo_start > today;
    pills.push({
      slot: 'home',
      text: ended ? 'Ended' : word,
      label: ended
        ? `${word} on the home page: Show until has passed`
        : notYet
          ? `${word} on the home page from its Show from date`
          : `${word} on the home page`,
      tone: ended || notYet ? 'closed' : 'info',
      href: editor
    });
  }

  if (dated) {
    pills.push({
      slot: 'calendar',
      text: row.on_calendar ? 'Calendar' : 'Off cal.',
      label: row.on_calendar ? 'On the calendar and the .ics feed' : 'Off the calendar: not on the calendar or the .ics feed',
      tone: 'closed',
      href: null
    });
  }

  if (row.signupStatus) {
    const live = row.signupStatus === 'open';
    pills.push({
      slot: 'signup',
      text: 'Signup',
      label: live ? 'Signup open' : `Signup ${row.signupStatus}`,
      tone: live ? 'live' : row.signupStatus === 'draft' ? 'draft' : 'closed',
      href: `/admin/calendar/${row.id}?tab=signup`
    });
  }

  if (row.agendaStatus) {
    const live = row.agendaStatus === 'published';
    pills.push({
      slot: 'agenda',
      text: 'Agenda',
      label: live ? 'Agenda published' : `Agenda ${row.agendaStatus}`,
      tone: live ? 'live' : 'draft',
      href: `/admin/calendar/${row.id}?tab=agenda`
    });
  }

  if ((row.moneyRows ?? 0) > 0) {
    const n = row.moneyRows!;
    // The Money tab lives under the signup; money with no signup (a fundraiser, a bucket) is a flag, not a link (QA).
    pills.push({
      slot: 'money',
      text: 'Money',
      label: row.signupStatus
        ? `Money: ${n} ${n === 1 ? 'entry' : 'entries'} in the ledger`
        : `Money: ${n} ${n === 1 ? 'entry' : 'entries'} in the ledger (no signup, so no Money tab: see Money › Ledger)`,
      tone: 'live',
      href: row.signupStatus ? adminPostHref(row.id, 'signup&view=money') : null
    });
  }

  const present = (row.attendance?.scouts ?? 0) + (row.attendance?.adults ?? 0);
  if (present > 0) {
    pills.push({
      slot: 'rollcall',
      text: `Roll call ${present}`,
      label: `Roll call taken: ${row.attendance!.scouts} scouts + ${row.attendance!.adults} adults`,
      tone: 'live',
      href: `/admin/calendar/${row.id}?tab=roll-call`
    });
  }

  if (row.recapId != null) {
    pills.push({
      slot: 'recap',
      text: 'Recap',
      label: 'This post has a recap',
      tone: 'live',
      href: adminPostHref(row.recapId)
    });
  }

  return pills;
}

/**
 * The Going column (Patrick, 2026-08-25: "the number going … right after
 * status and before author. If the number is 0 display nothing"). The count is
 * the signup headcount — yes + full participation, guests included, the same
 * definition as the event_signup_headcount RPC — so an entry with no signup is
 * blank too: a meeting's roll call says who showed up, not who said they
 * would, and it already has the R pill.
 */
export function goingLabel(going: number | null | undefined): string {
  return going && going > 0 ? String(going) : '';
}

/** Column order of the pills: each slot keeps its own column so the pills line up down the list. */
export const PILL_COLUMNS: PillSlot[] = ['home', 'calendar', 'signup', 'agenda', 'money', 'rollcall', 'recap'];
