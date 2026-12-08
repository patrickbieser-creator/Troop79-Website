'use server';

/**
 * The leader's Secret Santa screen (Plans/Secret-Santa.md). Every action needs secret_santa.manage, asked for
 * again here and never taken from the page that rendered the button.
 *
 * None of these returns who has whom except showMatchesAction, which writes its audit row in the same database
 * transaction as the read.
 */
import { revalidatePath } from 'next/cache';
import { requireCapability } from '@/lib/require-capability';
import { createAdminClient } from '@/lib/supabase/server';
import { recordAuditAs } from '@/lib/audit';
import { centralToInstant } from '@/lib/dates';
import {
  SecretSantaError,
  addManualExclusion,
  closeExchange,
  dropAfterReveal,
  loadCurrentExchange,
  loadNames,
  loadParty,
  openJoining,
  removeManualExclusion,
  reveal,
  runDraw,
  saveParticipation,
  saveSetup,
  showMatches,
  withdraw,
  type DrawOutcome,
  type ShownMatch
} from '@/lib/secret-santa';
import { lastSantaSends, sendSantaEmail, type SantaEmailKind, type SantaSend } from '@/lib/secret-santa-email';
import type { Exchange, SantaWording } from '@/lib/secret-santa-shared';

export type AdminResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const refresh = () => {
  revalidatePath('/admin/secret-santa');
  revalidatePath('/member');
  revalidatePath('/member/secret-santa');
};

/** Guard, load the exchange, do the work, log it. A refusal comes back as a sentence; a fault is thrown. */
async function act<T extends object>(
  work: (c: { sb: ReturnType<typeof createAdminClient>; exchange: Exchange; actor: { personId: number | null; label: string } }) => Promise<{ value: T; log?: { action: string; summary: string; details?: Record<string, unknown> } }>
): Promise<AdminResult<T>> {
  const who = await requireCapability('secret_santa.manage');
  const actor = { personId: who.personId, label: who.label };
  const sb = createAdminClient();
  const exchange = await loadCurrentExchange(sb);
  if (!exchange) return { ok: false, error: 'There is no exchange yet. Save the setup first.' };
  try {
    const { value, log } = await work({ sb, exchange, actor });
    if (log) await recordAuditAs(sb, actor, { area: 'secret_santa', action: log.action, entityType: 'ss_exchange', entityId: exchange.id, summary: log.summary, details: log.details ?? null });
    refresh();
    return { ok: true, ...value };
  } catch (e) {
    if (e instanceof SecretSantaError) return { ok: false, error: e.message };
    throw e;
  }
}

const nameOf = async (sb: ReturnType<typeof createAdminClient>, personId: number) => (await loadNames(sb, [personId]))[0]?.name ?? `person ${personId}`;
const dollarsToCents = (v: string): number => Math.round(Number(String(v).replace(/[$,\s]/g, '')) * 100);

export interface SetupInput {
  name: string;
  postId: number | null;
  /** Dollars, as typed. */
  budgetMin: string;
  budgetMax: string;
  /** 'YYYY-MM-DD' and 'HH:MM', Central time. */
  joinDate: string;
  joinTime: string;
  revealDate: string;
  revealTime: string;
  /** The words of both emails, as typed. Left out = unchanged. */
  wording?: Record<SantaEmailKind, SantaWording>;
}

