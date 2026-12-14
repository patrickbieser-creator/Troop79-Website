/**
 * Admin access refusals must survive a production build.
 *
 * In production Next.js replaces a Server Component error's message with a generic one before it reaches the
 * browser; only `digest` crosses intact, and only if the thrower set it. The admin error page used to tell a
 * refusal from a crash by its message, so in production every refusal read "Something went wrong" (found
 * 2026-12-14 opening /admin/secret-santa as a person without Manage Secret Santa).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { adminRefusal, refusalMessage } from '../src/lib/admin-refusal';

const resolveAdminActor = vi.fn();
vi.mock('../src/lib/admin-actor', () => ({ resolveAdminActor: () => resolveAdminActor() }));
// requireRole reads the legacy leader cookie first: none here, so it falls through to the identity actor.
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));

/** What the browser's error boundary receives in production: the message is gone, the digest is kept. */
function asProductionClientError(e: Error & { digest?: string }) {
  return { message: 'An error occurred in the Server Components render.', digest: e.digest };
}

describe('adminRefusal', () => {
  it('refusalMessage reads the refusal back from a production-shaped error', () => {
    const e = adminRefusal('This action requires: Manage Secret Santa.');
    expect(refusalMessage(asProductionClientError(e))).toBe('This action requires: Manage Secret Santa.');
  });

  it('keeps the human message on the server-side error', () => {
    expect(adminRefusal('Not authenticated').message).toBe('Not authenticated');
  });

  it('refusalMessage returns null for an ordinary failure', () => {
    expect(refusalMessage({ message: 'boom', digest: '123456789' })).toBeNull();
  });

  it('refusalMessage returns null when there is no digest', () => {
    expect(refusalMessage({ message: 'This action requires: Manage Secret Santa.' })).toBeNull();
  });
});

describe('admin guards throw tagged refusals', () => {
  beforeEach(() => {
    resolveAdminActor.mockReset();
  });

  it('requireCapability tags a missing capability', async () => {
    resolveAdminActor.mockResolvedValue({ capabilities: new Set() });
    const { requireCapability } = await import('../src/lib/require-capability');
    const err = await requireCapability('secret_santa.manage').catch((e) => e);
    expect(refusalMessage(asProductionClientError(err))).toMatch(/^This action requires: /);
  });

  it('requireCapability tags a missing session', async () => {
    resolveAdminActor.mockResolvedValue(null);
    const { requireCapability } = await import('../src/lib/require-capability');
    const err = await requireCapability('secret_santa.manage').catch((e) => e);
    expect(refusalMessage(asProductionClientError(err))).toBe('Not authenticated');
  });

  it('requireAnyOf tags a refusal', async () => {
    resolveAdminActor.mockResolvedValue({ capabilities: new Set() });
    const { requireAnyOf } = await import('../src/lib/require-capability');
    const err = await requireAnyOf(['secret_santa.manage']).catch((e) => e);
    expect(refusalMessage(asProductionClientError(err))).toMatch(/^This action requires: /);
  });

  it('requireRole tags a refusal', async () => {
    resolveAdminActor.mockResolvedValue({ kind: 'identity', capabilities: new Set() });
    const { requireRole } = await import('../src/lib/require-role');
    const err = await requireRole(['leader']).catch((e) => e);
    expect(refusalMessage(asProductionClientError(err))).toBe('This action requires leader access.');
  });

  it('requireAnyCapability tags a refusal', async () => {
    resolveAdminActor.mockResolvedValue({ capabilities: new Set() });
    const { requireAnyCapability } = await import('../src/lib/require-capability');
    const err = await requireAnyCapability().catch((e) => e);
    expect(refusalMessage(asProductionClientError(err))).toBe('This account does not have admin access.');
  });
});
