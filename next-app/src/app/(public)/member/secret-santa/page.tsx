/**
 * /member/secret-santa: the scouts' gift exchange (Plans/Secret-Santa.md). A scout joins for themself, a parent
 * for the scouts in their household; each writes a wishlist. After a leader draws and reveals, each scout taking
 * part sees the one scout they are buying for, as first name and last initial, with that scout's wishlist.
 *
 * Access is a VERIFIED identity with a current sign-in (the troop password is not enough).
 *
 * Leader View-as mode (?viewScout=): status only. The page branches BEFORE any match is read: loadCards is
 * called with withMatches false, which never touches ss_assignments. A leader who needs the list uses the
 * audited "Show matches" on the admin screen.
 */
import { getIdentitySessionIfValid } from '@/lib/family-access';
import { isEpochCurrent } from '@/lib/identity-session';
import { createAdminClient } from '@/lib/supabase/server';
import { loadProxyFamily, resolveMemberViewer } from '@/lib/member-viewer';
import { loadCards, loadCurrentExchange, loadFamilyPool, loadParty, loadPool } from '@/lib/secret-santa';
import { budgetLabel, joinIsOpen, matchesAreOut } from '@/lib/secret-santa-shared';
import { fmtClock, fmtDay } from '@/lib/format-date';
import { postPath } from '@/lib/post-paths';
import Link from 'next/link';
import { PageHeader } from '@/app/_components/page-header';
import { PageShell } from '@/app/_components/page-shell';
import { Button } from '@/app/_components/button';
import { MemberProxyBanner } from '../member-proxy-banner';
import memberStyles from '../member.module.css';
import { ScoutCard, type CardCopy, type ScoutCardData } from './scout-card';
import styles from './secret-santa.module.css';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Secret Santa — Scout Troop 79'
};

export default async function SecretSantaPage({ searchParams }: { searchParams: Promise<{ viewScout?: string }> }) {
  const { viewScout } = await searchParams;
  const sb = createAdminClient();
  const viewer = await resolveMemberViewer(sb, viewScout);
  const proxy = viewer.kind === 'proxy' ? viewer : null;
  const session = await getIdentitySessionIfValid();

  if (viewer.kind === 'proxy-available') {
    return (
      <>
        <PageHeader kicker="Members" title="Secret Santa" />
        <PageShell>
          <MemberProxyBanner viewer={viewer} />
        </PageShell>
      </>
    );
  }

  if (!proxy && (!session || !(await isEpochCurrent(sb, session)))) {
    return (
      <>
        <PageHeader kicker="Members" title="Sign In" />
        <PageShell width="narrow">
          <div className={memberStyles.gate}>
            <p>Sign in to join the scouts&rsquo; Secret Santa. A scout can sign in and join, or a parent can do it for them.</p>
            <p>
              <Button variant="primary" href={`/signin?next=${encodeURIComponent('/member/secret-santa')}`}>
                Sign in
              </Button>
            </p>
          </div>
        </PageShell>
      </>
    );
  }

  const exchange = await loadCurrentExchange(sb);
  if (!exchange || exchange.status === 'draft') {
    return (
      <>
        <PageHeader kicker="Members" title="Secret Santa" />
        <PageShell>
          <MemberProxyBanner viewer={viewer} />
          <p className={memberStyles.intro}>Secret Santa isn&rsquo;t open right now. A leader will send word when it is.</p>
        </PageShell>
      </>
    );
  }

  const scouts = proxy ? await loadPool(sb, (await loadProxyFamily(proxy.personId)).personIds) : await loadFamilyPool(sb, session!);
  // View-as mode never reads a match.
  const cards = await loadCards(sb, exchange, scouts, { withMatches: !proxy });
  const party = await loadParty(sb, exchange.postId);
  const partyText = party ? `the ${party.title} on ${fmtDay(party.date)}` : 'the party';
  const now = new Date();
  const copy: CardCopy = {
    budget: budgetLabel(exchange),
    joinBy: `${fmtDay(exchange.joinClosesAt)} at ${fmtClock(exchange.joinClosesAt)}`,
    revealDay: exchange.revealAt ? fmtDay(exchange.revealAt) : null,
    party: partyText,
    joinClosed: !joinIsOpen(exchange, now),
    revealed: matchesAreOut(exchange)
  };
  const selfIsScout = !proxy && session!.subjectKind === 'scout';
  const data: ScoutCardData[] = cards.map((c) => ({
    personId: c.scout.personId,
    name: c.scout.name,
    status: c.participant?.status === 'active' ? 'active' : c.participant?.status === 'dropped' ? 'dropped' : 'none',
    // A leader viewing as the family sees who joined, not what they wrote.
    wishlist: proxy ? '' : (c.participant?.wishlist ?? ''),
    avoid: proxy ? '' : (c.participant?.avoid ?? ''),
    canJoin: c.canJoin,
    canEdit: c.canEdit,
    canWithdraw: c.canWithdraw,
    match: c.match
  }));

  return (
    <>
      <div className={styles.screenOnly}>
        <PageHeader kicker="Members" title="Secret Santa" />
      </div>
      <PageShell>
        <div className={styles.screenOnly}>
          <MemberProxyBanner viewer={viewer} />
          <p className={memberStyles.intro}>
            Each scout who joins is given one other scout to buy a gift for, and brings it wrapped to{' '}
            {party?.slug ? <Link href={postPath(party.slug)}>{partyText}</Link> : partyText}. Nobody knows who has them until the gifts are opened.
          </p>
          <ul className={styles.facts}>
            <li>
              <strong>Gift budget:</strong> {copy.budget}
            </li>
            <li>
              <strong>Join by:</strong> {copy.joinBy}
            </li>
            {copy.revealDay && (
              <li>
                <strong>Matches come out:</strong> {copy.revealDay}
              </li>
            )}
          </ul>
        </div>
        {data.length === 0 ? (
          <p className={memberStyles.note}>Secret Santa is for scouts, and we don&rsquo;t have a scout or Webelos on file in your household. If that&rsquo;s wrong, tell a leader.</p>
        ) : (
          <div className={styles.list} data-santa-cards>
            {data.map((scout) => (
              <ScoutCard key={scout.personId} scout={scout} copy={copy} readOnly={proxy != null} self={selfIsScout} />
            ))}
          </div>
        )}
        <p className={`${memberStyles.note} ${styles.screenOnly}`}>Joining is optional. Only scouts who join are matched.</p>
      </PageShell>
    </>
  );
}
