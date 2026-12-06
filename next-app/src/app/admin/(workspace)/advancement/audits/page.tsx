/**
 * /admin/advancement/audits — Audits.
 *
 * Deterministic (no model, plain SQL scans), on-demand data-quality checks.
 * Each check is a self-contained module in `checks/` exporting
 * `run(supabase): Promise<Finding[]>` — add a new one here and it gets the
 * same section/card/sign-off UI for free. Nothing on this page is cached or
 * persisted; every check recomputes fresh on every page load.
 */

import { loadSignOffChoices } from '@/lib/sign-off-pickers';
import { createAdminClient } from '@/lib/supabase/server';
import { requireCapability } from '@/lib/require-capability';
import { loadAuditInput } from './audit-input';
import { AuditCard } from './audit-card';
import { DuplicateAuditCard } from './duplicate-audit-card';
import { ReconciliationFindingRow } from './reconciliation-finding-row';
import type { Finding } from './types';
import * as borRequirements from './checks/bor-requirements';
import * as activityThresholds from './checks/activity-thresholds';
import * as rankTimeInGrade from './checks/rank-time-in-grade';
import * as rankMeritBadges from './checks/rank-merit-badges';
import * as mbReadyToAward from './checks/mb-ready-to-award';
import * as rankPor from './checks/rank-por';
import * as serviceHours from './checks/service-hours';
import * as duplicateRecords from './checks/duplicate-records';
import * as attendanceReconciliation from './checks/attendance-reconciliation';
import styles from './audits.module.css';
import { PageTitle } from '../../_components/page-title';

export const metadata = {
  title: 'Audits — Troop 79'
};

type Check = {
  id: string;
  title: string;
  description: string;
  run: (input: Awaited<ReturnType<typeof loadAuditInput>>) => Promise<Finding[]>;
  /** The summary's count of what is missing; default "N requirements missing in total". */
  missingSummary?: (n: number) => string;
};

const CHECKS: readonly Check[] = [
  {
    id: 'mb-ready-to-award',
    title: 'Merit Badges Ready to Award',
    description:
      'Every requirement of a merit badge is signed off, but the badge itself isn’t recorded as earned, so it doesn’t count toward Star and Life, the Library, or Court of Honor. Check the counselor has signed the blue card before filling it in. The date defaults to the last requirement’s; change it to the blue card’s date if that differs.',
    run: mbReadyToAward.run,
    missingSummary: (n) => `${n} badge${n === 1 ? '' : 's'} to record`
  },
  {
    id: 'bor-requirements',
    title: 'Board of Review Requirements',
    description:
      'Board of Review is on record for a rank, but one or more of that rank’s own requirements have no ledger entry — invisible on the Clipboard until someone notices. The BoR being on record already means current_rank is correct; filling in a gap below only backfills the historical completeness record.',
    run: borRequirements.run
  },
  {
    id: 'activity-thresholds',
    title: 'Activity & Campout Thresholds',
    description:
      'A scout has logged enough activities and campouts to satisfy Tenderfoot 1a (1 campout, used as a readiness nudge — the stored requirement is actually a packing skill demo, not a count), Second Class 1a (5 activities, 3 campouts), or First Class 1a (10 activities, 6 campouts), but that requirement isn’t signed off yet. Runs regardless of Board of Review status — a proactive check that can catch the gap before the rank is otherwise complete.',
    run: activityThresholds.run
  },
  {
    id: 'rank-time-in-grade',
    title: 'Time in Rank',
    description:
      'A scout has been active long enough since their prior rank’s Board of Review to satisfy Star 1 (4 months since First Class), Life 1 (6 months since Star), or Eagle 1 (6 months since Life), but that requirement isn’t signed off yet. Purely calendar time from the rank_award date — the app has no leave-of-absence tracking.',
    run: rankTimeInGrade.run
  },
  {
    id: 'rank-merit-badges',
    title: 'Star & Life Merit Badge Counts',
    description:
      'A scout has earned enough merit badges to satisfy Star 3 (6 total, 4 Eagle-required) or Life 3 (11 total, 7 Eagle-required — "5 more" / "3 more" on top of Star), but that requirement isn’t signed off yet. Counts are cumulative totals across every earned badge, not gated on rank.',
    run: rankMeritBadges.run
  },
  {
    id: 'rank-por',
    title: 'Position of Responsibility',
    description:
      'A scout has logged a leadership position since earning the prior rank, satisfying Star 5 or Life 5 (Position of Responsibility), but that requirement isn’t signed off yet. Unlike the other checks above, this one requires the prior rank to already be earned — a POR term only counts toward the next rank if it happened on or after that Board of Review.',
    run: rankPor.run
  },
  {
    id: 'service-hours',
    title: 'Service Hours',
    description:
      'A scout has logged enough service hours for Tenderfoot 7b (1 hour), Second Class 8e (3 in all) or First Class 9d (6 in all), or six hours since earning the prior rank for Star 4 (since First Class) or Life 4 (since Star), but that requirement isn’t signed off yet. Life 4 also needs 3 conservation hours, which the ledger doesn’t record, so check those before signing.',
    run: serviceHours.run
  }
];

