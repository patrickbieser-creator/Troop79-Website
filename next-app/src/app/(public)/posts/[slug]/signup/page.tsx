import Link from 'next/link';
import type { GuestRowValue } from '../guest-rows';
import { SavedFlash } from '../save-feedback';
import { notFound, permanentRedirect, redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { getSignInHintIfValid } from '@/lib/signin-hint-server';
import { passkeysConfigured, passkeyPlacement, PASSKEY_HINT_COOKIE } from '@/lib/passkeys';
import { HintedSignInPanel } from '../hinted-signin-panel';
import { PasskeyButton } from '../../../signin/passkey-button';
import { passkeyAuthOptionsAction, passkeyAuthVerifyAction, requestHintedCodeAction } from '../../../signin/actions';
import type { Metadata } from 'next';
import { familyGateConfigured } from '@/lib/family-access';
import { formatCalendarDateParts, formatTimeOfDay } from '@/lib/calendar-shared';
import { calendarReturn } from '@/lib/calendar-return';
import { loadSignupContext } from '../signup-context';
import {
  familyGateAction,
  familySignOutAction,
  submitSignupAction,
  cancelSignupAction,
  payEventByCardAction
} from '../actions';
import type { SignupPay } from '../person-first-form';
import { CardReturnRefresh } from '../payment-options';
import { payToFrom } from '@/lib/event-pay/options';
import { loadPartyMoney } from '@/lib/event-pay/card';
import { cardCheckoutLive } from '@/lib/wreaths/stripe-client';
import { loadSiteSettings } from '@/lib/site-settings';
import { OUTING_CATEGORIES } from '@/lib/menu-monster/menus-data';
import { healthFamilyAccess } from '@/lib/health-access';
import { healthFilesConfigured } from '@/lib/health-files';
import { listHealthPages } from '@/lib/health-store';
import { healthNeeds } from '@/lib/health-records';
import { centralToday } from '@/lib/dates';
import { fmtDate } from '@/lib/format-date';
import { createAdminClient } from '@/lib/supabase/server';
import HouseholdPicker from '../household-picker';
import { SignInToSignUpPanel, AskAParentPanel } from '../signup-panels';
import { SignupStatusBar } from '../signup-status-bar';
import { logOutEverywhereAction } from '../../../../_components/site-nav-actions';
import SlotFirstForm from '../slot-first-form';
import PersonFirstForm from '../person-first-form';
import { BringList } from '../bring-list';
import { loadSlotOffers, mayReadSlotOffers } from '@/lib/slot-offers';
import { TrackOnMount } from '../../../_components/track-on-mount';
import { Notice } from '@/app/_components/notice';
import styles from '../event-detail.module.css';
import { loadMovedPostSlug, loadPostIdBySlug } from '@/lib/post-lookup';
import { postPath, postSignupPath, withQuery } from '@/lib/post-paths';

/*
 * SIGNING UP, on its own address (step 4 of
 * Plans/Calendar-Detail-And-Signup-Split.md).
 *
 * The event page and this page answer different questions. /events/[id] is
 * what the event IS — the agenda, the cost, the jobs that need filling — and
 * most visitors want only that. This is the commitment, and it is a form, and
 * putting a form under every description made the description feel like
 * paperwork.
 *
 * It repeats when and where in the header on purpose. Not a duplicate of the
 * event page — enough that someone part-way through the form isn't bouncing
 * back to check what time it starts.
 */


export async function generateMetadata({
  params
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const numeric = await loadPostIdBySlug(slug);
  const ctx = numeric ? await loadSignupContext(numeric, undefined) : null;
  if (!ctx) return { title: 'Sign up — Scout Troop 79' };
  return {
    title: `Sign up: ${ctx.detail.entry.title} — Scout Troop 79`,
    // A signup form has nothing to offer a search engine, and indexing it
    // would compete with the event's own page for the same query.
    robots: { index: false, follow: true }
  };
}

const WEEKDAY_ABBR = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function weekdayAbbr(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return WEEKDAY_ABBR[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

function dateRange(entryDate: string, endDate: string | null): string {
  const a = formatCalendarDateParts(entryDate);
  const aLabel = `${weekdayAbbr(entryDate)}, ${a.month} ${a.day}`;
  if (!endDate || endDate === entryDate) return aLabel;
  const b = formatCalendarDateParts(endDate);
  return `${aLabel} – ${weekdayAbbr(endDate)}, ${b.month} ${b.day}`;
}

function timeRange(start: string | null, end: string | null): string | null {
  if (!start) return null;
  return end ? `${formatTimeOfDay(start)} – ${formatTimeOfDay(end)}` : formatTimeOfDay(start);
}

export default async function EventSignupPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    gate?: string;
    household?: string;
    err?: string;
    saved?: string;
    cancelled?: string;
    signedout?: string;
    /** Back from Stripe's card page: 'return' (paid, the webhook may still be landing) or 'cancelled'. */
    card?: string;
    view?: string;
    m?: string;
    category?: string;
    q?: string;
    /** A Bugle "Register Now" link addressed straight at this page — sent
     *  through the intake so the address leaves the URL (B2). */
    for?: string;
  }>;
}) {
  const { slug } = await params;
  const numeric = await loadPostIdBySlug(slug);
  const sp = await searchParams;
  if (!numeric) {
    const moved = await loadMovedPostSlug(slug);
    if (moved) permanentRedirect(withQuery(postSignupPath(moved), sp));
    notFound();
  }

  if (sp.for) {
    redirect(`/signin/hint?for=${encodeURIComponent(sp.for)}&next=${encodeURIComponent(postSignupPath(slug))}`);
  }
  const ctx = await loadSignupContext(numeric, sp.household);
  if (!ctx) notFound();

  // Bugle "Register Now" (Plans/Bugle-Register-Now-Links.md): when the
  // newsletter's address resolved to someone and nobody who can write is
  // signed in, the landing panel offers "Continue as {name}? Email me a
  // code" in place of the troop-password gate and the sign-in panels. A
  // signed-in adult or leader (verdict 'ok') never sees it — B5.
  const hint = ctx.verdict === 'ok' ? null : await getSignInHintIfValid();
  const hintNext = postSignupPath(slug);
  const passkeyDeviceSeen = (await cookies()).get(PASSKEY_HINT_COOKIE.name)?.value === '1';
  const hintedPanel = hint ? (
    <HintedSignInPanel
      hint={hint}
      next={hintNext}
      sendAction={requestHintedCodeAction}
      passkey={
        passkeysConfigured() && passkeyPlacement(passkeyDeviceSeen) === 'primary' ? (
          <PasskeyButton next={hintNext} getOptions={passkeyAuthOptionsAction} verify={passkeyAuthVerifyAction} />
        ) : null
      }
    />
  ) : null;

  const { detail, audience, gatedIn, households, household, existing, existingClaims, slotFirst, locked, verdict, signedInAs, canSwitchHousehold } = ctx;
  const { entry, signup, prices, slots, questions, headcount } = detail;

  // The one-time passkey offer moved to the public layout (2026-08-27) — it
  // now follows any code/link sign-in, not only one that began here.

  // "How will you pay?" (lib/event-pay): only for a household that may write, on an event with a fee. The scout
  // balances are the household's own, the same figures /member/scout-account shows them.
  let pay: SignupPay | undefined;
  if (signup && household && verdict === 'ok' && !slotFirst && prices.length > 0) {
    const scouts = household.scouts.filter((s): s is typeof s & { personId: number } => s.personId != null);
    const [settings, money] = await Promise.all([
      loadSiteSettings(),
      loadPartyMoney(createAdminClient(), scouts.map((s) => s.personId), existing.map((e) => e.id))
    ]);
    pay = {
      payTo: payToFrom(settings),
      cardLive: cardCheckoutLive(),
      scouts: scouts.map((s) => ({ personId: s.personId, name: s.displayName, balance: money.balances.get(s.personId) ?? 0 })),
      paid: money.paid,
      due: money.due,
      payByCardAction: payEventByCardAction
    };
  }

  // Health forms (Plans/Health-Forms.md): one line per person in this parent's own family with a form missing or
  // run out before the trip. Outings only (overnight categories, or a sign-up that asks for a permission slip or
  // Part C). It is a nudge, never a gate: the sign-up works either way.
  let healthLines: { name: string; needs: string[] }[] = [];
  const isOuting = signup && ((OUTING_CATEGORIES as readonly string[]).includes(entry.category) || signup.needs_ahmr_c || signup.needs_permission_slip);
  if (isOuting && household && verdict === 'ok' && !slotFirst && healthFilesConfigured()) {
    const family = await healthFamilyAccess();
    const names = new Map<number, string>([
      ...household.scouts.filter((s) => s.personId != null).map((s) => [s.personId as number, s.displayName] as [number, string]),
      ...household.adults.map((a) => [a.personId, a.name] as [number, string])
    ]);
    // Their own records and their children's only: never another adult's in the same household.
    const ids = (family?.personIds ?? []).filter((id) => names.has(id));
    if (ids.length > 0) {
      const pages = await listHealthPages(createAdminClient(), ids);
      const opts = { needsPartC: signup.needs_ahmr_c, today: centralToday(), asOf: entry.end_date ?? entry.entry_date };
      healthLines = ids
        .map((id) => ({ name: names.get(id)!, needs: healthNeeds(pages.filter((p) => p.personId === id), opts, fmtDate) }))
        .filter((l) => l.needs.length > 0);
    }
  }

  // What families have offered to bring (lib/slot-offers): family names and their own words, so only for a visitor
  // who may write a sign-up, and only for the attendance form's bring list (a job board's notes are the
  // organizers'). While the form is open the household's own notes are left out: they are in its own boxes.
  // A failed read costs the list, never the sign-up form.
  const offers =
    signup && mayReadSlotOffers({ verdict, slotFirst, slotCount: slots.length, locked, hasHousehold: household != null })
      ? await loadSlotOffers(createAdminClient(), signup.id, { exceptEntryIds: locked ? [] : existing.map((e) => e.id) }).catch((err: unknown) => {
          console.error('[signup] slot offers read failed', err);
          return {};
        })
      : {};

  const back = calendarReturn(sp);
  /* Two ways out, and they mean different things: back to the event (what this
     is about) and back to the calendar (where they were browsing). */
  const eventHref = postPath(entry.slug);
  const times = timeRange(entry.start_time, entry.end_time);

  /*
   * A signup URL is a bookmark someone will return to — after the deadline,
   * after the event, after signup was switched off entirely. Each of those has
   * to explain itself rather than 404 or, worse, render a form that silently
   * does nothing.
   */
  if (!signup) {
    return (
      <main className={styles.page}>
        <p className={styles.breadcrumb}>
          <Link href={eventHref}>← {entry.title}</Link>
        </p>
        <header className={styles.head}>
          <h1 className={styles.title}>No signup for this event</h1>
        </header>
        <p className={styles.locked}>
          <strong>{entry.title}</strong> doesn&rsquo;t use a signup — just come. The event page has
          the details.
        </p>
        <p className={styles.breadcrumb}>
          <Link href={back.href}>← {back.label}</Link>
        </p>
      </main>
    );
  }

  return (
    <main className={styles.page}>
      <TrackOnMount event="event_signup_view" params={{ event_id: entry.id }} />
      <p className={styles.breadcrumb}>
        <Link href={eventHref}>← {entry.title}</Link>
      </p>

      <header className={styles.head}>
        <h1 className={styles.title}>Sign up</h1>
        {/* When and where, repeated here so the form stands on its own. Three
            lines — title, date & time, location (Patrick, 2026-08-23: "for all
            events, list the title on line 1, date and time on line 2, and
            location line 3") — the one-line dot-joined version wrapped badly. */}
        <p className={styles.dek}>
          <strong>{entry.title}</strong>
          <br />
          {dateRange(entry.entry_date, entry.end_date)}
          {times ? ` · ${times}` : ''}
          {entry.location && (
            <>
              <br />
              {entry.location}
            </>
          )}
        </p>
      </header>

      {signup.needs_ahmr_c && (
        <p className={styles.ahmr}>
          <strong>AHMR Part C required</strong> — this event runs 72+ hours. Parts A, B{' '}
          <em>and</em> C (physician-signed within 12 months) are due before departure.
        </p>
      )}

      {signup.capacity != null && (
        <p className={styles.capacity}>
          {headcount} of {signup.capacity} spots taken
          {signup.waitlist_enabled && headcount >= signup.capacity && ' — waitlist is open'}
        </p>
      )}

      {locked ? (
        <>
          <p className={styles.locked}>
            <strong>Signups are closed for this event.</strong> Contact the Scoutmaster if you need to
            make a change.
          </p>
          <BringList title={signup.slots_title ?? 'What families are bringing'} slots={slots} offers={offers} />
        </>
      ) : !gatedIn ? (
        hintedPanel ? (
          hintedPanel
        ) : !familyGateConfigured() ? (
          <p className={styles.locked}>
            The family signup gate isn&rsquo;t configured on this server
            (<code>FAMILY_PASSWORD</code> is unset).
          </p>
        ) : (
          <form action={familyGateAction} className={styles.gate}>
            <p className={styles.gateLede}>
              One shared password for the whole troop — it&rsquo;s printed in the Bugle each week,
              or ask any leader. You&rsquo;ll only enter it once on this device. Then sign in with
              your name so the troop knows who said yes.
            </p>
            {/* Back HERE after the gate, not to the event page — the visitor
                clicked "Sign up", and landing them on the description would
                make them find their way back to the form they asked for. */}
            <input type="hidden" name="next" value={`${eventHref}/signup`} />
            <label className={styles.gateLabel} htmlFor="family-password">
              Troop password
            </label>
            <div className={styles.gateRow}>
              <input
                id="family-password"
                name="password"
                type="password"
                autoComplete="off"
                className={styles.gateInput}
                placeholder="Enter the troop password"
              />
              <button type="submit" className={styles.gateBtn}>
                Continue
              </button>
            </div>
            {sp.gate === 'bad-password' && (
              <Notice tone="error" className={styles.noticeGapTop}>That password didn&rsquo;t match. Try again.</Notice>
            )}
            {sp.gate === 'missing' && <Notice tone="error" className={styles.noticeGapTop}>Please enter the troop password.</Notice>}
            {sp.gate === 'not-configured' && (
              <Notice tone="error" className={styles.noticeGapTop}>The family gate isn&rsquo;t configured on this server.</Notice>
            )}
          </form>
        )
      ) : (
        <div className={styles.gatedIn}>
          {sp.saved && (
            <>
              <SavedFlash />
              <TrackOnMount event="event_signup_complete" params={{ event_id: entry.id }} />
              <Notice tone="success" className={styles.noticeGapBottom}>
                ✓ Your signup is saved. You can come back and change it until the deadline.
              </Notice>
            </>
          )}
          {sp.signedout && (
            <Notice tone="success" className={styles.noticeGapBottom}>✓ Signed out on this device.</Notice>
          )}
          {sp.cancelled && <SavedFlash what="Your signup is cancelled." />}
          {sp.cancelled && (
            <Notice tone="success" className={styles.noticeGapBottom}>
              Your signup was cancelled and your spots went back to the pool.
            </Notice>
          )}
          {sp.card === 'return' &&
            (pay && pay.due > 0 ? (
              <Notice tone="info" className={styles.noticeGapBottom}>
                Recording your card payment…
                <CardReturnRefresh />
              </Notice>
            ) : (
              <Notice tone="success" className={styles.noticeGapBottom}>✓ Paid by card. Thank you!</Notice>
            ))}
          {sp.card === 'cancelled' && (
            <Notice tone="info" className={styles.noticeGapBottom}>
              Your signup is saved and your card wasn&rsquo;t charged. You can pay by card below, or pick another way.
            </Notice>
          )}
          {sp.err && <Notice tone="error" className={styles.noticeGapBottom}>{sp.err}</Notice>}
          {/* The family's own car/tent/patrol placements — moved here from the event page when its "Signing up"
              section folded into the deadline card (Patrick, 2026-10-13: "it's just a click away"). Own household
              only; a car is the driver's family name, never a phone or the manifest (Plans/Event-Logistics.md §A). */}
          {ctx.placements.length > 0 && (
            <Notice tone="info" className={styles.noticeGapBottom}>
              <strong>Your placements</strong>
              <ul className={styles.placementList}>
                {ctx.placements.map((p) => (
                  <li key={p.entryId}>
                    <strong>{p.personName}</strong> — {p.parts.join(' · ')}
                  </li>
                ))}
              </ul>
            </Notice>
          )}

          {healthLines.length > 0 && (
            <Notice tone="info" className={styles.noticeGapBottom}>
              <strong>Health forms for this trip</strong>
              <ul className={styles.placementList}>
                {healthLines.map((l) => (
                  <li key={l.name}>
                    <strong>{l.name.split(' ')[0]}</strong>: {l.needs.join('; ')}
                  </li>
                ))}
              </ul>
              <Link href="/member/health-forms">Add them under Members › Health forms</Link>. You can sign up first.
            </Notice>
          )}

          {/* Verified Signup (2026-08-26): the troop password is first base.
              Writing a signup needs a verified adult (or a leader) — the
              Server Actions enforce it; these panels explain it. */}
          {verdict === 'sign-in' ? (
            hintedPanel ?? <SignInToSignUpPanel next={`${eventHref}/signup`} />
          ) : verdict === 'parent' ? (
            hintedPanel ?? <AskAParentPanel signedInAs={signedInAs} next={`${eventHref}/signup`} />
          ) : !household ? (
            /* The slot-first board renders its own copy of the bar. */
            !slotFirst && (
              <>
                <SignupStatusBar
                  signedInAs={signedInAs}
                  household={null}
                  signOut={{ action: logOutEverywhereAction, next: `${eventHref}/signup?signedout=1` }}
                />
                {canSwitchHousehold ? (
                  <>
                    <p className={styles.gateOk}>Now find the family you&rsquo;re signing up.</p>
                    <HouseholdPicker households={households} slug={entry.slug} />
                  </>
                ) : (
                  /* Household scope (2026-08-27): a family is pinned to its
                     own household — with none on record there is nothing to
                     pick from, and no roster of other families to show. */
                  <Notice tone="error" className={styles.noticeGapTop}>
                    There&rsquo;s no household on record for you yet &mdash; ask a leader to add you to one,
                    then come back to sign up.
                  </Notice>
                )}
              </>
            )
          ) : slotFirst ? null : (
            /* One bar, both forms: who is signed in and which household.
               "Change household" is a superuser affordance only (2026-08-27).
               Explicit ?household= (empty) rather than a bare link — a
               verified visitor's prefill only fires when the param is
               ABSENT, so an explicit empty value is how "switching" stays
               possible instead of the prefill winning it straight back. */
            <SignupStatusBar
              signedInAs={signedInAs}
              household={{ label: household.label, standaloneAdult: household.scouts.length === 0 }}
              changeHref={canSwitchHousehold ? `${eventHref}/signup?household=` : undefined}
              signOut={{ action: logOutEverywhereAction, next: `${eventHref}/signup?signedout=1` }}
            />
          )}

          {verdict !== 'ok' ? null : slotFirst ? (
            <section className={styles.block}>
              <h2 className={styles.blockHead}>{signup.slots_title ?? 'Jobs — pick one to sign up'}</h2>
              <TrackOnMount event="event_signup_start" params={{ event_id: entry.id }} />
              <SlotFirstForm
                eventId={entry.id}
                slug={entry.slug}
                signupId={signup.id}
                household={household}
                households={households}
                slots={slots}
                guestMode={signup.guest_mode}
                guestPrompt={signup.guest_prompt}
                existingGuests={existing
                  .filter((e) => e.host_entry_id != null)
                  .map((e) => ({
                    personId: e.person_id,
                    name: e.guest_name ?? '',
                    cls: e.participant_class as GuestRowValue['cls'],
                    phone: ctx.householdGuests.find((g) => g.personId === e.person_id)?.phone ?? '',
                    attending: e.status === 'yes' || e.status === 'waitlist',
                    // Kept so a re-save here never clears a price chosen on the family form.
                    priceId: e.price_id,
                    days: e.days
                  }))}
                existingGuestCount={(() => {
                  const host = existing.find((e) => e.guest_count > 0);
                  return { count: host?.guest_count ?? 0, note: host?.guest_note ?? '' };
                })()}
                householdGuests={ctx.householdGuests}
                existingClaims={existingClaims}
                hasExisting={existing.length > 0}
                submitAction={submitSignupAction}
                cancelAction={cancelSignupAction}
                signOutAction={logOutEverywhereAction}
                // This branch is past the page's troop-password gate, so the
                // board has no anonymous state (see GateState).
                gateState={household ? 'ready' : 'no-household'}
                signedInAs={signedInAs}
                canSwitchHousehold={canSwitchHousehold}
              />
            </section>
          ) : (
            household && (
              <>
                <TrackOnMount event="event_signup_start" params={{ event_id: entry.id }} />
                <PersonFirstForm
                  eventId={entry.id}
                  signup={signup}
                  household={household}
                  prices={prices}
                  questions={questions}
                  slots={slots}
                  offers={offers}
                  existingClaims={existingClaims}
                  existing={existing}
                  groupSets={detail.groupSets}
                  existingMemberships={ctx.memberships}
                  householdGuests={ctx.householdGuests}
                  submitAction={submitSignupAction}
                  cancelAction={cancelSignupAction}
                  pay={pay}
                />
              </>
            )
          )}

          {audience === 'family' && (
            <form action={familySignOutAction} className={styles.signOutRow}>
              <input type="hidden" name="next" value={`${eventHref}/signup`} />
              <button type="submit" className={styles.linkBtn}>
                Sign out of the family gate
              </button>
            </form>
          )}
        </div>
      )}

      <p className={styles.breadcrumb}>
        <Link href={back.href}>← {back.label}</Link>
      </p>
    </main>
  );
}
