import { describe, it, expect, vi } from 'vitest';

const redirects: string[] = [];
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    redirects.push(to);
    throw new Error('NEXT_REDIRECT');
  }
}));

import CalendarListRedirect from '../src/app/admin/(workspace)/calendar/page';
import NewsListRedirect from '../src/app/admin/(workspace)/news/articles/page';

/** Posts Phase 4a: the two old admin lists forward to the one Posts list, meaning kept. */
async function landing(run: () => Promise<unknown>): Promise<string> {
  redirects.length = 0;
  await run().catch(() => undefined);
  return redirects[0] ?? 'none';
}

describe('old admin lists forward to Posts', () => {
  it('Leader_OpeningTheCalendarList_LandsOnPostsUpcoming_WithTheSearchKept', async () => {
    expect(await landing(() => CalendarListRedirect({ searchParams: Promise.resolve({ q: 'camp' }) }))).toBe('/admin/posts?tab=upcoming&q=camp');
  });

  it('Leader_OpeningPendingNews_LandsOnPostsProposed', async () => {
    expect(await landing(() => NewsListRedirect({ searchParams: Promise.resolve({ status: 'pending' }) }))).toBe('/admin/posts?tab=proposed');
  });
});
