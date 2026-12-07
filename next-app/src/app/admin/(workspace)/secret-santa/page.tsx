/**
 * /admin/secret-santa: the leader's side of the scouts' gift exchange (Plans/Secret-Santa.md). Set it up, open
 * joining, see who is in and what they wrote, draw, reveal, send the two emails.
 *
 * Needs secret_santa.manage. Nothing loaded here reads who has whom (loadAdminView never touches the matches);
 * the only way to that list is "Show matches", which takes a reason and is logged.
 */
import { requireCapability } from '@/lib/require-capability';
import { createAdminClient } from '@/lib/supabase/server';
import { loadAdminView, loadCurrentExchange } from '@/lib/secret-santa';
import { santaPageUrl } from '@/lib/secret-santa-email';
import { defaultWording } from '@/lib/secret-santa-wording';
import { centralToday, instantToCentral } from '@/lib/dates';
import { datedEntries } from '@/lib/dated-entries';
import { fmtDate, fmtDateTime } from '@/lib/format-date';
import { PageTitle } from '../_components/page-title';
import { SantaWorkspace, type PostOption, type SetupDraft } from './santa-workspace';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Secret Santa — Troop 79 Admin'
};

export default async function SecretSantaAdminPage() {
  await requireCapability('secret_santa.manage');
  const sb = createAdminClient();
  const exchange = await loadCurrentExchange(sb);
  const view = exchange ? await loadAdminView(sb, exchange) : null;

  const { data: upcoming } = await datedEntries(sb, 'id, title, entry_date').gte('entry_date', centralToday()).order('entry_date').limit(60);
  const posts: PostOption[] = ((upcoming ?? []) as unknown as { id: number; title: string; entry_date: string }[]).map((p) => ({ id: p.id, label: `${p.title} (${fmtDate(p.entry_date)})` }));
  if (view?.party && exchange?.postId != null && !posts.some((p) => p.id === exchange.postId)) {
    posts.unshift({ id: exchange.postId, label: `${view.party.title} (${fmtDate(view.party.date)})` });
  }

  // When each email last went out, from the audit trail, so nobody sends one twice by accident.
  const lastSent: { join: string | null; ready: string | null } = { join: null, ready: null };
  if (exchange) {
    const { data: sent } = await sb.from('audit_log').select('occurred_at, details').eq('area', 'secret_santa').eq('action', 'email').eq('entity_id', String(exchange.id)).order('occurred_at', { ascending: false }).limit(20);
    for (const row of (sent ?? []) as { occurred_at: string; details: { kind?: string } | null }[]) {
      const kind = row.details?.kind;
      if (kind === 'join' || kind === 'ready') lastSent[kind] ??= fmtDateTime(row.occurred_at);
    }
  }

  const join = instantToCentral(exchange?.joinClosesAt);
  const shown = instantToCentral(exchange?.revealAt);
  const setup: SetupDraft = {
    name: exchange?.name ?? `Secret Santa ${centralToday().slice(0, 4)}`,
    postId: exchange?.postId != null ? String(exchange.postId) : '',
    budgetMin: exchange ? String(exchange.budgetMinCents / 100) : '20',
    budgetMax: exchange ? String(exchange.budgetMaxCents / 100) : '25',
    joinDate: join.date,
    joinTime: join.time || '21:00',
    revealDate: shown.date,
    revealTime: shown.time || '07:00',
    // The words of both emails: the leader's own, or the default they start from.
    join: exchange?.wording.join ?? defaultWording('join', exchange?.revealAt != null),
    ready: exchange?.wording.ready ?? defaultWording('ready', exchange?.revealAt != null)
  };

  return (
    <>
      <PageTitle back={null} title="Secret Santa" sub="The scouts’ gift exchange. This screen never shows who has whom: that takes Show matches, with a reason, and is logged." />
      <SantaWorkspace key={exchange?.id ?? 'new'} view={view} posts={posts} setup={setup} lastSent={lastSent} pageUrl={santaPageUrl()} />
    </>
  );
}
