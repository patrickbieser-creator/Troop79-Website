import { describe, it, expect } from 'vitest';
import { deliverEach, type MailAttempt } from '../src/lib/email';

/**
 * Resend allows a team 10 requests a second. The Secret Santa Join email (68 addresses, 2026-12-07) went out one
 * request after another with no pause: 35 landed and 33 came back "Too many requests". deliverEach paces the sends
 * and tries a rate-limited address again, so a troop-wide email reaches everyone.
 */
const ok: MailAttempt = { error: null };
const limited: MailAttempt = { error: { name: 'rate_limit_exceeded', statusCode: 429, message: 'Too many requests.' } };
const refused: MailAttempt = { error: { name: 'validation_error', statusCode: 422, message: 'Invalid `to` field.' } };

function recorder() {
  const waits: number[] = [];
  return { waits, sleep: async (ms: number) => void waits.push(ms) };
}

describe('deliverEach', () => {
  it('Address_RefusedForRate_IsTriedAgainAndCountsAsSent', async () => {
    const tries = new Map<string, number>();
    const { sleep } = recorder();
    const r = await deliverEach(['a@x.org', 'b@x.org'], async (to) => {
      const n = (tries.get(to) ?? 0) + 1;
      tries.set(to, n);
      return to === 'b@x.org' && n === 1 ? limited : ok;
    }, { sleep });
    expect(r).toEqual({ sent: ['a@x.org', 'b@x.org'], failed: [] });
  });

  it('Address_StillRefusedForRateAfterTheLastTry_IsListedAsFailed', async () => {
    const { sleep } = recorder();
    const r = await deliverEach(['a@x.org'], async () => limited, { sleep, retries: 2 });
    expect(r.failed).toEqual([{ to: 'a@x.org', reason: 'Too many requests.' }]);
  });

  it('Address_RefusedForAnotherReason_IsNotTriedAgain', async () => {
    let calls = 0;
    const { sleep } = recorder();
    await deliverEach(['a@x.org'], async () => (calls++, refused), { sleep });
    expect(calls).toBe(1);
  });

  it('Send_ThatThrows_IsNotTriedAgain', async () => {
    let calls = 0;
    const { sleep } = recorder();
    const r = await deliverEach(['a@x.org'], async () => {
      calls++;
      throw new Error('socket hang up');
    }, { sleep });
    expect({ calls, failed: r.failed }).toEqual({ calls: 1, failed: [{ to: 'a@x.org', reason: 'socket hang up' }] });
  });

  it('Sends_ArePacedUnderTheProvidersLimit', async () => {
    const { waits, sleep } = recorder();
    await deliverEach(['a@x.org', 'b@x.org', 'c@x.org'], async () => ok, { sleep, gapMs: 150 });
    expect(waits).toEqual([150, 150]);
  });

  it('ARetry_WaitsLongerEachTime', async () => {
    const { waits, sleep } = recorder();
    await deliverEach(['a@x.org'], async () => limited, { sleep, retries: 3 });
    expect(waits).toEqual([1000, 2000, 3000]);
  });
});
