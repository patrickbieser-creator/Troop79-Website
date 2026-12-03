import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';

/**
 * Posts Phase 1 (Plans/Completed/Posts.md): the schema a dateless post needs, with nothing visible changing.
 *
 * - calendar_entries.is_dated (default true: every existing row stays dated).
 * - An undated post has no end date, times, calendar placement or bucket, can't use the meeting category, and can't
 *   own a signup, agenda, attendance or money row. So every RPC and trigger that reads entry_date only ever sees a
 *   dated entry: an undated one cannot own a dependent row (tech-lead, 2026-12-01).
 * - A proposal ('pending') is always undated.
 * - Story fields from articles: slug (filled by the database on every insert path, frozen once published),
 *   show_hero, author_role, published_at (stamped on first publish), archived_at/by.
 *
 * Every test runs inside a transaction that is rolled back, so nothing is left behind.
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

/** Runs `body` after creating `entry` (an id held in psql variable :e) and rolls everything back. */
function inTx(body: string): { ok: boolean; out: string } {
  return psql(`begin;\n${body}\nrollback;`);
}

const undated = (extra = '') =>
  `insert into public.calendar_entries (entry_date, category, title, is_dated, on_calendar${extra ? ', ' + extra.split('=')[0] : ''})
   values (current_date, 'Scout News', 'ZZVITEST undated', false, false${extra ? ', ' + extra.split('=')[1] : ''}) returning id \\gset e_`;

describe('is_dated: every existing entry stays dated', () => {
  // Phase 3 made the news stories undated on purpose; what must hold is that nothing with an event's layers is.
  it('NoEntryWithASignupOrAgenda_IsUndated', () => {
    const run = psql(`select count(*) from public.calendar_entries e where not e.is_dated
      and (exists (select 1 from public.event_signups s where s.calendar_entry_id = e.id)
        or exists (select 1 from public.meetings m where m.calendar_entry_id = e.id));`);
    expect(run.out.trim()).toBe('0');
  });

  it('ANewEntry_IsDatedByDefault', () => {
    const run = inTx(`insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-01', 'Day Activity / Outing', 'ZZVITEST default') returning is_dated;`);
    expect(run.out).toMatch(/^t$/m);
  });
});

describe('an undated post has no date-shaped fields', () => {
  it.each([
    ['an end date', `end_date=date '2031-05-02'`],
    ['a start time', `start_time=time '09:00'`],
    ['an end time', `end_time=time '10:00'`]
  ])('UndatedPost_CannotHave_%s', (_label, extra) => {
    expect(inTx(undated(extra)).out).toMatch(/calendar_entries_undated_shape/);
  });

  it('UndatedPost_CannotBeOnTheCalendar', () => {
    const run = inTx(`insert into public.calendar_entries (entry_date, category, title, is_dated, on_calendar) values (current_date, 'Scout News', 'ZZVITEST oncal', false, true);`);
    expect(run.out).toMatch(/calendar_entries_undated_shape/);
  });

  it('UndatedPost_CannotUseTheMeetingCategory', () => {
    const run = inTx(`insert into public.calendar_entries (entry_date, category, title, is_dated, on_calendar) values (current_date, 'Troop Meeting', 'ZZVITEST mtg', false, false);`);
    expect(run.out).toMatch(/meeting category needs a date/);
  });

  it('AProposal_CannotHaveADate', () => {
    const run = inTx(`insert into public.calendar_entries (entry_date, category, title, status) values (date '2031-05-01', 'Scout News', 'ZZVITEST proposal', 'pending');`);
    expect(run.out).toMatch(/calendar_entries_pending_undated/);
  });

  it('AProposal_CanBeSavedUndated', () => {
    const run = inTx(`insert into public.calendar_entries (entry_date, category, title, status, is_dated, on_calendar) values (current_date, 'Scout News', 'ZZVITEST proposal ok', 'pending', false, false) returning status;`);
    expect(run.out).toMatch(/^pending$/m);
  });

  it('ACategory_CannotBecomeTheMeetingCategory_WhileItHasUndatedPosts', () => {
    const run = inTx(`
      insert into public.calendar_categories (label, color, sort_order) values ('ZZVITEST cat', '#777777', 999);
      insert into public.calendar_entries (entry_date, category, title, is_dated, on_calendar) values (current_date, 'ZZVITEST cat', 'ZZVITEST in cat', false, false);
      update public.calendar_categories set behavior = 'meeting' where label = 'ZZVITEST cat';`);
    expect(run.out).toMatch(/meeting category needs a date/);
  });
});

