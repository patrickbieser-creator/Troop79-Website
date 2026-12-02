import { describe, it, expectTypeOf } from 'vitest';
import type { GateState } from '../src/app/(public)/posts/[slug]/slot-first-form';

/**
 * The job board (SlotFirstForm) only ever renders AFTER the signup page's own
 * troop-password gate (signup/page.tsx: `!gatedIn` shows the page gate; the
 * board is in the gated-in branch). Its old inline "Sign in to claim" password
 * panel for an anonymous visitor could therefore never appear — dead code that
 * the Posts prototype audit found (2026-12-01). The board's gate state no
 * longer has an 'anon' case, so the dead panel cannot come back unnoticed:
 * `npm run typecheck` fails this file if it does.
 */
describe('Job board gate state', () => {
  it('JobBoard_HasNoAnonymousState_BecauseThePageGateAlwaysComesFirst', () => {
    expectTypeOf<GateState>().toEqualTypeOf<'no-household' | 'ready'>();
  });
});