/** Create the exchange (it starts as a draft) or change its settings. */
export async function saveSetupAction(input: SetupInput): Promise<AdminResult> {
  const who = await requireCapability('secret_santa.manage');
  const sb = createAdminClient();
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const clock = /^\d{2}:\d{2}$/;
  if (!day.test(input.joinDate) || !clock.test(input.joinTime)) return { ok: false, error: 'Say when joining closes: a date and a time.' };
  if (input.revealDate && (!day.test(input.revealDate) || !clock.test(input.revealTime || '07:00'))) return { ok: false, error: 'The reveal date is not a date.' };
  const min = dollarsToCents(input.budgetMin);
  const max = dollarsToCents(input.budgetMax);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { ok: false, error: 'The budget must be a dollar amount.' };
  if (input.postId != null && !Number.isInteger(input.postId)) return { ok: false, error: 'Pick the party from the list.' };
  const words = (w: SantaWording | undefined): SantaWording => ({ subject: String(w?.subject ?? ''), body: String(w?.body ?? '') });
  const wording = input.wording ? { join: words(input.wording.join), ready: words(input.wording.ready) } : undefined;
  try {
    const current = await loadCurrentExchange(sb);
    const saved = await saveSetup(sb, current, {
      name: input.name,
      postId: input.postId,
      budgetMinCents: min,
      budgetMaxCents: max,
      joinClosesAt: centralToInstant(input.joinDate, input.joinTime),
      revealAt: input.revealDate ? centralToInstant(input.revealDate, input.revealTime || '07:00') : null,
      wording
    });
    await recordAuditAs(sb, { personId: who.personId, label: who.label }, {
      area: 'secret_santa', action: current ? 'update' : 'create', entityType: 'ss_exchange', entityId: saved.id,
      summary: current ? `Changed the Secret Santa setup (${saved.name})` : `Set up Secret Santa (${saved.name})`
    });
    refresh();
    return { ok: true };
  } catch (e) {
    if (e instanceof SecretSantaError) return { ok: false, error: e.message };
    throw e;
  }
}

export async function openJoiningAction(): Promise<AdminResult> {
  return act(async ({ sb, exchange }) => {
    await openJoining(sb, exchange);
    return { value: {}, log: { action: 'open', summary: 'Opened Secret Santa joining' } };
  });
}

/** A leader adds a scout (until matches are revealed). A draw already made is cleared. */
export async function addScoutAction(personId: number): Promise<AdminResult> {
  if (!Number.isInteger(personId)) return { ok: false, error: 'Pick a scout.' };
  return act(async ({ sb, exchange, actor }) => {
    await saveParticipation(sb, exchange, { scoutPersonId: personId, byPersonId: actor.personId, wishlist: '', avoid: '', asLeader: true });
    return { value: {}, log: { action: 'add_scout', summary: `Added ${await nameOf(sb, personId)} to Secret Santa` } };
  });
}

/** A leader takes a scout off the list before matches are revealed. A draw already made is cleared. */
export async function removeScoutAction(personId: number): Promise<AdminResult> {
  if (!Number.isInteger(personId)) return { ok: false, error: 'Pick a scout.' };
  return act(async ({ sb, exchange }) => {
    await withdraw(sb, exchange, { scoutPersonId: personId, asLeader: true });
    return { value: {}, log: { action: 'remove_scout', summary: `Took ${await nameOf(sb, personId)} off the Secret Santa list` } };
  });
}

/** A scout drops out after the reveal: nobody is re-drawn; the scout they had is marked for a backup gift. */
export async function dropScoutAction(personId: number): Promise<AdminResult> {
  if (!Number.isInteger(personId)) return { ok: false, error: 'Pick a scout.' };
  return act(async ({ sb, exchange }) => {
    await dropAfterReveal(sb, exchange, personId);
    return { value: {}, log: { action: 'drop_scout', summary: `${await nameOf(sb, personId)} dropped out of Secret Santa after the reveal` } };
  });
}

export async function addExclusionAction(a: number, b: number): Promise<AdminResult> {
  if (!Number.isInteger(a) || !Number.isInteger(b)) return { ok: false, error: 'Pick two scouts.' };
  return act(async ({ sb, exchange }) => {
    await addManualExclusion(sb, exchange, a, b);
    return { value: {}, log: { action: 'add_exclusion', summary: `Kept ${await nameOf(sb, a)} and ${await nameOf(sb, b)} apart in Secret Santa` } };
  });
}

