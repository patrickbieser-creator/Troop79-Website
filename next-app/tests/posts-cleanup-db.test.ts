import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';

/**
 * Posts Phase 6 cleanup (Plans/Completed/Posts-Admin-UX.md step 8): the posts.write contract (the two retired rights are gone,
 * from the grants and from the CHECK) and article_categories dropped. Read-only checks, and writes inside rolled-back
 * transactions.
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
/** Charlie Walters, the troop's test scout (people.is_test). */
const TEST_PERSON = 39;

describe('posts cleanup', () => {
  it('NoOneHoldsARetiredRight', () => {
    expect(one(`select count(*) from public.person_capabilities where capability in ('calendar.write', 'news.write');`)).toBe('0');
  });

  it('ARetiredRight_CannotBeGranted', () => {
    const run = psql(`begin;\ninsert into public.person_capabilities (person_id, capability) values (${TEST_PERSON}, 'news.write');\nrollback;`);
    expect(run.out).toContain('person_capabilities_capability_check');
  });

  it('PostsWrite_CanStillBeGranted', () => {
    // Delete-then-insert inside the transaction, so the insert really happens whatever the test person holds today.
    const run = psql(
      `begin;\ndelete from public.person_capabilities where person_id = ${TEST_PERSON} and capability = 'posts.write';\ninsert into public.person_capabilities (person_id, capability) values (${TEST_PERSON}, 'posts.write') returning capability;\nrollback;`
    );
    expect(run.out).toContain('posts.write');
  });

  it('ArticleCategories_IsGone', () => {
    expect(one(`select to_regclass('public.article_categories') is null;`)).toBe('t');
  });
});
