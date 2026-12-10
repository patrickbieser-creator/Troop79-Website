/**
 * /admin/advancement/roster — troop roster and person management.
 *
 * LEADER-ONLY: demographics (birthdays, ages, school) are for adults, not the
 * scout-role shared login — the page gates on session.role server-side, and
 * the route is absent from proxy.ts's scout allowlist (D-037).
 *
 * FOUR TABS, AND MEMBERSHIP IS DERIVED (Patrick, 2026-07-20). Active Scouts,
 * Inactive Scouts, Leaders, Adults all come from the `person_directory` view
 * rather than being computed here — the picker and the login pool need the
 * same answer, and computing it three times is how the old model drifted.
 *
 * Age-out is not inactivity: at 18 a scout is no longer a scout, so they leave
 * the scout tabs entirely and appear under Leaders or Adults depending on
 * whether they hold a role. Inactive Scouts means a youth who left — dropped
 * out, moved away, transferred.
 *
 * A person moves between Leaders and Adults by gaining or ending a role and by
 * nothing else. Their household and relationships are untouched by it.
 */

import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/server";
import { resolveAdminActor } from "@/lib/admin-actor";
import { resolveRosterOpenParam } from "./[personId]/load-person-record";
import { centralToday } from "@/lib/dates";
import type { Rank } from "@/lib/supabase/types";
import { loadScoutRows } from "@/lib/scout-row";
import { loadPersonDirectory, indexDirectory } from "@/lib/person-directory";
import { rosterDates, type ScoutTenure } from "@/lib/roster-dates";
import { fetchAllRows } from "@/lib/supabase/paginate";
import { RosterActions } from "./roster-actions";
import { TabStrip } from "../../_components/tab-strip";
import { PageTitle } from "../../_components/page-title";
import { ScoutsTable } from "./scouts-table";
import { PeopleTable, type HouseholdOption } from "./people-table";
import { GuestsTable } from "./guests-table";
import { RosterSearch } from "./roster-search";
import { buildRosterSearchRows } from "./roster-search-rows";
import {
  buildGuestTabRows,
  flattenGuestEmbed,
  type GuestEmbedRow,
} from "@/lib/guest-people";
import { nextWebelosId } from "@/lib/scout-ids";
import { loadHouseholdAdults } from "@/lib/household-adults";
import styles from "./roster.module.css";

export const metadata = {
  title: "Roster — Troop 79",
};

type TabKey = "active_scout" | "webelos" | "inactive_scout" | "leader" | "adult" | "guest";

