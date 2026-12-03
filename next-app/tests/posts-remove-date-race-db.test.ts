import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';

/**
 * QA W2: Remove the date and a new dependent row at the same moment. Without a lock each saw the other's old state and
 * both committed, leaving an undated post that owns a row. Two real sessions: a leader's Remove the date holds its row
 * open, a resource link is added meanwhile, and the add must wait and then be refused. Test-owned row, deleted after.
 */
const CONTAINER = 'supabase_db_Troop-79';
const psqlArgs = ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-tA'];

function psql(sql: string): string {
  return execFileSync('docker', psqlArgs, { input: sql }).toString();
}

function session(sql: string): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    const p = spawn('docker', psqlArgs);
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ ok: code === 0, out }));
    p.stdin.end(sql);
  });
}

let id = 0;

beforeAll(() => {
  id = Number(
    psql(`insert into public.calendar_entries (entry_date, category, title) values (date '2031-05-01', 'Scout News', 'ZZVITEST race ${process.pid}') returning id;`)
      .trim()
      .split('\n')[0]
  );
});

afterAll(() => {
  if (id) psql(`delete from public.event_resources where calendar_entry_id = ${id}; delete from public.calendar_entries where id = ${id};`);
});

describe('Remove the date racing a new dependent row', () => {
  it('TheRowAddedMeanwhile_IsRefused_OnceTheDateIsGone', async () => {
    const leader = session(`begin;
      update public.calendar_entries set is_dated = false, on_calendar = false where id = ${id};
      select pg_sleep(2);
      commit;`);
    await new Promise((r) => setTimeout(r, 700));
    const family = await session(`insert into public.event_resources (calendar_entry_id, label, url) values (${id}, 'ZZVITEST', 'https://example.org');`);
    const leaderDone = await leader;
    const state = psql(`select is_dated, (select count(*) from public.event_resources where calendar_entry_id = ${id}) from public.calendar_entries where id = ${id};`).trim();
    expect({ leader: leaderDone.ok, refused: /has no date/.test(family.out), state }).toEqual({ leader: true, refused: true, state: 'f|0' });
  }, 20_000);
});
