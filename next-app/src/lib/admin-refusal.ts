/**
 * An admin access refusal that survives a production build.
 *
 * The guards (requireCapability, requireAnyOf, requireAnyCapability, requireRole) refuse by throwing, and the admin
 * error page shows a refusal as "You can't open this page" instead of a crash. In production Next.js replaces a Server
 * Component error's message with a generic one before it reaches the browser; only `digest` crosses intact, and Next
 * keeps a digest the thrower set (server/app-render/create-error-handler). So the refusal rides in the digest.
 *
 * The messages name a capability or a role, never a record, so they are safe to show in the browser.
 *
 * A plain module (no 'use client' / 'server-only'): the guards import it on the server, the error page in the browser.
 */

const PREFIX = 'admin-refusal:';

/** The error a guard throws to refuse. `message` stays human for the server log and for Server Action callers. */
export function adminRefusal(message: string): Error & { digest: string } {
  return Object.assign(new Error(message), { digest: `${PREFIX}${message}` });
}

/** The refusal's message if this error is a guard refusal, else null. Reads only the digest. */
export function refusalMessage(error: { message?: string; digest?: string }): string | null {
  return error.digest?.startsWith(PREFIX) ? error.digest.slice(PREFIX.length) : null;
}
