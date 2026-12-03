/**
 * The admin help map — every ? badge's copy, in one file, keyed by id
 * (Patrick, 2026-08-25: "central help.ts" so the instructions can be reviewed
 * in one place rather than hunted across call sites).
 *
 * Keys are `{screen}.{thing}`. Bodies are JSX so an entry can carry a list,
 * emphasis or a link out (Patrick: "rich content"); keep them to reference
 * material — what a symbol means, how a number is computed. Anything a
 * leader must know BEFORE acting stays visible on the screen (AGENTS.md →
 * On-screen instructions).
 *
 * Rendered by `_components/help-badge.tsx`. Specimens and the tuning page:
 * /admin/styleguide/help-sample.
 */
import type { ReactNode } from 'react';
import Link from 'next/link';

export interface HelpEntry {
  /** Short noun phrase — the popover heading and the badge's accessible name. */
  title: string;
  body: ReactNode;
}

export const HELP = {
  'health.marks': {
    title: 'Marks and status',
    body: (
      <>
        <dl>
          <dt>✓</dt>
          <dd>On file and current.</dd>
          <dt>✓ Soon</dt>
          <dd>Runs out within 60 days.</dd>
          <dt>Expired · Missing</dt>
          <dd>Needs a new copy. Parts A and B and the insurance card are needed for every outing.</dd>
          <dt>—</dt>
          <dd>Not on file. Part C is only for summer camp and long trips; immunizations are often on the BSA form.</dd>
        </dl>
        <p>
          <strong>Status</strong> adds the review: with every needed file current, a person reads Ready for review until a
          health officer marks them complete.
        </p>
      </>
    )
  },
  'calendar.status': {
    title: 'Features',
    body: (
      <>
        <p>What each post carries, one slot each. Click a pill to open that tab.</p>
        <dl>
          <dt>Home</dt>
          <dd>On the home page: Headline or Other news. Grey while it isn’t showing yet; Ended once Show until has passed.</dd>
          <dt>Calendar</dt>
          <dd>On the calendar, or Off cal. when a dated post is kept off it.</dd>
          <dt>Signup · Agenda</dt>
          <dd>Green when open or published, yellow while a draft, grey once closed.</dd>
          <dt>Money</dt>
          <dd>The post has money in the ledger. The number of entries is on hover.</dd>
          <dt>Roll call</dt>
          <dd>Roll call taken, with the number present.</dd>
          <dt>Recap</dt>
          <dd>The post has a recap. Opens it.</dd>
        </dl>
      </>
    )
  },
  'calendar.going': {
    title: 'Going',
    body: (
      <p>
        People signed up as <strong>yes</strong> for the whole event, guests included — the same count the
        roster uses. Blank when nobody has, or when the entry has no signup.
      </p>
    )
  },
  'calendar.on-calendar': {
    title: 'On the calendar',
    body: (
      <p>
        On-calendar entries feed the public calendar and the .ics subscription. Turn it off for things that
        happen on a date but should not be published — a leader meeting, an outside opportunity you are only
        tracking.
      </p>
    )
  },
  'calendar.promote': {
    title: 'Promote to the homepage',
    body: (
      <p>
        Any entry can appear in the homepage news feed for a window. Turning it off parks the window rather than
        clearing it, so turning it back on restores the setup.
      </p>
    )
  },
  'menu-monster.held': {
    title: 'Why a price is held',
    body: (
      <p>
        A scout&rsquo;s reported price applies on its own when the price per recipe unit is within 50% of the
        package&rsquo;s current price. Anything further out, or a package with no yield yet, waits here for you.
      </p>
    )
  },
  'menu-monster.held-package': {
    title: 'Why a package is waiting',
    body: (
      <p>
        A scout added a package the price book didn&rsquo;t have. It goes live on its own when its price per recipe
        unit is within 50% of the cheapest troop package of that ingredient (packages scouts added don&rsquo;t count). Anything further out waits here; meanwhile it prices only that scout&rsquo;s menus. An ingredient&rsquo;s
        first price goes live at once (there is nothing to compare it with), and later ones are measured against it until the troop prices one.
      </p>
    )
  },
  'menu-monster.superseded': {
    title: 'Why can’t this be reverted?',
    body: (
      <p>
        A price can be reverted only while the package still carries it. Something changed the price since, so
        reverting this one would overwrite a newer price. Revert the newer change first.
      </p>
    )
  },
  'sample.short': {
    title: 'Short help',
    body: <p>This is one sentence of reference material.</p>
  },
  'sample.long': {
    title: 'A long entry',
    body: (
      <>
        <p>
          Some entries need room. This one is about 150 words so you can see how the popover handles a
          paragraph, a list and a link — whether it grows, wraps or scrolls, and whether the pointer can travel
          from the badge onto the text without it closing.
        </p>
        <ul>
          <li>Counts are recomputed every time the page loads; nothing is cached.</li>
          <li>Guests are included when the household added them to the signup.</li>
          <li>Waitlisted replies are not counted until a seat opens and they are moved to yes.</li>
          <li>A cancelled reply drops out immediately.</li>
        </ul>
        <p>
          Money, cars and tents are on the event&rsquo;s own pages, one click from its{' '}
          <Link href="/admin/posts">Signup tab</Link>. If the number here and the roster disagree, reload
          the page before reporting it.
        </p>
      </>
    )
  },
  'signup.confirmation': {
    title: 'Confirmation email',
    body: (
      <>
        <p>Two messages go out when a family submits, updates or cancels a signup.</p>
        <dl>
          <dt>Template</dt>
          <dd>
            Wording from the library under <Link href="/admin/advancement/lookups?card=email-templates">Lookups &amp; Admin › Email templates</Link> —
            written once, picked per event. &ldquo;Built-in default&rdquo; is the shipped wording.
          </dd>
          <dt>Customize</dt>
          <dd>Copies the template into this event only; the library is untouched. Reset to template drops the copy.</dd>
          <dt>Leader addresses</dt>
          <dd>
            Up to five leaders who get the notification. The first is the Reply-To on every message; an address
            that is also a family member on the signup gets the family receipt only.
          </dd>
        </dl>
        <p>Fields in [brackets] fill in from the signup when the email is sent.</p>
      </>
    )
  },
  'stores.retired': {
    title: 'Retired stores',
    body: (
      <p>
        Retired stores stay on the packages that already use them, but are not offered when adding or editing a
        package. A store that packages use can be retired, not deleted.
      </p>
    )
  }
} satisfies Record<string, HelpEntry>;

export type HelpId = keyof typeof HELP;