describe('an undated post cannot own a dependent row', () => {
  // A BEFORE trigger runs before NOT NULL checks, so the FK column alone is enough to reach the refusal.
  it.each([
    ['event_signups', 'calendar_entry_id'],
    ['meetings', 'calendar_entry_id'],
    ['event_attendance', 'calendar_entry_id'],
    ['ledger_entries', 'calendar_entry_id'],
    ['event_card_payments', 'calendar_entry_id'],
    ['financial_transactions', 'calendar_entry_id'],
    ['reimbursement_requests', 'calendar_entry_id'],
    ['mm_menus', 'calendar_entry_id'],
    ['health_reminders_sent', 'event_id'],
    ['event_resources', 'calendar_entry_id']
  ])('UndatedPost_CannotOwnA_%s_Row', (table, col) => {
    // No semicolon after \\gset: psql would read it as part of the variable prefix.
    const run = inTx(`${undated()}\ninsert into public.${table} (${col}) values (:e_id);`);
    expect(run.out).toMatch(/has no date/);
  });

  it('ADatedEntry_CannotLoseItsDate_WhileItHasASignup', () => {
    const run = inTx(`
      insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-01', 'Day Activity / Outing', 'ZZVITEST has signup') returning id \\gset e_
      insert into public.event_signups (calendar_entry_id, deadline) values (:e_id, timestamptz '2031-04-25 21:00-05');
      update public.calendar_entries set is_dated = false, on_calendar = false where id = :e_id;`);
    expect(run.out).toMatch(/still has/);
  });

  // QA W4: the parent side, one dependent at a time. The row goes in with triggers off and every NOT NULL dropped (all
  // rolled back), so the test needs no table's full shape; the date removal then runs with triggers on.
  it.each([
    ['event_signups', 'calendar_entry_id', 'a signup'],
    ['meetings', 'calendar_entry_id', 'an agenda'],
    ['event_attendance', 'calendar_entry_id', 'attendance'],
    ['ledger_entries', 'calendar_entry_id', 'ledger credit'],
    ['event_card_payments', 'calendar_entry_id', 'card payments'],
    ['financial_transactions', 'calendar_entry_id', 'money'],
    ['reimbursement_requests', 'calendar_entry_id', 'reimbursements'],
    ['mm_menus', 'calendar_entry_id', 'a menu'],
    ['health_reminders_sent', 'event_id', 'health reminders'],
    ['event_resources', 'calendar_entry_id', 'resource links']
  ])('ADatedEntry_CannotLoseItsDate_WhileItHas_%s', (table, col, label) => {
    const run = inTx(`
      insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-01', 'Scout News', 'ZZVITEST dependent') returning id \\gset e_
      do $$ declare c record; begin
        for c in select attname from pg_attribute where attrelid = 'public.${table}'::regclass and attnum > 0 and attnotnull and not attisdropped
                   and attname not in ('id', '${col}') loop
          execute format('alter table public.${table} alter column %I drop not null', c.attname);
        end loop;
      end $$;
      set local session_replication_role = replica;
      insert into public.${table} (${col}) values (:e_id);
      set local session_replication_role = origin;
      update public.calendar_entries set is_dated = false, on_calendar = false where id = :e_id;`);
    expect(run.out).toContain(`This post still has ${label}, so it needs its date.`);
  });

  it('ADatedEntry_CanLoseItsDate_WhenNothingDependsOnIt', () => {
    const run = inTx(`
      insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-01', 'Scout News', 'ZZVITEST bare') returning id \\gset e_
      update public.calendar_entries set is_dated = false, on_calendar = false where id = :e_id returning is_dated;`);
    expect(run.out).toMatch(/^f$/m);
  });
});

