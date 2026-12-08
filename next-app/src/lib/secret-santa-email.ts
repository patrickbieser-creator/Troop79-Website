/**
 * Secret Santa's two emails (Plans/Secret-Santa.md). Both are sent by a leader pressing a button, both are a dry
 * run until `confirm` is true, and neither ever names a match: "your match is ready" sends people to sign in.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { sendEmail, type SendResult } from '@/lib/email';
import { recipientsForScouts } from '@/lib/email-recipients';
import { emailsForPeople } from '@/lib/person-emails';
import { siteUrl } from '@/lib/site-url';
import { loadParticipants, loadPool, type PoolScout } from '@/lib/secret-santa';
import type { Exchange, Party, SantaEmailKind } from '@/lib/secret-santa-shared';
import { santaMessage } from '@/lib/secret-santa-wording';

export type { SantaEmailKind };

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

/** One email as it goes out: the exchange's saved wording, or the default (lib/secret-santa-wording). */
export function santaEmail(e: Exchange, party: Party | null, kind: SantaEmailKind): { subject: string; html: string; text: string } {
  return santaMessage(kind, e.wording[kind], e, party, santaPageUrl());
}

/** Where both emails send people: they sign in there. Never a match. */
export function santaPageUrl(): string {
  return `${siteUrl()}/member/secret-santa`;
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
  /** Addresses the provider refused (empty when every one went). */
  failed: string[];
}

/** `only`: send to just these addresses, and only those still in the audience (a send to the ones a last send missed). */
export async function sendSantaEmail(sb: SupabaseClient, e: Exchange, party: Party | null, kind: SantaEmailKind, confirm: boolean, only?: readonly string[]): Promise<SantaSend> {
  const audience = await santaAudience(sb, e, kind);
  const to = only ? audience.filter((a) => only.includes(a)) : audience;
  const mail = santaEmail(e, party, kind);
  const r = await sendEmail({ to, subject: mail.subject, html: mail.html, text: mail.text, confirm });
  return { kind, status: r.status, to: r.redirectedFrom ?? r.to, redirectedTo: r.redirectedFrom ? (r.to[0] ?? null) : null, detail: r.detail, subject: mail.subject, failed: r.failed ?? [] };
}

/** What one email's audit row says. */
export interface SantaSendLog {
  kind?: string;
  failed?: string[];
  /** Before 2026-12-08 the refused addresses were only in this note: "35 sent, 33 failed: a@x: reason; b@y: reason". */
  note?: string;
}

/** The addresses a logged send did not reach. */
export function missedAddresses(details: SantaSendLog | null): string[] {
  if (!details) return [];
  if (Array.isArray(details.failed)) return details.failed;
  const list = details.note?.split(' failed: ')[1];
  if (!list) return [];
  return [...list.matchAll(/(?:^|; )([^\s;:]+@[^\s;:]+):/g)].map((m) => m[1].toLowerCase());
}

/** The last send of each email: when it went, and who it missed. Read from the audit trail. */
export async function lastSantaSends(sb: SupabaseClient, exchangeId: number): Promise<Record<SantaEmailKind, { at: string; missed: string[] } | null>> {
  const out: Record<SantaEmailKind, { at: string; missed: string[] } | null> = { join: null, ready: null };
  const { data, error } = await sb.from('audit_log').select('occurred_at, details').eq('area', 'secret_santa').eq('action', 'email').eq('entity_id', String(exchangeId)).order('occurred_at', { ascending: false }).limit(20);
  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as { occurred_at: string; details: SantaSendLog | null }[]) {
    const kind = row.details?.kind;
    if ((kind === 'join' || kind === 'ready') && !out[kind]) out[kind] = { at: row.occurred_at, missed: missedAddresses(row.details) };
  }
  return out;
}