export default async function AuditsPage() {
  await requireCapability('advancement.write');
  const supabase = createAdminClient();
  const [input, leadersRes] = await Promise.all([
    loadAuditInput(supabase),
    loadSignOffChoices(supabase) // retired codes leave the picker
  ]);
  const [findingsByCheck, duplicateGroups, reconciliation] = await Promise.all([
    Promise.all(CHECKS.map((c) => c.run(input))),
    duplicateRecords.run(input),
    attendanceReconciliation.run(input)
  ]);
  const leaders = leadersRes;

  return (
    <>
      <PageTitle back={null}
        title="Audits"
        sub={
          <>
            Deterministic data-quality checks over the ledger &mdash; no model, just SQL.
            Recomputed fresh every time this page loads; nothing here is cached or persisted.
          </>
        }
      />

      <DuplicateSection groups={duplicateGroups} />

      <ReconciliationSection findings={reconciliation} />

      {CHECKS.map((check, i) => (
        <AuditSection
          key={check.id}
          title={check.title}
          description={check.description}
          findings={findingsByCheck[i]}
          missingSummary={check.missingSummary}
          leaders={leaders}
        />
      ))}

    </>
  );
}

function DuplicateSection({ groups }: { groups: duplicateRecords.DuplicateGroup[] }) {
  const recordCount = groups.reduce((sum, g) => sum + g.records.length, 0);
  const scoutCount = new Set(groups.map((g) => g.scoutId)).size;

  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>Duplicate Ledger Records</h2>
      <p className={styles.sectionDesc}>
        A scout has more than one ledger entry for what looks like the same advancement, award, merit badge,
        or campout &mdash; usually a Fast Entry double-click or a re-import, not a second real occurrence.
        Recurring named events (e.g. an annual campout) only count as duplicates on the same date; a repeat
        on a different date is a real, separate occurrence. The oldest record is selected to keep by default
        &mdash; pick a different one before resolving if it isn&rsquo;t the right one.
      </p>

      {groups.length === 0 ? (
        <div className={styles.empty}>No duplicates found.</div>
      ) : (
        <>
          <div className={styles.summary}>
            <strong>{groups.length}</strong> duplicate group{groups.length === 1 ? '' : 's'} across{' '}
            <strong>{scoutCount}</strong> scout{scoutCount === 1 ? '' : 's'} &mdash; <strong>{recordCount}</strong>{' '}
            record{recordCount === 1 ? '' : 's'} involved.
          </div>
          <div className={styles.list}>
            {groups.map((g) => (
              <DuplicateAuditCard key={g.key} group={g} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function AuditSection({
  title,
  description,
  findings,
  missingSummary,
  leaders
}: {
  title: string;
  description: string;
  findings: Finding[];
  missingSummary?: (n: number) => string;
  leaders: { code: string; name: string }[];
}) {
  const totalMissing = findings.reduce((sum, f) => sum + f.missing.length, 0);
  const scoutCount = new Set(findings.map((f) => f.scoutId)).size;

  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>{title}</h2>
      <p className={styles.sectionDesc}>{description}</p>

      {findings.length === 0 ? (
        <div className={styles.empty}>No inconsistencies found.</div>
      ) : (
        <>
          <div className={styles.summary}>
            <strong>{findings.length}</strong> finding{findings.length === 1 ? '' : 's'} across{' '}
            <strong>{scoutCount}</strong> scout{scoutCount === 1 ? '' : 's'} &mdash;{' '}
            {missingSummary ? (
              <strong>{missingSummary(totalMissing)}</strong>
            ) : (
              <>
                <strong>{totalMissing}</strong> requirement{totalMissing === 1 ? '' : 's'} missing in total
              </>
            )}
            .
          </div>
          <div className={styles.list}>
            {findings.map((f) => (
              <AuditCard key={`${f.checkId}-${f.scoutId}-${f.groupLabel}`} finding={f} leaders={leaders} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

/**
 * Roll Call vs. the ledger.
 *
 * Each finding means the two tables disagree, and originally this section
 * stayed read-only on the reasoning that there's no obviously-right row to
 * keep. That's still true for two of the four kinds — credit_orphaned and
 * qty_mismatch offer BOTH choices rather than one being guessed — but
 * credit_missing and date_drift each have exactly one right answer (write
 * what Roll Call should have written; follow the event's own date), so those
 * resolve in one click. See ReconciliationFindingRow and audits/actions.ts.
 */
function ReconciliationSection({
  findings
}: {
  findings: attendanceReconciliation.ReconciliationFinding[];
}) {
  const byKind = new Map<attendanceReconciliation.ReconciliationKind, typeof findings>();
  for (const f of findings) {
    const list = byKind.get(f.kind) ?? [];
    list.push(f);
    byKind.set(f.kind, list);
  }

  return (
    <section className={styles.section}>
      <h2 className={styles.sectionTitle}>Roll Call &amp; Ledger Reconciliation</h2>
      <p className={styles.sectionDesc}>
        Marking someone present writes their advancement credit automatically, across two tables.
        This checks that the two still agree. Credit entered by hand through Fast Entry is
        deliberately ignored &mdash; only rows stamped with a calendar entry are compared, so a
        decade of historical entries stays out of the way.
      </p>

      {findings.length === 0 ? (
        <div className={styles.empty}>Roll Call and the ledger agree.</div>
      ) : (
        <>
          <div className={styles.summary}>
            <strong>{findings.length}</strong> discrepanc{findings.length === 1 ? 'y' : 'ies'} found.
          </div>
          {[...byKind.entries()].map(([kind, list]) => (
            <div key={kind} className={styles.list}>
              <div className={styles.card}>
                <div className={styles.cardHeader}>
                  <strong>{attendanceReconciliation.RECONCILIATION_LABEL[kind]}</strong>
                  <span className={styles.rankTag}>{list.length}</span>
                </div>
                <ul className={styles.missingList}>
                  {list.map((f) => (
                    <ReconciliationFindingRow key={f.key} finding={f} />
                  ))}
                </ul>
              </div>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
