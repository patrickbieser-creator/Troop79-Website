import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';

/**
 * Posts Phase 3 (Plans/Completed/Posts.md): every news article became a post, and every old article id and slug maps to its
 * post (post_redirects, permanent). The articles table itself was dropped at the contract step (20270118100000,
 * 2026-12-03), so what is left to check is that the map outlived it. The checks that compared posts with their
 * articles retired with the table: the posts are edited, archived and dated as posts now.
 */
function psql(sql: string): { ok: boolean; out: string } {
  try {
    const out = execFileSync('docker', ['exec', '-i', 'supabase_db_Troop-79', 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-tA'], { input: sql, stdio: ['pipe', 'pipe', 'pipe'] });
    return { ok: true, out: out.toString() };
  } catch (e) {
    const err = e as { stderr?: Buffer; stdout?: Buffer };
    return { ok: false, out: `${err.stdout?.toString() ?? ''}${err.stderr?.toString() ?? ''}` };
  }
}
const one = (sql: string) => psql(sql).out.trim();

describe('articles became posts, and the map outlived the table', () => {
  it('TheArticlesTable_IsGone', () => {
    expect(one(`select to_regclass('public.articles') is null and to_regclass('public.articles_public') is null and to_regclass('public.articles_archived') is null;`)).toBe('t');
  });

  it('EveryOldArticle_StillMapsToAPost', () => {
    expect(one(`select count(*) > 0 and count(*) = count(e.id) from public.post_redirects r left join public.calendar_entries e on e.id = r.calendar_entry_id;`)).toBe('t');
  });

  it('ASlugNobodyElseHeld_IsKept', () => {
    expect(
      one(`select count(*) from public.post_redirects r join public.calendar_entries e on e.id = r.calendar_entry_id
            where r.old_article_id > 0 and e.slug <> r.old_slug and e.slug not like r.old_slug || '-news%';`)
    ).toBe('0');
  });
});
