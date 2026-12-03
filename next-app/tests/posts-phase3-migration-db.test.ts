import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Posts Phase 3 (Plans/Posts.md): every news article became an undated post with the same content, and every old
 * article id and slug maps to its post (post_redirects, permanent). `articles` is read-only through the soak, except
 * the two changes foreign keys make. Read-only checks, and writes inside rolled-back transactions.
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

describe('articles became posts', () => {
  it('EveryArticle_HasExactlyOnePost', () => {
    expect(one(`select count(*) from public.articles a where (select count(*) from public.post_redirects r where r.old_article_id = a.id) <> 1;`)).toBe('0');
  });

  // featured_order isn't compared: from Posts Phase 5 the Front page order panel renumbers the Headline queue on every
  // Save (save_front_page), so it moves on from the articles copy by design.
  it('EveryPost_CarriesItsArticlesContent', () => {
    expect(
      one(`select count(*) from public.articles a
             join public.post_redirects r on r.old_article_id = a.id
             join public.calendar_entries e on e.id = r.calendar_entry_id
            where e.title is distinct from a.title or e.details_md is distinct from a.body
               or e.description is distinct from a.excerpt or e.hero_media_id is distinct from a.hero_media_id
               or e.show_hero is distinct from a.show_hero or e.status is distinct from a.status
               or e.author_name is distinct from a.author_name or e.author_role is distinct from a.author_role
               or e.published_at is distinct from a.published_at or e.featured is distinct from a.featured
               or e.archived_at is distinct from a.archived_at
               or e.auto_archive_at is distinct from a.auto_archive_at;`)
    ).toBe('0');
  });

  it('EveryMigratedPost_IsAnUndatedStoryOffTheCalendar', () => {
    expect(one(`select count(*) from public.post_redirects r join public.calendar_entries e on e.id = r.calendar_entry_id where e.is_dated or e.on_calendar;`)).toBe('0');
  });

  it('EveryOldSlug_ResolvesToAPost', () => {
    expect(one(`select count(*) from public.articles a left join public.post_redirects r on r.old_slug = a.slug left join public.calendar_entries e on e.id = r.calendar_entry_id where e.id is null;`)).toBe('0');
  });

  it('ASlugNobodyElseHeld_IsKept', () => {
    expect(
      one(`select count(*) from public.post_redirects r join public.calendar_entries e on e.id = r.calendar_entry_id
            where e.slug <> r.old_slug and e.slug not like r.old_slug || '-news%';`)
    ).toBe('0');
  });

  it('ARecognitionArticle_LandsInTheMergedRecognitionCategory', () => {
    expect(
      one(`select count(*) from public.articles a join public.post_redirects r on r.old_article_id = a.id
             join public.calendar_entries e on e.id = r.calendar_entry_id
            where a.type = 'recognition' and e.category <> 'Ceremony / Recognition';`)
    ).toBe('0');
  });

  it('AnArticleWithNoCategory_BecomesScoutNews', () => {
    expect(
      one(`select count(*) from public.articles a join public.post_redirects r on r.old_article_id = a.id
             join public.calendar_entries e on e.id = r.calendar_entry_id
            where a.type = 'news' and not exists (select 1 from public.article_categories c where c.article_id = a.id)
              and e.category <> 'Scout News';`)
    ).toBe('0');
  });

  it('RunningTheMigrationAgain_CopiesNothing', () => {
    const sql = readFileSync(join(__dirname, '..', 'supabase', 'migrations', '20270111100000_posts_phase3_articles.sql'), 'utf8');
    const run = psql(`begin;\nselect count(*) as before from public.calendar_entries \\gset\n${sql}\nselect count(*) - :before from public.calendar_entries;\nrollback;`);
    expect(run.out.trim().split('\n').filter((l) => /^-?\d+$/.test(l)).pop()).toBe('0');
  });
});

describe('articles are read-only through the soak', () => {
  it('ANewArticle_IsRefused', () => {
    const run = psql(`begin; insert into public.articles (slug, title, type, author_name, author_role) values ('zzvitest-ro', 'x', 'news', 'x', 'leader'); rollback;`);
    expect(run.out).toMatch(/News articles are posts now/);
  });

  it('EditingAnArticle_IsRefused', () => {
    const run = psql(`begin; update public.articles set title = title || ' x' where id = (select min(id) from public.articles); rollback;`);
    expect(run.out).toMatch(/News articles are posts now/);
  });

  it('DeletingAPhoto_StillClearsAnOldArticlesHero', () => {
    const run = psql(`begin;
      update public.articles set hero_media_id = null where id = (select min(id) from public.articles where hero_media_id is not null);
      select 'ok';
      rollback;`);
    expect(run.out).toMatch(/^ok$/m);
  });
});
