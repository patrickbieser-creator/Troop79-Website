import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Posts Phase 1 (Plans/Completed/Posts.md): a post can exist without a date (a news story), and it must never reach a calendar
 * surface — the month grid, .ics, "coming up", a picker, the meeting board. Every read that LISTS calendar entries goes
 * through lib/dated-entries.ts. A raw .from('calendar_entries') is allowed only in the files below, each with how many
 * raw reads it has and why they are safe for a dateless post. A new raw read fails this test: route it through
 * datedEntries(), or add it here with its reason.
 *
 * Reasons: BY-ID reads one known entry (a dateless post may be opened by id). WRITE inserts/updates/deletes. The
 * others are lists that deliberately include dateless posts.
 */
const ALLOWED: Record<string, { count: number; why: string }> = {
  'app/(public)/library/menu-monster/menus/[menuId]/review/page.tsx': { count: 1, why: 'BY-ID: the linked outing' },
  'app/(public)/library/menu-monster/menus/[menuId]/share/page.tsx': { count: 1, why: 'BY-ID: the linked outing' },
  'app/(public)/planner/print/[entryId]/route.ts': { count: 1, why: 'BY-ID' },
  'app/admin/(workspace)/advancement/audits/actions.ts': { count: 2, why: 'BY-ID' },
  'app/admin/(workspace)/advancement/audits/checks/attendance-reconciliation.ts': {
    count: 1,
    why: 'id → entry map for attendance rows; must see every entry that owns attendance'
  },
  'app/admin/(workspace)/advancement/meetings/[id]/page.tsx': { count: 1, why: 'BY-ID' },
  'app/admin/(workspace)/advancement/meetings/actions.ts': { count: 1, why: 'BY-ID' },
  'app/admin/(workspace)/calendar/[id]/page.tsx': { count: 2, why: 'BY-ID: the one post editor, and its recap by recap_of (the growth strip)' },
  'app/admin/(workspace)/news/articles/[id]/page.tsx': { count: 2, why: 'BY-ID: the old news editor address redirects to the post (story first, then any post)' },
  'app/admin/(workspace)/posts/save-post.ts': { count: 6, why: 'the one post editor: BY-ID read of the post, and its WRITEs (create, save, publish, back to a draft)' },
  'app/admin/(workspace)/calendar/actions.ts': { count: 4, why: 'BY-ID clone source, and WRITEs' },
  'app/admin/(workspace)/events/[id]/load-builder.ts': { count: 1, why: 'BY-ID' },
  'lib/plan-iv-cards-db.ts': { count: 1, why: 'BY-ID: the entries a create path just made, to start each troop meeting on the card plan' },
  'app/admin/(workspace)/events/actions.ts': { count: 2, why: 'BY-ID' },
  'app/admin/(workspace)/finance/actions.ts': { count: 1, why: 'BY-ID' },
  'app/admin/(workspace)/finance/bucket-actions.ts': {
    count: 2,
    why: 'counts every entry on a bucket before deleting it, and a WRITE'
  },
  'app/admin/(workspace)/library/menu-monster/page.tsx': { count: 1, why: 'BY-ID: titles for linked menus' },
  'app/admin/(workspace)/news/articles/actions.ts': { count: 3, why: 'story clone and archive: WRITEs and BY-ID reads, each scoped to is_dated = false' },
  'app/(public)/news/submit/actions.ts': { count: 1, why: 'WRITE: a family or scout proposal (an undated post)' },
  'app/admin/(workspace)/rosters/[id]/assignments/assignments-view.tsx': { count: 1, why: 'BY-ID' },
  'app/admin/(workspace)/rosters/[id]/roster-view.tsx': { count: 1, why: 'BY-ID' },
  'app/admin/snapshot/[id]/snapshot-document.tsx': { count: 1, why: 'BY-ID' },
  'app/sitemap.ts': { count: 1, why: 'lists every published post, dated or not (Test Plan: sitemap covers both)' },
  'lib/admin-record-search.ts': { count: 1, why: 'admin search finds every post, dated or not' },
  'lib/attendance-admin.ts': { count: 1, why: 'BY-ID' },
  'lib/calendar-admin.ts': { count: 2, why: 'BY-ID, and a WRITE (merge)' },
  'lib/event-money-scope.ts': { count: 1, why: 'BY-ID' },
  'lib/event-signup.ts': { count: 1, why: 'BY-ID: the public event page' },
  'lib/home-feed.ts': { count: 1, why: 'the home page shows dated and dateless posts (Phase 5 unifies its order)' },
  'lib/meeting-board.ts': { count: 2, why: 'BY-ID' },
  'lib/meeting-invite-audit.ts': { count: 1, why: 'BY-ID' },
  'lib/meeting-invites-db.ts': { count: 2, why: 'BY-ID' },
  'lib/meeting-live.ts': { count: 1, why: 'BY-ID' },
  'lib/menu-monster/menus-data.ts': { count: 2, why: 'BY-ID: linked outings, one outing' },
  'lib/menu-monster/menus-store.ts': { count: 1, why: 'BY-ID' },
  'lib/menu-monster/purchases.ts': { count: 1, why: 'BY-ID: linked outings' },
  'lib/news-posts.ts': { count: 1, why: 'newsPosts(): the undated posts (stories), the twin of datedEntries' },
  'lib/posts-list.ts': { count: 1, why: 'the admin Posts list: Drafts and Archived hold stories and dated posts both; each tab filters is_dated itself' },
  'app/admin/(workspace)/posts/actions.ts': {
    count: 8,
    why: 'archive, delete, the recap fork and the home switch: BY-ID reads and WRITEs of one post, its recap by recap_of, and the Headline queue last place'
  },
  'lib/post-lookup.ts': { count: 5, why: 'BY-ID / by slug: one post, or the slugs for known ids; the old /events/<id> redirect reads status too' },
  'lib/post-recap-links.ts': { count: 2, why: 'BY-ID: a recap by recap_of, and the post it recaps' },
  'lib/secret-santa.ts': { count: 1, why: 'BY-ID: the party post of the exchange' },
  'lib/signup-confirmation-send.ts': { count: 1, why: 'BY-ID' }
};