// Guests (Plans/Guests-As-People.md) are NOT in person_directory — they are
// people flagged guest_host_household_id, read straight from `people` below.
const TABS: { key: TabKey; label: string }[] = [
  { key: "active_scout", label: "Active Scouts" },
  // Webelos on the way in (Plans/Webelos-On-The-Roster.md): tracked, never reported.
  { key: "webelos", label: "Webelos" },
  { key: "inactive_scout", label: "Inactive Scouts" },
  { key: "leader", label: "Leaders" },
  { key: "adult", label: "Adults" },
  { key: "guest", label: "Guests" },
];

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${iso}T12:00:00Z`));
}

/** yyyy-mm-dd of this scout's 18th birthday. */
function eighteenth(birthdate: string): string {
  const [y, m, d] = birthdate.split("-").map(Number);
  return `${y + 18}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export default async function RosterPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; open?: string }>;
}) {
  // Belt and braces behind requireCapability('roster.manage') above — this
  // used to read the leader cookie directly and would have refused every
  // identity actor once LEADER_PASSWORD retired.
  const actor = await resolveAdminActor();
  if (!actor?.capabilities.has("roster.manage")) {
    return (
      <div className={styles.gate}>
        The roster is available to adult leaders only.
      </div>
    );
  }

  const { tab: tabParam, open: openScoutId } = await searchParams;
  const tab: TabKey = TABS.some((t) => t.key === tabParam)
    ? (tabParam as TabKey)
    : "active_scout";

  // ?open=ID lands on the person's record page (Plans/Person-Editor-
  // Rethink.md Phase 1; the tables' own dialogs retired in Phase 6). Scout
  // tabs and the dashboard's attention links carry a scout code; people tabs
  // carry people.id — the resolver absorbs both. Guests keep their row
  // editor; an id nothing matches simply shows the tab.
  if (openScoutId && tab !== "guest") {
    const personId = await resolveRosterOpenParam(openScoutId, tab);
    if (personId != null) {
      redirect(`/admin/advancement/roster/${personId}?from=${tab}`);
    }
  }

  const supabase = createAdminClient();
  // person_roles / relationships are no longer read here (Phase 6) — they
  // only seeded the retired PersonEditor; the record page loads its own.
  const [
    directory,
    allScouts,
    ranksRes,
    householdsRes,
    membersRes,
    guestPeopleRes,
    tenureRows,
    createdRows,
  ] = await Promise.all([
    // Shared cache()d loader (Plans/Performance-Review-2026-08-27.md #17) —
    // the signup roster and Money tab read the same view.
    loadPersonDirectory(),
    loadScoutRows(supabase),
    supabase
      .from("ranks")
      .select("id, display_name, sort_order")
      .order("sort_order"),
    // system_key read so labels cover Meeting Live's visitors household (guests tab)
    // while the pickers below offer family households only.
    supabase.from("households").select("id, label, system_key").order("label"),
    supabase.from("household_members").select("household_id, person_id"),
    // Forgotten guests (active=false) are history, not roster — not listed.
    supabase
      .from("people")
      .select(
        "id, display_name, primary_phone, guest_host_household_id, created_at, " +
          "signup_entries!signup_entries_person_id_fkey(id, participant_class, event_signup_id, " +
          "event_signups(id, calendar_entry_id, calendar_entries(id, title, entry_date)))",
      )
      .not("guest_host_household_id", "is", null)
      .is("merged_into_person_id", null)
      .eq("active", true)
      .order("display_name"),
    // Created / Left columns (Patrick, 2026-11-01): one row per scout, and every
    // person's record day — paginated, people grows past the 1000-row cap.
    fetchAllRows<ScoutTenure>((from, to) =>
      supabase
        .from("scout_tenure")
        .select("scout_id, first_activity_date, last_activity_date")
        .order("scout_id")
        .range(from, to),
    ),
    fetchAllRows<{ id: number; created_at: string | null }>((from, to) =>
      supabase.from("people").select("id, created_at").order("id").range(from, to),
    ),
  ]);
  const dates = rosterDates({ people: createdRows, scouts: allScouts, tenure: tenureRows });

  // Guests tab rows: their latest entry's class + the most recent event they came to. The history rides in the
  // same select as an embed (was a 3-read serial chain on every tab); flattened and shaped by the pure helpers.
  const {
    people: guestPeople,
    entries: guestEntries,
    signups: guestSignups,
    events: guestEvents,
  } = flattenGuestEmbed((guestPeopleRes.data ?? []) as unknown as GuestEmbedRow[]);

  const today = centralToday();
  const ranks = ((ranksRes.data ?? []) as Rank[]).map((r) => ({
    id: r.id,
    display_name: r.display_name,
  }));
  const rankLabel = Object.fromEntries(
    ranks.map((r) => [r.id, r.display_name]),
  );
  const allHouseholds = (householdsRes.data ?? []) as unknown as (HouseholdOption & {
    system_key: string | null;
  })[];
  // System households (Meeting Live's visitors) are nobody's family: never offered.
  const households: HouseholdOption[] = allHouseholds
    .filter((h) => h.system_key == null)
    .map(({ id, label }) => ({ id, label }));
  const householdByPerson: Record<number, number> = {};
  // Who is in each household, so two families sharing a surname can be told
  // apart. A label alone is not an identifier: production already has two
  // Stollenwerk households, two Haslam, two Pasquesi.
  const householdMembers: Record<number, string[]> = {};
  // Map, not `directory.find()` per membership — was O(memberships ×
  // directory) over every household member in the troop (item 17).
  const directoryByPersonId = indexDirectory(directory);
  for (const m of (membersRes.data ?? []) as {
    household_id: number;
    person_id: number;
  }[]) {
    householdByPerson[m.person_id] = m.household_id;
    const name = directoryByPersonId.get(m.person_id)?.display_name;
    if (name) (householdMembers[m.household_id] ??= []).push(name);
  }

  // Who Add adult must ask about: the scouts (and Webelos) in each household.
  const youthByPerson = new Map(
    allScouts
      .filter((s) => s.person_id != null && (s.active || s.is_webelos))
      .map((s) => [Number(s.person_id), s.display_name]),
  );
  for (const m of (membersRes.data ?? []) as { household_id: number; person_id: number }[]) {
    const name = youthByPerson.get(m.person_id);
    const h = name ? households.find((x) => x.id === m.household_id) : undefined;
    if (h && name) (h.scouts ??= []).push({ personId: m.person_id, name });
  }
  for (const h of households) h.scouts?.sort((a, b) => a.name.localeCompare(b.name));
  // Who Add Scout / Add Webelos must ask about: the adults in each household, and which are linked already.
  const adultsByHousehold = await loadHouseholdAdults(supabase, households.map((h) => h.id));
  for (const h of households) h.adults = adultsByHousehold.get(h.id);

  const householdLabel = new Map(allHouseholds.map((h) => [h.id, h.label]));
  const guestRows = buildGuestTabRows({
    people: guestPeople,
    entries: guestEntries,
    signups: guestSignups,
    events: guestEvents,
    householdLabels: householdLabel,
    today,
  });

  const counts = TABS.map((t) => ({
    ...t,
    n:
      t.key === "guest"
        ? guestRows.length
        : directory.filter((p) => p.tab === t.key).length,
  }));

  // Scout tabs follow the directory's classification, NOT scouts.active — an
  // aged-out scout is an adult and must not reappear here.
  const scoutIdsFor = (key: TabKey) =>
    new Set(
      directory
        .filter((p) => p.tab === key && p.scout_id)
        .map((p) => p.scout_id as string),
    );
  const tabScouts =
    tab === "active_scout" || tab === "inactive_scout" || tab === "webelos"
      ? allScouts.filter((s) => scoutIdsFor(tab).has(s.id))
      : [];

  // Turning 18 within six months — a promotion heads-up, since age-out moves
  // someone off the scout roster entirely.
  const horizon = new Date(`${today}T12:00:00Z`);
  horizon.setUTCMonth(horizon.getUTCMonth() + 6);
  const horizonIso = horizon.toISOString().slice(0, 10);
  const turning18 = allScouts
    .filter((s) => s.active && s.birthdate)
    .map((s) => ({ s, on: eighteenth(s.birthdate!) }))
    .filter(({ on }) => on > today && on <= horizonIso)
    .sort((a, b) => a.on.localeCompare(b.on));

  // One global name search above the tabs (2026-08-27) — every tab, guests
  // included, normalized to one row shape; a hit deep-links to its tab.
  const searchRows = buildRosterSearchRows({
    directory,
    guests: guestRows,
    householdByPerson,
    householdLabel,
  });

  const inactiveAdults = directory.filter(
    (p) => (p.tab === "adult" || p.tab === "leader") && !p.active,
  ).length;

  return (
    <>
      <PageTitle
        back={null}
        title="Troop Roster"
        sub={`Ages and grades derived from birthdate and graduation year as of ${fmtDate(today)}.
            Which tab someone appears on follows their current role — giving or ending a role moves
            them, and never changes their household or relationships.`}
      >
        <RosterActions className={styles.actionsBar} />
      </PageTitle>

      {/* Keyed on the URL: a result row soft-navigates to ?tab=X&open=ID, and
          without a remount the query (client state) would survive it — the
          result table would stay up and the redirect never seen (found live,
          v1.108.0). */}
      <RosterSearch
        key={`${tab}:${openScoutId ?? ''}`}
        rows={searchRows}
        tabs={
          /* Shared TabStrip (Phase A, 2026-08-21), link mode — tab state stays
             in the URL. Also gains the tablist/tab roles this hand-rolled strip
             never had. Inert while a search is active. */
          <TabStrip
            className={styles.tabMargin}
            ariaLabel="Roster groups"
            activeKey={tab}
            items={counts.map((t) => ({
              key: t.key,
              label: t.label,
              count: t.n,
              href: `/admin/advancement/roster?tab=${t.key}`,
            }))}
          />
        }
      >
        {tab === "active_scout" && turning18.length > 0 && (
          <div className={styles.callout}>
            <strong>Turning 18 soon:</strong>{" "}
            {turning18
              .map(({ s, on }) => `${s.display_name} (${fmtDate(on)})`)
              .join(" · ")}{" "}
            — record any outstanding sign-offs, then open the scout and use
            Promote to adult. At 18 they leave the scout roster and appear under
            Leaders or Adults.
          </div>
        )}

        {(tab === "adult" || tab === "leader") && inactiveAdults > 0 && (
          <div className={styles.callout}>
            <strong>{inactiveAdults} people are marked inactive.</strong> They
            stay on record for history but are not offered in the family signup
            picker. Open one and use Mark active to bring them back.
          </div>
        )}

        {tab === "guest" ? (
          <GuestsTable rows={guestRows} openGuestId={openScoutId} />
        ) : tab === "active_scout" || tab === "inactive_scout" || tab === "webelos" ? (
          <ScoutsTable
            scouts={tabScouts}
            ranks={ranks}
            rankLabel={rankLabel}
            today={today}
            only={tab === "active_scout" ? "active" : tab === "webelos" ? "webelos" : "inactive"}
            dates={dates}
            suggestedWebelosId={nextWebelosId(allScouts)}
            households={households}
          />
        ) : (
          <PeopleTable
            people={directory.filter((p) => p.tab === tab)}
            households={households}
            householdByPerson={householdByPerson}
            householdMembers={householdMembers}
            created={dates.created}
          />
        )}
      </RosterSearch>
    </>
  );
}
