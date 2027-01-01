/**
 * /admin/finance/reconcile: Bank reconciliation, one row per month (Plans/Bank-Reconciliation.md).
 *
 * finance.manage or finance.view; only finance.manage uploads or changes anything (the actions check it again). For a
 * treasurer, opening the screen also matches whatever the Financial Ledger has gained since the last visit.
 */
import { requireAnyOf } from '@/lib/require-capability';
import { createAdminClient } from '@/lib/supabase/server';
import { settleRecon, viewRecon } from '@/lib/bank-recon-data';
import { buildList } from '@/lib/bank-recon-month';
import { PageTitle } from '../../_components/page-title';
import { MonthList } from './month-list';
import { UploadButton } from './upload-dialog';
import styles from './reconcile.module.css';

export const metadata = {
  title: 'Bank reconciliation — Troop 79'
};

export default async function ReconcilePage() {
  const actor = await requireAnyOf(['finance.manage', 'finance.view']);
  const canManage = actor.capabilities.has('finance.manage');
  const sb = createAdminClient();
  const rows = buildList(canManage ? await settleRecon(sb, actor.personId) : await viewRecon(sb));

  return (
    <>
      <PageTitle back={null} title="Bank reconciliation" sub="Compare each month’s bank transactions with the ledger and sort out what doesn’t agree.">
        {canManage && rows.length > 0 && <span className={styles.tap}><UploadButton /></span>}
      </PageTitle>
      <MonthList rows={rows} canManage={canManage} />
    </>
  );
}