const SRC = join(__dirname, '..', 'src');
const RAW = /\.from\(\s*['"`]calendar_entries['"`]\s*\)/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

function rawReads(): Record<string, number> {
  const found: Record<string, number> = {};
  for (const file of walk(SRC)) {
    const rel = relative(SRC, file).replace(/\\/g, '/');
    if (rel === 'lib/dated-entries.ts') continue;
    // Comment lines don't count (lib/db.ts quotes the pattern in its history note).
    const code = readFileSync(file, 'utf8')
      .split('\n')
      .filter((l) => !/^\s*(\*|\/\/)/.test(l))
      .join('\n');
    const n = (code.match(RAW) ?? []).length;
    if (n) found[rel] = n;
  }
  return found;
}

describe('dated entries census', () => {
  it('EveryRawCalendarEntriesRead_IsAllowlistedWithItsReason', () => {
    const found = rawReads();
    const unexpected = Object.entries(found)
      .filter(([f, n]) => !ALLOWED[f] || n > ALLOWED[f].count)
      .map(([f, n]) => `${f}: ${n} raw read(s), allowed ${ALLOWED[f]?.count ?? 0}`);
    expect(unexpected).toEqual([]);
  });

  it('TheAllowlist_HasNoStaleEntries', () => {
    const found = rawReads();
    const stale = Object.entries(ALLOWED)
      .filter(([f, a]) => (found[f] ?? 0) < a.count)
      .map(([f, a]) => `${f}: allowed ${a.count}, found ${found[f] ?? 0}`);
    expect(stale).toEqual([]);
  });
});
