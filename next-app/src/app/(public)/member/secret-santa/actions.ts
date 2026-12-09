'use server';

/**
 * /member/secret-santa's family writes (Plans/Secret-Santa.md): join with a wishlist, change it, withdraw.
 *
 * Who may write is decided from the VERIFIED session, never the request: a scout for themself, an adult for the
 * scouts and Webelos in their own household. The family password alone gets nothing, and there is no View-as (proxy)
 * write here: a leader acting for a family uses the admin screen, where it is logged as a leader's change.
 */
import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/server';
import { getIdentitySessionIfValid } from '@/lib/family-access';
import { isEpochCurrent } from '@/lib/identity-session';
import { SecretSantaError, loadCurrentExchange, loadFamilyPool, saveParticipation, withdraw } from '@/lib/secret-santa';

export type SantaResult = { ok: true } | { ok: false; error: string };

async function context(scoutPersonId: unknown) {
  if (!Number.isInteger(scoutPersonId)) return { ok: false as const, error: 'Malformed request' };
  const sb = createAdminClient();
  const session = await getIdentitySessionIfValid();
  if (!session || !(await isEpochCurrent(sb, session))) return { ok: false as const, error: 'Your sign-in has expired. Sign in again to save.' };
  const mine = await loadFamilyPool(sb, session);
  if (!mine.some((s) => s.personId === scoutPersonId)) {
    return { ok: false as const, error: session.subjectKind === 'scout' ? 'You can only join for yourself.' : 'You can only join for the scouts in your household.' };
  }
  const exchange = await loadCurrentExchange(sb);
  if (!exchange || exchange.status === 'draft') return { ok: false as const, error: 'Secret Santa isn’t open.' };
  return { ok: true as const, sb, session, exchange, scoutPersonId: scoutPersonId as number };
}

async function run(work: () => Promise<void>): Promise<SantaResult> {
  try {
    await work();
  } catch (e) {
    if (e instanceof SecretSantaError) return { ok: false, error: e.message };
    throw e;
  }
  revalidatePath('/member');
  revalidatePath('/member/secret-santa');
  return { ok: true };
}

/** Join (while joining is open) or change the wishlist (until the exchange closes). */
export async function saveSecretSantaAction(input: { scoutPersonId: number; wishlist: string; avoid: string }): Promise<SantaResult> {
  const c = await context(input?.scoutPersonId);
  if (!c.ok) return c;
  return run(async () => {
    await saveParticipation(c.sb, c.exchange, { scoutPersonId: c.scoutPersonId, byPersonId: c.session.personId, wishlist: input.wishlist, avoid: input.avoid });
  });
}

/** Leave, while joining is still open. */
export async function withdrawSecretSantaAction(input: { scoutPersonId: number }): Promise<SantaResult> {
  const c = await context(input?.scoutPersonId);
  if (!c.ok) return c;
  return run(() => withdraw(c.sb, c.exchange, { scoutPersonId: c.scoutPersonId }));
}
