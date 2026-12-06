/**
 * Catch it at entry (Patrick, 2026-12-06): after a Fast Entry save, the merit badges that save just completed for a
 * scout who has no award yet. The leader is offered the award in one click (badge-complete-offer.tsx); dismissing it
 * leaves the badge to the Merit Badges Ready to Award audit.
 *
 * "Complete" is the audit's own rule (audits/checks/mb-ready-to-award findReadyBadges, the progress grid's evaluator),
 * run over a ledger slice of just the scouts and badges this save touched, so the two agree on what "complete" means.
 * One deliberate difference: the audit lists active scouts only, and this tells a leader entering for an inactive
 * scout too. A badge that was already complete before this save is the audit's to report, not this save's.
 *
 * Server-only, service role; the calling action has already gated. A failure here never fails the save: it reports
 * nothing and the audit still catches the badge.
 */
import type { createAdminClient } from '@/lib/supabase/server';
import { fetchAllRows } from '@/lib/supabase/paginate';
import type { MeritBadgeRequirement } from '@/lib/supabase/types';
import { catalogMbId, findReadyBadges } from '../audits/checks/mb-ready-to-award';
import type { AuditLedgerRow } from '../audits/audit-input';

export interface CompletedBadge {
  scoutId: string;
  scoutName: string;
  mbId: string;
  mbName: string;
  /** The award row's code and label, ready to save: 'MB:basketry', 'Basketry — Merit Badge Earned'. */
  code: string;
  label: string;
}

type Supabase = ReturnType<typeof createAdminClient>;

export async function badgesCompletedBy(supabase: Supabase, saved: readonly { scout_id: string; kind: string; code: string }[]): Promise<CompletedBadge[]> {
  try {
    const reqRows = saved.filter((r) => r.kind === 'merit_badge_requirement');
    if (!reqRows.length) return [];
    const { data: badgeData, error: badgeError } = await supabase.from('merit_badges').select('id, name, eagle');
    if (badgeError) return [];
    const badges = (badgeData ?? []) as { id: string; name: string; eagle: boolean }[];
    const badgeIds = new Map(badges.map((b) => [b.id, b]));

    const touched = new Set<string>(); // scout|||mb
    for (const r of reqRows) {
      const mbId = catalogMbId(r.code, badgeIds);
      if (mbId) touched.add(`${r.scout_id}|||${mbId}`);
    }
    if (!touched.size) return [];
    const scoutIds = [...new Set([...touched].map((k) => k.split('|||')[0]))];
    const mbIds = [...new Set([...touched].map((k) => k.split('|||')[1]))];

    const [reqsRes, scoutsRes, ledger] = await Promise.all([
      supabase.from('merit_badge_requirements').select('id, mb_id, parent_id, code, label, complete_rule, complete_n, sort_order').in('mb_id', mbIds),
      supabase.from('scouts').select('id, display_name, person_id').in('id', scoutIds),
      fetchAllRows<AuditLedgerRow>((from, to) =>
        supabase
          .from('reportable_ledger')
          .select('id, scout_id, kind, code, label, date, by, qty, unit, notes, entered_by, entered_at, calendar_entry_id')
          .in('scout_id', scoutIds)
          .in('kind', ['merit_badge_requirement', 'merit_badge_award'])
          .order('id')
          .range(from, to)
      )
    ]);
    if (reqsRes.error || scoutsRes.error) return [];
    const scouts = ((scoutsRes.data ?? []) as { id: string; display_name: string; person_id: number | null }[]).map((s) => ({ ...s, active: true }));

    const findings = findReadyBadges(
      { supabase, scouts, rankRequirements: [], ledger },
      { badges: badges.filter((b) => mbIds.includes(b.id)), requirements: (reqsRes.data ?? []) as MeritBadgeRequirement[] }
    );
    return findings.flatMap((f) => {
      const award = f.missing[0];
      const mbId = award.code.slice(3);
      return touched.has(`${f.scoutId}|||${mbId}`) ? [{ scoutId: f.scoutId, scoutName: f.scoutName, mbId, mbName: f.groupLabel, code: award.code, label: award.label }] : [];
    });
  } catch {
    return [];
  }
}
