/**
 * /admin/secret-santa: the leader's side of the scouts' gift exchange (Plans/Secret-Santa.md). Set it up, open
 * joining, see who is in and what they wrote, draw, reveal, send the two emails.
 *
 * Needs secret_santa.manage. Two tabs (?tab=): This season, which never reads who has whom (loadAdminView never
 * touches the matches; the only way to that list is "Show matches", which takes a reason and is logged), and Past
 * seasons, a closed exchange view only, whose matches are read through the same audited function.
 */
import { requireCapability } from '@/lib/require-capability';
import { createAdminClient } from '@/lib/supabase/server';
import { loadAdminView, loadClosedExchanges, loadCurrentExchange, loadPastSeason } from '@/lib/secret-santa';
import { lastSantaSends, santaPageUrl } from '@/lib/secret-santa-email';
import { defaultWording } from '@/lib/secret-santa-wording';
import { centralToday, instantToCentral } from '@/lib/dates';
import { datedEntries } from '@/lib/dated-entries';
import { fmtDate, fmtDateTime } from '@/lib/format-date';
import { PageTitle } from '../_components/page-title';
import { TabStrip } from '../_components/tab-strip';
import { PastSeasonView } from './past-season-view';
import { SantaWorkspace, type LastSent, type PostOption, type SetupDraft } from './santa-workspace';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Secret Santa — Troop 79 Admin'
};

export default async function SecretSantaAdminPage({ searchParams }: { searchParams: Promise<{ tab?: string; season?: string }> }) {
  const who = await requireCapability('secret_santa.manage');
  const sb = createAdminClient();
  const params = await searchParams;
  const closed = await loadClosedExchanges(sb);

  if (params.tab === 'past') {
    const chosen = closed.find((e) => String(e.id) === params.season) ?? closed[0] ?? null;
    const season = chosen ? await loadPastSeason(sb, chosen, { personId: who.personId, label: who.label }) : null;
    return (
      <>
        <PageTitle back={null} title="Secret Santa" sub="Closed seasons, view only: who gave to whom. Opening one is logged." />
        <SantaTabs active="past" pastCount={closed.length} />
        <PastSeasonView seasons={closed} season={season} />
      </>
    );
  }

  const exchange = await loadCurrentExchange(sb);
  const view = exchange ? await loadAdminView(sb, exchange) : null;

  const { data: upcoming } = await datedEntries(sb, 'id, title, entry_date').gte('entry_date', centralToday()).order('entry_date').limit(60);
  const posts: PostOption[] = ((upcoming ?? []) as unknown as { id: number; title: string; entry_date: string }[]).map((p) => ({ id: p.id, label: `${p.title} (${fmtDate(p.entry_date)})` }));
  if (view?.party && exchange?.postId != null && !posts.some((p) => p.id === exchange.postId)) {
    posts.unshift({ id: exchange.postId, label: `${view.party.title} (${fmtDate(view.party.date)})` });
  }

  // When each email last went out and who it missed, from the audit trail, so nobody sends one twice by accident.
  const sends = exchange ? await lastSantaSends(sb, exchange.id) : { join: null, ready: null };
  const lastSent: LastSent = {
    join: sends.join && { at: fmtDateTime(sends.join.at), missed: sends.join.missed.length },
    ready: sends.ready && { at: fmtDateTime(sends.ready.at), missed: sends.ready.missed.length }
  };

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
      <PageTitle back={null} title="Secret Santa" sub="The scouts’ gift exchange. This tab never shows who has whom: that takes Show matches, with a reason, and is logged." />
      <SantaTabs active="current" pastCount={closed.length} />
      <SantaWorkspace key={exchange?.id ?? 'new'} view={view} posts={posts} setup={setup} lastSent={lastSent} pageUrl={santaPageUrl()} />
    </>
  );
}

function SantaTabs({ active, pastCount }: { active: 'current' | 'past'; pastCount: number }) {
  return (
    <TabStrip
      ariaLabel="Secret Santa"
      activeKey={active}
      items={[
        { key: 'current', label: 'This season', href: '/admin/secret-santa' },
        { key: 'past', label: 'Past seasons', count: pastCount, href: '/admin/secret-santa?tab=past' }
      ]}
    />
  );
}
