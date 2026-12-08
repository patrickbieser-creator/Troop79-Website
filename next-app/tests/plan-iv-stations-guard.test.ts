import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Meeting Plan IV's plan of record: "Station rotations untouched: a Stations meeting keeps the III screen; guard test
 * that the rotation tables/RPCs do not change." Every Plan IV migration may READ the rotation tables (a Stations
 * meeting refuses the card plan) but never alters, replaces, drops or writes them.
 */
const DIR = path.resolve(__dirname, '../supabase/migrations');
const PLAN_IV = /^2027\d{10}_(meeting_plan_cards|plan_cards_apply|plan_cluster_teachers|plan_cards_stations)\.sql$/;
const ROTATION = '(meeting_rotations|meeting_rotation_stations|meeting_rotation_moves|meeting_set_rotation|meeting_order_stations)';
const TOUCH = [
  new RegExp(`alter\\s+table\\s+(if\\s+exists\\s+)?(public\\.)?${ROTATION}\\b`, 'i'),
  new RegExp(`drop\\s+(table|function)\\s+(if\\s+exists\\s+)?(public\\.)?${ROTATION}\\b`, 'i'),
  new RegExp(`create\\s+(or\\s+replace\\s+)?(function|table|trigger)\\s+(public\\.)?${ROTATION}\\b`, 'i'),
  new RegExp(`(insert\\s+into|update|delete\\s+from)\\s+(public\\.)?${ROTATION}\\b`, 'i'),
  new RegExp(`create\\s+trigger\\s+\\w+[^;]*\\bon\\s+(public\\.)?${ROTATION}\\b`, 'i')
];

const files = readdirSync(DIR).filter((f) => PLAN_IV.test(f));

describe('Meeting Plan IV leaves station rotations alone', () => {
  it('FindsEveryPlanIvMigration', () => {
    expect(files.length).toBe(4);
  });

  it('NoPlanIvMigration_ChangesARotationTableOrRpc', () => {
    const hits = files.flatMap((f) => {
      // merge_people and meeting_board_stamp are re-issued from their live bodies (the plan of record says so), which
      // carry Planner III's own rotation lines verbatim: those two bodies are not Plan IV's statements.
      const sql = readFileSync(path.join(DIR, f), 'utf8')
        .replace(/--[^\n]*/g, '')
        .replace(/create\s+or\s+replace\s+function\s+(public\.)?(merge_people|meeting_board_stamp)\b[\s\S]*?\$(\w*)\$[\s\S]*?\$\3\$/gi, '');
      return TOUCH.filter((re) => re.test(sql)).map((re) => `${f}: ${re.source.slice(0, 30)}`);
    });
    expect(hits).toEqual([]);
  });

  it('TheGuard_CatchesAWrite', () => {
    expect(TOUCH.some((re) => re.test('update public.meeting_rotations set stations_on = false'))).toBe(true);
  });
});
