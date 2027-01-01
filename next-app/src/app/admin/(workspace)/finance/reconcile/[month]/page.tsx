/** /admin/finance/reconcile/2026-11: one month, bank against ledger (Plans/Bank-Reconciliation.md, "One month"). */
import { notFound } from 'next/navigation';
import { requireAnyOf } from '@/lib/require-capability';
import { createAdminClient } from '@/lib/supabase/server';
import { settleRecon, viewRecon } from '@/lib/bank-recon-data';
import { buildMonth, monthName } from '@/lib/bank-recon-month';
import { listBucketsAction } from '../../bucket-actions';
import { listTransactionKindsAction } from '../../actions';
import { MonthScreen } from './month-screen';

export async function generateMetadata({ params }: { params: Promise<{ month: string }> }) {
  const { month } = await params;
  return { title: `${/^\d{4}-\d{2}$/.test(month) ? monthName(month) : 'Bank'} reconciliation — Troop 79` };
}

export default async function ReconcileMonthPage({ params }: { params: Promise<{ month: string }> }) {
  const actor = await requireAnyOf(['finance.manage', 'finance.view']);
  const canManage = actor.capabilities.has('finance.manage');
  const { month } = await params;
  const sb = createAdminClient();
  const [data, buckets, kinds] = await Promise.all([canManage ? settleRecon(sb, actor.personId) : viewRecon(sb), listBucketsAction(), listTransactionKindsAction()]);
  const view = buildMonth(data, month);
  if (!view) notFound();
  return <MonthScreen key={month} view={view} canManage={canManage} buckets={buckets} kinds={kinds} />;
}
