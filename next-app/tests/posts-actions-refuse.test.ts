import { describe, it, expect, vi } from 'vitest';

/**
 * QA W3: every server action in the Posts admin refuses a caller without posts.write before it reads or writes
 * anything. The refusal is the first thing each one does, so a caller without the right never reaches the database:
 * requireCapability is made to refuse, and any database client asked for fails the test. Every export of both modules
 * is called, so a new action is covered the day it is added.
 */
const refused = new Error('REFUSED: no posts.write');
const asked: string[] = [];
vi.mock('@/lib/require-capability', () => ({
  requireCapability: async (cap: string) => {
    asked.push(cap);
    throw refused;
  }
}));
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => {
    throw new Error('the database was reached without the right');
  },
  createClient: () => {
    throw new Error('the database was reached without the right');
  }
}));
vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {} }));

const modules = {
  'posts/actions': () => import('../src/app/admin/(workspace)/posts/actions'),
  'posts/save-post': () => import('../src/app/admin/(workspace)/posts/save-post')
};

describe('Posts admin actions without posts.write', () => {
  for (const [name, load] of Object.entries(modules)) {
    it(`${name}: every action is refused before touching the database`, async () => {
      const mod = (await load()) as Record<string, unknown>;
      const actions = Object.entries(mod).filter(([, v]) => typeof v === 'function') as [string, (...a: unknown[]) => Promise<unknown>][];
      expect(actions.length).toBeGreaterThan(0);
      const outcomes: Record<string, string> = {};
      for (const [fn, action] of actions) {
        asked.length = 0;
        try {
          await action(1, new FormData());
          outcomes[fn] = 'ran';
        } catch (e) {
          outcomes[fn] = e === refused && asked.join() === 'posts.write' ? 'refused' : `other: ${(e as Error).message}`;
        }
      }
      expect(outcomes).toEqual(Object.fromEntries(actions.map(([fn]) => [fn, 'refused'])));
    });
  }
});