describe('slugs: filled by the database, unique, frozen once published', () => {
  const slugOf = (inserts: string) => inTx(`${inserts}`);

  it('ANewEntry_GetsASlugFromItsTitle', () => {
    const run = slugOf(`insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-01', 'Social Event', 'ZZVITEST Café Night: Ollie''s Pick!') returning slug;`);
    expect(run.out).toMatch(/^zzvitest-cafe-night-ollies-pick$/m);
  });

  it('ASecondEntryWithTheSameTitle_GetsItsYear', () => {
    const run = slugOf(`
      insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-01', 'High Adventure', 'ZZVITEST Trek');
      insert into public.calendar_entries (entry_date, category, title) values (date '2032-05-01', 'High Adventure', 'ZZVITEST Trek') returning slug;`);
    expect(run.out).toMatch(/^zzvitest-trek-2032$/m);
  });

  it('ATitleThatAlreadyEndsInAYear_DoesNotRepeatIt', () => {
    const run = slugOf(`
      insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-01', 'High Adventure', 'ZZVITEST Trek 2031');
      insert into public.calendar_entries (entry_date, category, title) values (date '2031-06-01', 'High Adventure', 'ZZVITEST Trek 2031') returning slug;`);
    expect(run.out).toMatch(/^zzvitest-trek-2031-2$/m);
  });

  it('AMeeting_GetsItsDate', () => {
    const run = slugOf(`insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-04', 'Troop Meeting', 'ZZVITEST Meeting') returning slug;`);
    expect(run.out).toMatch(/^zzvitest-meeting-2031-05-04$/m);
  });

  it('TwoMeetingsOnOneDate_GetDifferentSlugs', () => {
    const run = slugOf(`
      insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-04', 'Troop Meeting', 'ZZVITEST Meeting');
      insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-04', 'Troop Meeting', 'ZZVITEST Meeting') returning slug;`);
    expect(run.out).toMatch(/^zzvitest-meeting-2031-05-04-2$/m);
  });

  it('ATitleWithNoLettersOrDigits_FallsBackToTheCategory', () => {
    const run = slugOf(`insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-01', 'Service Project', '!!!') returning slug;`);
    expect(run.out).toMatch(/^service-project(-2031)?(-\d+)?$/m);
  });

  it('ALongTitle_IsCutOnAWordBoundary', () => {
    const run = slugOf(`insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-01', 'Social Event', 'ZZVITEST ' || repeat('wonderful ', 12)) returning length(slug), slug;`);
    const [, len, slug] = run.out.match(/^(\d+)\|(.*)$/m) ?? [];
    expect([Number(len) <= 60, slug.endsWith('-')]).toEqual([true, false]);
  });

  // articles is read-only since Phase 3, and its slugs live on as the stories' slugs; a story's slug is never reused.
  it('AStorySlug_IsNotReused', () => {
    const run = slugOf(`
      insert into public.calendar_entries (entry_date, category, title, is_dated, on_calendar, slug) values (current_date, 'Scout News', 'x', false, false, 'zzvitest-shared-name');
      insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-01', 'Social Event', 'ZZVITEST Shared Name') returning slug;`);
    expect(run.out).toMatch(/^zzvitest-shared-name-2031$/m);
  });

  it('AReservedWord_IsNotUsedAsIs', () => {
    const run = slugOf(`insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-01', 'Social Event', 'Submit') returning slug;`);
    expect(run.out).toMatch(/^submit-2031$/m);
  });

  it('APublishedSlug_CannotChange', () => {
    const run = inTx(`
      insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-01', 'Social Event', 'ZZVITEST Frozen') returning id \\gset e_
      update public.calendar_entries set slug = 'zzvitest-other' where id = :e_id;`);
    expect(run.out).toMatch(/slug is fixed once published/);
  });

  it('ADraftSlug_CanChange', () => {
    const run = inTx(`
      insert into public.calendar_entries (entry_date, category, title, status) values (date '2031-05-01', 'Social Event', 'ZZVITEST Draft', 'draft') returning id \\gset e_
      update public.calendar_entries set slug = 'zzvitest-renamed' where id = :e_id returning slug;`);
    expect(run.out).toMatch(/^zzvitest-renamed$/m);
  });

  // QA N3: a slug named by hand meets the same rule as a generated one.
  it('AHandSetSlug_CannotBeAReservedWord', () => {
    const run = inTx(`insert into public.calendar_entries (entry_date, category, title, slug) values (date '2031-05-01', 'Social Event', 'ZZVITEST x', 'admin');`);
    expect(run.out).toMatch(/"admin" is taken or reserved/);
  });

  it('ADraftSlug_CannotBeRenamedToAnOldArticleAddress', () => {
    const run = inTx(`
      insert into public.calendar_entries (entry_date, category, title, status) values (date '2031-05-01', 'Social Event', 'ZZVITEST Draft', 'draft') returning id \\gset e_
      insert into public.calendar_entries (entry_date, category, title, status) values (date '2031-05-01', 'Social Event', 'ZZVITEST Owner', 'draft') returning id \\gset o_
      insert into public.post_redirects (old_article_id, old_slug, calendar_entry_id) values (-424242, 'zzvitest-old-article', :o_id);
      update public.calendar_entries set slug = 'zzvitest-old-article' where id = :e_id;`);
    expect(run.out).toMatch(/is taken or reserved/);
  });

  // QA N1: the old article addresses come from post_redirects (kept forever), not the articles table.
  it('AnOldArticleAddress_IsNotGivenToANewPost', () => {
    const run = inTx(`
      insert into public.calendar_entries (entry_date, category, title, status) values (date '2031-05-01', 'Social Event', 'ZZVITEST Owner', 'draft') returning id \\gset o_
      update public.calendar_entries set slug = 'zzvitest-owner-elsewhere' where id = :o_id;
      insert into public.post_redirects (old_article_id, old_slug, calendar_entry_id) values (-424243, 'zzvitest-was-an-article', :o_id);
      insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-01', 'Social Event', 'ZZVITEST Was An Article') returning slug;`);
    expect(run.out).toMatch(/^zzvitest-was-an-article-2031$/m);
  });

  it('APost_MayKeepTheOldArticleAddressThatIsItsOwn', () => {
    const run = inTx(`
      insert into public.calendar_entries (entry_date, category, title, status, slug) values (date '2031-05-01', 'Social Event', 'ZZVITEST Mine', 'draft', 'zzvitest-mine') returning id \\gset o_
      insert into public.post_redirects (old_article_id, old_slug, calendar_entry_id) values (-424244, 'zzvitest-mine', :o_id);
      update public.calendar_entries set title = 'ZZVITEST Mine, renamed' where id = :o_id returning slug;`);
    expect(run.out).toMatch(/^zzvitest-mine$/m);
  });

  it('EveryEntry_HasAUniqueSlug', () => {
    const run = psql(`select count(*) filter (where slug is null), count(*) - count(distinct slug) from public.calendar_entries;`);
    expect(run.out.trim()).toBe('0|0');
  });
});

