/**
 * Check: every requirement of a merit badge is on the ledger, but the badge
 * itself has no `merit_badge_award` row (Patrick, 2026-12-06 — a dozen
 * scouts finished all of Climbing and nothing flagged it).
 *
 * The award row is what everything else counts: Star/Life merit badge
 * totals, the Library's "earned" list, Court of Honor, Scoutbook export. A
 * badge left at "all requirements done" is invisible to all of them.
 *
 * "Complete" follows the catalog tree's complete_rule (all | any | n-of),
 * using the same evaluator as the Library's progress grid
 * (`evaluateRequirement`), so this check and the grid can never disagree. A
 * parent signed off as a whole counts as met. Badges with no requirements
 * in the catalog are skipped: there is nothing to judge.
 *
 * The Fill In date defaults to the last requirement's date. The counselor's
 * blue-card date is the real award date, so the leader confirms it before
 * saving.
 */

import { buildReqTree } from '@/lib/mb-helpers';
import { evaluateRequirement, type RuleNode } from '@/lib/mb-progress-grid';
import { fmtDate } from '@/lib/format-date';
import { mbIdFromAwardCode } from '@/lib/scout-detail';
import type { MeritBadgeRequirement } from '@/lib/supabase/types';
import type { Finding } from '../types';
import { activeScouts, ledgerOfKind, type AuditInput, type AuditLedgerRow } from '../audit-input';

export interface MbCatalog {
  badges: { id: string; name: string; eagle: boolean }[];
  requirements: MeritBadgeRequirement[];
}

export async function run(input: AuditInput): Promise<Finding[]> {
  const [badgesRes, reqsRes] = await Promise.all([
    input.supabase.from('merit_badges').select('id, name, eagle'),
    input.supabase
      .from('merit_badge_requirements')
      .select('id, mb_id, parent_id, code, label, complete_rule, complete_n, sort_order')
  ]);
  return findReadyBadges(input, {
    badges: (badgesRes.data ?? []) as MbCatalog['badges'],
    requirements: (reqsRes.data ?? []) as MeritBadgeRequirement[]
  });
}

/**
 * The badge a requirement code belongs to: the LONGEST catalog id that is a
 * dash-prefix of it, as the mb_progress view matches. Badge ids carry dashes
 * (first-aid) and so do some requirement codes (Archery's 5a-a), so neither
 * the first nor the last dash is safe on its own.
 */
export function catalogMbId(code: string, catalogIds: ReadonlyMap<string, unknown>): string | null {
  for (let i = code.lastIndexOf('-'); i > 0; i = code.lastIndexOf('-', i - 1)) {
    const prefix = code.slice(0, i);
    if (catalogIds.has(prefix)) return prefix;
  }
  return null;
}

/** An award row's label, as Fast Entry writes it (fast-entry/picker-types mbAwardItem). */
export const mbAwardLabel = (name: string, eagle: boolean) => `${name} — Merit Badge Earned${eagle ? ' ★' : ''}`;

/** Pure core: the snapshot plus the catalog in, findings out. */
export function findReadyBadges(input: AuditInput, catalog: MbCatalog): Finding[] {
  const badgeBy = new Map(catalog.badges.map((b) => [b.id, b]));
  const rowsByMb = new Map<string, MeritBadgeRequirement[]>();
  for (const r of catalog.requirements) {
    const list = rowsByMb.get(r.mb_id) ?? [];
    list.push(r);
    rowsByMb.set(r.mb_id, list);
  }
  const treeByMb = new Map<string, RuleNode[]>();
  for (const [mbId, rows] of rowsByMb) treeByMb.set(mbId, buildReqTree(rows));

  const awarded = new Set<string>();
  for (const row of ledgerOfKind(input.ledger, ['merit_badge_award'])) {
    const mbId = mbIdFromAwardCode(row.code);
    if (mbId) awarded.add(`${row.scout_id}|||${mbId}`);
  }

  // scout|||mb -> that badge's requirement rows for that scout
  const reqRows = new Map<string, AuditLedgerRow[]>();
  for (const row of ledgerOfKind(input.ledger, ['merit_badge_requirement'])) {
    const mbId = catalogMbId(row.code, treeByMb);
    if (!mbId) continue;
    const key = `${row.scout_id}|||${mbId}`;
    const list = reqRows.get(key) ?? [];
    list.push(row);
    reqRows.set(key, list);
  }

  const scoutName = new Map(activeScouts(input.scouts).map((s) => [s.id, s.display_name]));
  const findings: Finding[] = [];
  for (const [key, rows] of reqRows) {
    if (awarded.has(key)) continue;
    const [scoutId, mbId] = key.split('|||');
    if (!scoutName.has(scoutId)) continue; // inactive or unknown scout
    const tree = treeByMb.get(mbId)!;
    if (tree.length === 0) continue;

    const prefix = `${mbId}-`;
    const done = new Set(rows.map((r) => r.code.slice(prefix.length)));
    if (!tree.every((top) => evaluateRequirement(top, done).met)) continue;

    const lastDate = rows.map((r) => r.date).sort().at(-1)!;
    const signers = [...new Set(rows.map((r) => r.by).filter((b): b is string => !!b))].sort();
    const name = badgeBy.get(mbId)?.name ?? mbId;
    findings.push({
      checkId: 'mb-ready-to-award',
      scoutId,
      scoutName: scoutName.get(scoutId)!,
      groupLabel: name,
      contextLine: `All ${tree.length} requirement${tree.length === 1 ? '' : 's'} met · last signed ${fmtDate(lastDate)}`,
      qualifyingDate: lastDate,
      detailLines: signers.length ? [`Requirements signed by ${signers.join(', ')}`] : undefined,
      missing: [
        {
          code: `MB:${mbId}`,
          shortCode: 'Award',
          label: mbAwardLabel(name, badgeBy.get(mbId)?.eagle ?? false),
          parentCode: null,
          parentLabel: null,
          kind: 'merit_badge_award'
        }
      ]
    });
  }

  findings.sort((a, b) => a.groupLabel.localeCompare(b.groupLabel) || a.scoutName.localeCompare(b.scoutName));
  return findings;
}
