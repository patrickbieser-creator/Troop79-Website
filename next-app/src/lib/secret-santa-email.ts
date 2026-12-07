/**
 * Secret Santa's two emails (Plans/Secret-Santa.md). Both are sent by a leader pressing a button, both are a dry
 * run until `confirm` is true, and neither ever names a match: "your match is ready" sends people to sign in.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { renderEmail, sendEmail, type SendResult } from '@/lib/email';
import { recipientsForScouts } from '@/lib/email-recipients';
import { emailsForPeople } from '@/lib/person-emails';
import { fmtDateTime, fmtDay } from '@/lib/format-date';
import { siteUrl } from '@/lib/site-url';
import { loadParticipants, loadPool, type PoolScout } from '@/lib/secret-santa';
import { budgetLabel, type Exchange, type Party } from '@/lib/secret-santa-shared';

export type SantaEmailKind = 'join' | 'ready';

/**
 * Every address for these scouts' families: each scout's parents, plus the scout's own address when they have
 * one. Bounced and unsubscribed addresses are left out, and an address is listed once.
 */
export async function familyAddresses(sb: SupabaseClient, scouts: readonly PoolScout[]): Promise<string[]> {
  if (!scouts.length) return [];
  const [parents, own] = await Promise.all([recipientsForScouts(scouts.map((s) => s.scoutId)), emailsForPeople(sb, scouts.map((s) => s.personId))]);
  const out = new Set<string>();
  for (const p of parents) out.add(p.email.trim().toLowerCase());
  for (const rows of own.values()) for (const e of rows) if (!e.bouncedAt && !e.unsubscribedAt) out.add(e.email.trim().toLowerCase());
  out.delete('');
  return [...out].sort();
}

/** Who gets it: everyone who could join (join), or the families of the scouts taking part (ready). */
export async function santaAudience(sb: SupabaseClient, e: Exchange, kind: SantaEmailKind): Promise<string[]> {
  const pool = await loadPool(sb);
  if (kind === 'join') return familyAddresses(sb, pool);
  const taking = new Set((await loadParticipants(sb, e.id)).filter((p) => p.status === 'active').map((p) => p.personId));
  return familyAddresses(sb, pool.filter((s) => taking.has(s.personId)));
}

export function santaEmail(e: Exchange, party: Party | null, kind: SantaEmailKind): { subject: string; html: string; text: string } {
  const url = `${siteUrl()}/member/secret-santa`;
  const partyDay = party ? fmtDay(party.date) : null;
  const where = party ? `the ${party.title}${partyDay ? ` on ${partyDay}` : ''}` : 'the party';
  const budget = budgetLabel(e);
  if (kind === 'join') {
    const body = renderEmail({
      heading: 'Secret Santa: scouts, join by ' + fmtDay(e.joinClosesAt),
      intro: `The scouts are doing a Secret Santa at ${where}. Each scout who joins is given one other scout to buy a gift for, and brings it to the party.`,
      bullets: [
        `Gift budget: ${budget}.`,
        `Join and write a wishlist by ${fmtDateTime(e.joinClosesAt)}.`,
        ...(e.revealAt ? [`Matches come out ${fmtDay(e.revealAt)}, on the Members page.`] : []),
        'A scout signs in and joins for themself, or a parent signs in and joins for them.'
      ],
      actionUrl: url,
      actionLabel: 'Join Secret Santa',
      outro: 'Joining is optional. Only scouts who join are matched.'
    });
    return { subject: `Secret Santa: join by ${fmtDay(e.joinClosesAt)}`, ...body };
  }
  const body = renderEmail({
    heading: 'Your Secret Santa match is ready',
    intro: 'Sign in to see who your scout is buying for, and their wishlist. We don’t put names in email, so the surprise stays a surprise.',
    bullets: [`Gift budget: ${budget}.`, `Bring the wrapped gift to ${where}.`],
    actionUrl: url,
    actionLabel: 'See the match'
  });
  return { subject: 'Your Secret Santa match is ready', ...body };
}

/** The subject and plain text of one email, as a family's mail program shows it. */
export interface SantaEmailText {
  subject: string;
  text: string;
}

/** Both emails as they would go out now: what the leader screen shows, built by the same function that sends. */
export function santaEmailTexts(e: Exchange, party: Party | null): Record<SantaEmailKind, SantaEmailText> {
  const one = (kind: SantaEmailKind): SantaEmailText => {
    const m = santaEmail(e, party, kind);
    return { subject: m.subject, text: m.text };
  };
  return { join: one('join'), ready: one('ready') };
}

export interface SantaSend {
  kind: SantaEmailKind;
  /** 'dry-run' until confirmed; then what the mailer reported. */
  status: SendResult['status'];
  /** Who it is meant for. */
  to: string[];
  /** Set on a dev machine, where every email is redirected to one test address. */
  redirectedTo: string | null;
  detail?: string;
  subject: string;
}

export async function sendSantaEmail(sb: SupabaseClient, e: Exchange, party: Party | null, kind: SantaEmailKind, confirm: boolean): Promise<SantaSend> {
  const to = await santaAudience(sb, e, kind);
  const mail = santaEmail(e, party, kind);
  const r = await sendEmail({ to, subject: mail.subject, html: mail.html, text: mail.text, confirm });
  return { kind, status: r.status, to: r.redirectedFrom ?? r.to, redirectedTo: r.redirectedFrom ? (r.to[0] ?? null) : null, detail: r.detail, subject: mail.subject };
}
