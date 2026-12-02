import { describe, it, expect } from 'vitest';
import { eventRevalidatePaths } from '../src/lib/event-signup-shared';

/**
 * Which paths a signup edit has to flush (found 2026-08-22).
 *
 * `/events/{id}/signup` — the slot-first form families sign up on — was in no
 * revalidation list anywhere. It does not currently show as a bug: the page
 * awaits searchParams, so Next renders it dynamically. The gap is latent, and
 * one `export const revalidate` away from serving families a stale job date,
 * which is the worst place on the site for one — people turn up on the wrong
 * day.
 *
 * NOT the cause of the report that surfaced it. That was a duplicate job still
 * dated Sep 2 sitting alongside the corrected Sep 16 one; the public form was
 * rendering both correctly.
 */
describe('event signup — revalidation paths (pure)', () => {
  // Posts Phase 2: the public pages live at /posts/<slug>. An action knows the id, not the slug, so it flushes the
  // route PATTERN (type 'page'), which covers every post page and every signup page.
  it('EventRevalidatePaths_IncludesThePublicSignupForm_NotJustTheEventPage', () => {
    const targets = eventRevalidatePaths(42, 7);
    expect(targets).toContainEqual({ path: '/posts/[slug]', type: 'page' });
    expect(targets).toContainEqual({ path: '/posts/[slug]/signup', type: 'page' });
  });

  it('EventRevalidatePaths_IncludesTheEventsIndex_AndTheAdminSurfaces', () => {
    const paths = eventRevalidatePaths(42, 7).map((t) => t.path);
    expect(paths).toContain('/events');
    // The Event Signups list retired into the Calendar (2026-08-25).
    expect(paths).not.toContain('/admin/events');
    // The builder lives in the calendar workbench now (2026-08-25); the list
    // carries the signup's status pill and Going count.
    expect(paths).toContain('/admin/calendar');
    expect(paths).toContain('/admin/calendar/42');
    expect(paths.some((p) => p.startsWith('/admin/events/'))).toBe(false);
  });

  it('EventRevalidatePaths_StillFlushesTheWorkbench_WhenNoSignupIdIsKnown', () => {
    const paths = eventRevalidatePaths(42).map((t) => t.path);
    expect(paths).toContain('/admin/calendar/42');
    // The public pages still flush — the entry changed either way.
    expect(paths).toContain('/posts/[slug]/signup');
  });

  it('EventRevalidatePaths_NoLongerNamesTheOldEventAddress', () => {
    const paths = eventRevalidatePaths(42, 7).map((t) => t.path);
    expect(paths.filter((p) => p.startsWith('/events/'))).toEqual([]);
  });

  it('EventRevalidatePaths_HasNoDuplicates', () => {
    const paths = eventRevalidatePaths(42, 7).map((t) => t.path);
    expect(new Set(paths).size).toBe(paths.length);
  });
});