describe('story fields', () => {
  it('Publishing_StampsPublishedAt', () => {
    const run = inTx(`
      insert into public.calendar_entries (entry_date, category, title, status) values (date '2031-05-01', 'Social Event', 'ZZVITEST pub', 'draft') returning id \\gset e_
      update public.calendar_entries set status = 'published' where id = :e_id returning published_at is not null;`);
    expect(run.out).toMatch(/^t$/m);
  });

  it('ADraft_HasNoPublishedAt', () => {
    const run = inTx(`insert into public.calendar_entries (entry_date, category, title, status) values (date '2031-05-01', 'Social Event', 'ZZVITEST draft2', 'draft') returning published_at is null;`);
    expect(run.out).toMatch(/^t$/m);
  });

  it('ExistingPublishedEntries_HavePublishedAt', () => {
    const run = psql(`select count(*) from public.calendar_entries where status = 'published' and published_at is null;`);
    expect(run.out.trim()).toBe('0');
  });

  it('ShowHero_DefaultsOn_AndAuthorRoleIsLeaderOrScout', () => {
    const run = inTx(`
      insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-01', 'Social Event', 'ZZVITEST hero') returning show_hero;
      insert into public.calendar_entries (entry_date, category, title, author_role) values (date '2031-05-01', 'Social Event', 'ZZVITEST role', 'parent');`);
    expect([/^t$/m.test(run.out), /calendar_entries_author_role_check/.test(run.out)]).toEqual([true, true]);
  });
});