export async function removeExclusionAction(a: number, b: number): Promise<AdminResult> {
  if (!Number.isInteger(a) || !Number.isInteger(b)) return { ok: false, error: 'Pick two scouts.' };
  return act(async ({ sb, exchange }) => {
    await removeManualExclusion(sb, exchange, a, b);
    return { value: {}, log: { action: 'remove_exclusion', summary: `Removed the Secret Santa exclusion between ${await nameOf(sb, a)} and ${await nameOf(sb, b)}` } };
  });
}

/** Draw, or draw again before the reveal. Returns counts only. */
export async function drawAction(): Promise<AdminResult<{ outcome: DrawOutcome }>> {
  return act(async ({ sb, exchange, actor }) => {
    const outcome = await runDraw(sb, exchange, actor.personId);
    return {
      value: { outcome },
      log: outcome.ok ? { action: 'draw', summary: `Drew Secret Santa: ${outcome.participants} scouts, ${outcome.exclusions} pairs kept apart` } : undefined
    };
  });
}

export async function revealAction(): Promise<AdminResult> {
  return act(async ({ sb, exchange, actor }) => {
    await reveal(sb, exchange, actor.personId);
    return { value: {}, log: { action: 'reveal', summary: 'Revealed the Secret Santa matches to families' } };
  });
}

export async function closeAction(): Promise<AdminResult> {
  return act(async ({ sb, exchange }) => {
    await closeExchange(sb, exchange);
    return { value: {}, log: { action: 'close', summary: `Closed Secret Santa (${exchange.name})` } };
  });
}

/** Break-glass. The database logs who asked and why before it hands the list back. */
export async function showMatchesAction(reason: string): Promise<AdminResult<{ matches: ShownMatch[] }>> {
  return act(async ({ sb, exchange, actor }) => ({ value: { matches: await showMatches(sb, exchange, actor, String(reason ?? '')) } }));
}

/**
 * Preview (confirm false) or send (confirm true) one of the two emails. `to: 'missed'` sends only to the addresses
 * the last send of that email did not reach (the provider refused them), so nobody gets it twice.
 */
export async function emailAction(kind: SantaEmailKind, confirm: boolean, to: 'all' | 'missed' = 'all'): Promise<AdminResult<{ send: SantaSend }>> {
  if (kind !== 'join' && kind !== 'ready') return { ok: false, error: 'Unknown email.' };
  return act(async ({ sb, exchange }) => {
    if (kind === 'join' && exchange.status !== 'open') throw new SecretSantaError('Open joining before sending the Join email.');
    if (kind === 'ready' && exchange.status !== 'revealed') throw new SecretSantaError('Reveal the matches before sending this email.');
    const label = kind === 'join' ? 'Join' : 'Match ready';
    let only: string[] | undefined;
    if (to === 'missed') {
      only = (await lastSantaSends(sb, exchange.id))[kind]?.missed ?? [];
      if (!only.length) throw new SecretSantaError(`The last ${label} email reached everyone.`);
    }
    const send = await sendSantaEmail(sb, exchange, await loadParty(sb, exchange.postId), kind, confirm === true, only);
    const sent = confirm === true && (send.status === 'sent' || send.status === 'error');
    const reached = send.to.length - send.failed.length;
    const whom = `${send.to.length} ${send.to.length === 1 ? 'address' : 'addresses'}${only ? ' a last send missed' : ''}`;
    return {
      value: { send },
      log: sent
        ? {
            action: 'email',
            details: { kind, addresses: send.to.length, failed: send.failed, ...(only ? { missed_only: true } : {}), ...(send.detail ? { note: send.detail } : {}) },
            summary: send.failed.length ? `Sent the Secret Santa "${label}" email to ${reached} of ${whom}` : `Sent the Secret Santa "${label}" email to ${whom}`
          }
        : undefined
    };
  });
}
