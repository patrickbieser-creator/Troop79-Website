'use client';

import { GuestRowsEditor, GuestCountField, GuestsLocked, type GuestRowValue } from './guest-rows';
import { SavingOverlay, intentOf, type SaveIntent } from './save-feedback';
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Stepper } from '@/app/_components/stepper';
import { SelectInput, TextInput } from '@/app/_components/form';
import { DateField } from '@/app/_components/date-field';
import { centralToInstant, instantToCentral } from '@/lib/dates';
import type {
  EventPrice,
  EventSignup,
  HouseholdEntry,
  PartyMembership,
  PublicGroupSet,
  SignupQuestion,
  SignupSlot,
  HouseholdGuest
} from '@/lib/event-signup';
import { guestHostKey } from '@/lib/guest-payload';
import type { Household, HouseholdAdult, HouseholdScout } from '@/lib/households';
import { positionalToIdentityKey } from '@/lib/claim-keys';
import type { SlotOffer } from '@/lib/slot-offers';
import {
  defaultSeats,
  LEG_LABEL,
  RIDE_STATUSES,
  RIDE_STATUS_LABEL,
  type Leg,
  type RideStatus
} from '@/lib/transport';
import { PaymentOptions, type ScoutAccountOption } from './payment-options';
import { cardTotalFor, isPayChoice, payMoney, type PayChoice, type PayTo } from '@/lib/event-pay/options';
import styles from './event-detail.module.css';

/** Everything "How will you pay?" needs (Patrick, 2026-11-13). Absent = the event has no fee, or a caller that
 *  predates it: the recap then shows only the event's own payment note. */
export interface SignupPay {
  payTo: PayTo;
  /** Stripe is configured: the card choice is offered. */
  cardLive: boolean;
  /** The household's scouts and their account balances. */
  scouts: ScoutAccountOption[];
  /** What this party's saved entries have paid and still owe, from the ledger. */
  paid: number;
  due: number;
  payByCardAction: (fd: FormData) => void;
}

/*
 * PERSON-FIRST signup — campouts, ski outings, summer camp.
 *
 * Here the PERSON is the unit: each one RSVPs, picks a price tier, and adults
 * may offer driver seats. (Fundraisers use the slot-first surface instead,
 * where claiming a job is the signup.)
 *
 * Amount owed is computed live but never stored — the roster derives it the
 * same way, so the two can't drift.
 */

type ScoutChoice = 'yes' | 'no' | '';
type AdultChoice = 'full' | 'driver_only' | 'no' | '';

interface AdHocAdult {
  tempId: string;
  name: string;
  email: string;
  relationship: string;
}

const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** Stable "no group sets" default. A `= []` default parameter mints a NEW
 *  array on every call where the argument is omitted — since every row reads
 *  `groupSets` as a prop, that would hand each ScoutRow/AdultRow a changed
 *  reference on every keystroke and defeat their React.memo entirely
 *  (Performance-Review-2026-08-27 #15, caught by
 *  tests/person-first-form-row-memo.test.tsx). */
const NO_GROUP_SETS: PublicGroupSet[] = [];

/** A single eligible tier needs no picker — it's implied. Pure, so it can live
 *  outside the component and be reused per-row without a fresh closure. */
const pickAutoTier = (tiers: EventPrice[]): EventPrice | null => (tiers.length === 1 ? tiers[0] : null);

/** Same rule the old inline `chosenTier(key, kind)` used — an auto tier always
 *  wins, otherwise fall back to whatever this person picked. Pure (module
 *  scope, not a per-render closure) so useMemo/React.memo deps stay honest
 *  instead of tripping exhaustive-deps (Performance-Review-2026-08-27 #15). */
const resolveChosenTier = (auto: EventPrice | null, prices: EventPrice[], tierId: number | null): EventPrice | null => {
  if (auto) return auto;
  return tierId ? (prices.find((p) => p.id === tierId) ?? null) : null;
};

/** Price + days picker for one attending person. Memoised (Performance-Review
 *  #15): rendering the price/day picker for every household member on every
 *  keystroke elsewhere was the multiplier the item was named for. */
const TierPicker = memo(function TierPicker({
  personKey,
  opts,
  auto,
  active,
  tierId,
  days,
  onTierSelect,
  onDaysChange,
  label
}: {
  personKey: string;
  opts: EventPrice[];
  auto: EventPrice | null;
  active: EventPrice | null;
  tierId: number | null;
  days: number;
  onTierSelect: (key: string, priceId: number) => void;
  onDaysChange: (key: string, value: number) => void;
  /** Accessible name for the pulldown when "Price" alone is ambiguous (a guest row). */
  label?: string;
}) {
  const dayId = useId();
  if (opts.length === 0) return null;
  return (
    <div className={styles.personExtra}>
      {!auto && (
        // One choice, so a quiet pulldown rather than a pill row (calm restyle R2).
        <div className={styles.tierPick}>
          <label className={styles.miniLabel} htmlFor={`${dayId}-price`}>
            Price
          </label>
          <SelectInput
            id={`${dayId}-price`}
            aria-label={label}
            className={styles.quietPick}
            value={tierId ?? ''}
            onChange={(e) => e.target.value && onTierSelect(personKey, Number(e.target.value))}
          >
            <option value="" disabled>
              Choose a price
            </option>
            {opts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} — {money(p.amount)}
                {p.per === 'day' ? '/day' : ''}
              </option>
            ))}
          </SelectInput>
        </div>
      )}
      {active?.per === 'day' && (
        <div className={styles.daysRow}>
          <Stepper
            id={`${dayId}-days`}
            label="Days attending"
            value={days}
            min={1}
            max={30}
            onChange={(n) => onDaysChange(personKey, n)}
            groupLabel="Days attending"
            lessLabel="One fewer day"
            moreLabel="One more day"
          />
          <span className={styles.dayMath}>
            {money(active.amount)} × {days} ={' '}
            <strong>{money(active.amount * days)}</strong>
          </span>
        </div>
      )}
    </div>
  );
});

/** Free-text / choice answers for one person. Memoised for the same reason as
 *  TierPicker — a keystroke in one person's answer must not re-render every
 *  other person's fields. */
const QuestionFields = memo(function QuestionFields({
  personKey,
  qs,
  values,
  onChange
}: {
  personKey: string;
  qs: SignupQuestion[];
  values: Record<number, string> | undefined;
  onChange: (key: string, questionId: number, value: string) => void;
}) {
  if (qs.length === 0) return null;
  return (
    <div className={styles.qaGrid}>
      {qs.map((q) => (
        <label key={q.id} className={styles.qaField}>
          <span className={styles.miniLabel}>
            {q.prompt}
            {!q.required && <span className={styles.optional}> (optional)</span>}
          </span>
          {q.input_type === 'choice' ? (
            <SelectInput className={styles.quietPick} value={values?.[q.id] ?? ''} onChange={(e) => onChange(personKey, q.id, e.target.value)}>
              <option value="" disabled={q.required}>
                {q.required ? 'Choose one' : 'No answer'}
              </option>
              {(q.choices ?? []).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </SelectInput>
          ) : (
            <input
              type={q.input_type === 'number' ? 'number' : 'text'}
              className={styles.numInputWide}
              value={values?.[q.id] ?? ''}
              onChange={(e) => onChange(personKey, q.id, e.target.value)}
            />
          )}
        </label>
      ))}
    </div>
  );
});

/** Per-leg ride status for an attending person, only for legs they don't
 *  drive. Shown only when the event tracks transportation. Memoised. */
const RideFields = memo(function RideFields({
  personKey,
  name,
  drivenLegs,
  driversNeeded,
  values,
  onChange
}: {
  personKey: string;
  name: string;
  drivenLegs: { out: boolean; back: boolean };
  driversNeeded: boolean;
  values: Record<Leg, RideStatus> | undefined;
  onChange: (key: string, leg: Leg, value: RideStatus) => void;
}) {
  if (!driversNeeded) return null;
  const legs = (['out', 'back'] as Leg[]).filter((l) => !drivenLegs[l]);
  if (legs.length === 0) return null;
  return (
    <div className={styles.rideRow}>
      <span className={styles.miniLabel}>Getting there &amp; back</span>
      {legs.map((leg) => (
        <label key={leg} className={styles.rideField}>
          <span className={styles.rideLeg}>{LEG_LABEL[leg]}</span>
          <select
            className={styles.rideSelect}
            aria-label={`${name} — ${LEG_LABEL[leg].toLowerCase()}`}
            value={values?.[leg] ?? 'needs_ride'}
            onChange={(e) => onChange(personKey, leg, e.target.value as RideStatus)}
          >
            {RIDE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {RIDE_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
});

/** One leg's own time: with the group (the event's own times), or a day + time of
 *  their own — Later (There) / Earlier (Back). Plans/Event-Signup-Arrival-Times.md. */
type LegWhen = { on: boolean; date: string; time: string };
type LegWhens = Record<Leg, LegWhen>;
const NO_WHEN: LegWhen = { on: false, date: '', time: '' };
const whenToInstant = (w: LegWhen | undefined): string | null => (w?.on ? centralToInstant(w.date, w.time) || null : null);
const whenOf = (iso: string | null | undefined): LegWhen => {
  const p = instantToCentral(iso);
  return p.date ? { on: true, date: p.date, time: p.time } : NO_WHEN;
};

const LegWhenFields = memo(function LegWhenFields({
  personKey,
  name,
  driversNeeded,
  values,
  onChange
}: {
  personKey: string;
  name: string;
  driversNeeded: boolean;
  values: LegWhens | undefined;
  onChange: (key: string, leg: Leg, patch: Partial<LegWhen>) => void;
}) {
  if (!driversNeeded) return null;
  return (
    <div className={styles.rideRow}>
      {(['out', 'back'] as Leg[]).map((leg) => {
        const w = values?.[leg] ?? NO_WHEN;
        const incomplete = w.on && !(w.date && w.time);
        return (
          <div key={leg} className={styles.whenRow}>
            <label className={styles.rideField}>
              <span className={styles.rideLeg}>{LEG_LABEL[leg]} time</span>
              <select
                className={styles.rideSelect}
                aria-label={`${name} — ${LEG_LABEL[leg].toLowerCase()} time`}
                value={w.on ? 'own' : 'group'}
                onChange={(e) => onChange(personKey, leg, { on: e.target.value === 'own' })}
              >
                <option value="group">With the group</option>
                <option value="own">{leg === 'out' ? 'Later' : 'Earlier'}</option>
              </select>
            </label>
            {w.on && (
              <span className={styles.whenAt}>
                <DateField
                  value={w.date}
                  aria-describedby={incomplete ? `when-${personKey}-${leg}` : undefined}
                  onChange={(iso) => onChange(personKey, leg, { date: iso })}
                />
                <TextInput
                  type="time"
                  className={styles.whenTime}
                  aria-label={`${name} — ${LEG_LABEL[leg].toLowerCase()} clock time`}
                  value={w.time}
                  onChange={(e) => onChange(personKey, leg, { time: e.target.value })}
                />
              </span>
            )}
            {incomplete && (
              <p id={`when-${personKey}-${leg}`} className={styles.whenProblem} role="status">
                Pick a day and a time, or this leg saves as with the group.
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
});

/** "Tent preference" pickers — one select per self-select set, for an
 *  attending person. A full group is offered only if it's the one they're
 *  already in. Blank = the leader places them. Memoised. */
const PickFields = memo(function PickFields({
  personKey,
  name,
  groupSets,
  values,
  onChange
}: {
  personKey: string;
  name: string;
  groupSets: PublicGroupSet[];
  values: Record<number, number | ''> | undefined;
  onChange: (key: string, setId: number, groupId: number | '') => void;
}) {
  if (groupSets.length === 0) return null;
  return (
    <div className={styles.rideRow}>
      {groupSets.map((gs) => {
        const current = values?.[gs.id] ?? '';
        return (
          <label key={gs.id} className={styles.rideField}>
            <span className={styles.rideLeg}>{gs.label}</span>
            <select
              className={styles.rideSelect}
              aria-label={`${name} — ${gs.label}`}
              value={current}
              onChange={(e) => onChange(personKey, gs.id, e.target.value === '' ? '' : Number(e.target.value))}
            >
              <option value="">No preference — leaders will place me</option>
              {gs.groups.map((g) => {
                const full = g.capacity != null && g.filled >= g.capacity && g.id !== current;
                return (
                  <option key={g.id} value={g.id} disabled={full}>
                    {g.name}
                    {g.capacity != null ? ` (${g.filled}/${g.capacity}${full ? ' full' : ''})` : ''}
                  </option>
                );
              })}
            </select>
          </label>
        );
      })}
    </div>
  );
});

/** One scout's row: RSVP toggle, price, questions, ride status, tent pick.
 *  Wrapped in React.memo so a keystroke anywhere else in the household
 *  (another person's note, the household notes box, a slot claim) does not
 *  re-render this row — the fix for Performance-Review-2026-08-27 #15.
 *  `renderProbe` is test-only instrumentation: PersonFirstForm never passes
 *  it in production, and it never reaches markup — see
 *  tests/person-first-form-row-memo.test.tsx. */
const ScoutRow = memo(function ScoutRow({
  s,
  choice,
  tierId,
  days,
  activeTier,
  tiers,
  auto,
  questions,
  answers,
  rides,
  whens,
  driversNeeded,
  groupSets,
  picks,
  onChoice,
  onTierSelect,
  onDaysChange,
  onAnswerChange,
  onRideChange,
  onWhenChange,
  onPickChange,
  renderProbe
}: {
  s: HouseholdScout;
  choice: ScoutChoice;
  tierId: number | null;
  days: number;
  activeTier: EventPrice | null;
  tiers: EventPrice[];
  auto: EventPrice | null;
  questions: SignupQuestion[];
  answers: Record<number, string> | undefined;
  rides: Record<Leg, RideStatus> | undefined;
  whens: LegWhens | undefined;
  driversNeeded: boolean;
  groupSets: PublicGroupSet[];
  picks: Record<number, number | ''> | undefined;
  onChoice: (id: string, choice: ScoutChoice) => void;
  onTierSelect: (key: string, priceId: number) => void;
  onDaysChange: (key: string, value: number) => void;
  onAnswerChange: (key: string, questionId: number, value: string) => void;
  onRideChange: (key: string, leg: Leg, value: RideStatus) => void;
  onWhenChange: (key: string, leg: Leg, patch: Partial<LegWhen>) => void;
  onPickChange: (key: string, setId: number, groupId: number | '') => void;
  renderProbe?: (key: string) => void;
}) {
  const key = `s:${s.id}`;
  renderProbe?.(key);
  return (
    <div className={styles.personRow}>
      <div className={styles.personMain}>
        <span className={styles.personName}>
          {s.displayName}
          {s.isWebelos && <span className={styles.personSub}>Webelos</span>}
        </span>
        <span className={styles.seg}>
          <button
            type="button"
            className={`${styles.segBtn} ${choice === 'yes' ? styles.segYes : ''}`}
            aria-pressed={choice === 'yes'}
            onClick={() => onChoice(s.id, 'yes')}
          >
            Attending
          </button>
          <button
            type="button"
            className={`${styles.segBtn} ${choice === 'no' ? styles.segNo : ''}`}
            aria-pressed={choice === 'no'}
            onClick={() => onChoice(s.id, 'no')}
          >
            Can’t make it
          </button>
        </span>
      </div>
      {choice === 'yes' && (
        <TierPicker
          personKey={key}
          opts={tiers}
          auto={auto}
          active={activeTier}
          tierId={tierId}
          days={days}
          onTierSelect={onTierSelect}
          onDaysChange={onDaysChange}
        />
      )}
      {choice === 'yes' && <QuestionFields personKey={key} qs={questions} values={answers} onChange={onAnswerChange} />}
      {choice === 'yes' && (
        <RideFields
          personKey={key}
          name={s.displayName}
          drivenLegs={{ out: false, back: false }}
          driversNeeded={driversNeeded}
          values={rides}
          onChange={onRideChange}
        />
      )}
      {choice === 'yes' && (
        <LegWhenFields personKey={key} name={s.displayName} driversNeeded={driversNeeded} values={whens} onChange={onWhenChange} />
      )}
      {choice === 'yes' && (
        <PickFields personKey={key} name={s.displayName} groupSets={groupSets} values={picks} onChange={onPickChange} />
      )}
    </div>
  );
});

/** One adult's row — the scout row plus driver-only status and the drive-out/
 *  drive-back/seats fields. Same memoisation rationale as ScoutRow. */
const AdultRow = memo(function AdultRow({
  a,
  choice,
  tierId,
  days,
  activeTier,
  tiers,
  auto,
  questions,
  answers,
  drivesValue,
  rides,
  whens,
  driversNeeded,
  groupSets,
  picks,
  onChoice,
  onTierSelect,
  onDaysChange,
  onAnswerChange,
  onRideChange,
  onWhenChange,
  onPickChange,
  onDrivesChange,
  renderProbe
}: {
  a: HouseholdAdult;
  choice: AdultChoice;
  tierId: number | null;
  days: number;
  activeTier: EventPrice | null;
  tiers: EventPrice[];
  auto: EventPrice | null;
  questions: SignupQuestion[];
  answers: Record<number, string> | undefined;
  drivesValue: { out: boolean; back: boolean; seats: number } | undefined;
  rides: Record<Leg, RideStatus> | undefined;
  whens: LegWhens | undefined;
  driversNeeded: boolean;
  groupSets: PublicGroupSet[];
  picks: Record<number, number | ''> | undefined;
  onChoice: (key: string, choice: AdultChoice) => void;
  onTierSelect: (key: string, priceId: number) => void;
  onDaysChange: (key: string, value: number) => void;
  onAnswerChange: (key: string, questionId: number, value: string) => void;
  onRideChange: (key: string, leg: Leg, value: RideStatus) => void;
  onWhenChange: (key: string, leg: Leg, patch: Partial<LegWhen>) => void;
  onPickChange: (key: string, setId: number, groupId: number | '') => void;
  onDrivesChange: (key: string, patch: Partial<{ out: boolean; back: boolean; seats: number }>) => void;
  renderProbe?: (key: string) => void;
}) {
  const key = `a:${a.key}`;
  renderProbe?.(key);
  return (
    <div className={styles.personRow}>
      <div className={styles.personMain}>
        <span className={styles.personName}>
          {a.name}
          {/* A leader-roster adult has no relationship to a scout —
              labelling the Scoutmaster "Parent" is just wrong. */}
          <span className={styles.personSub}>{a.relationship || (a.leaderCode ? 'Adult' : 'Parent')}</span>
        </span>
        <span className={styles.seg}>
          <button
            type="button"
            className={`${styles.segBtn} ${choice === 'full' ? styles.segYes : ''}`}
            aria-pressed={choice === 'full'}
            onClick={() => onChoice(a.key, 'full')}
          >
            Attending
          </button>
          {driversNeeded && (
            <button
              type="button"
              className={`${styles.segBtn} ${choice === 'driver_only' ? styles.segDrv : ''}`}
              aria-pressed={choice === 'driver_only'}
              onClick={() => onChoice(a.key, 'driver_only')}
            >
              Driver only
            </button>
          )}
          <button
            type="button"
            className={`${styles.segBtn} ${choice === 'no' ? styles.segNo : ''}`}
            aria-pressed={choice === 'no'}
            onClick={() => onChoice(a.key, 'no')}
          >
            Can’t make it
          </button>
        </span>
      </div>

      {choice === 'driver_only' && (
        <p className={styles.drvNote}>
          Not attending — transportation only. Excluded from the headcount and the two-deep
          count, and <strong>never charged</strong>.
        </p>
      )}

      {choice === 'full' && (
        <TierPicker
          personKey={key}
          opts={tiers}
          auto={auto}
          active={activeTier}
          tierId={tierId}
          days={days}
          onTierSelect={onTierSelect}
          onDaysChange={onDaysChange}
        />
      )}
      {choice === 'full' && <QuestionFields personKey={key} qs={questions} values={answers} onChange={onAnswerChange} />}

      {driversNeeded && (choice === 'full' || choice === 'driver_only') && (
        <div className={styles.personExtra}>
          <span className={styles.miniLabel}>Can you drive? Each leg counts separately.</span>
          <label className={styles.chk}>
            <input
              type="checkbox"
              checked={drivesValue?.out ?? false}
              onChange={(e) => onDrivesChange(a.key, { out: e.target.checked })}
            />
            Drive there
          </label>
          <label className={styles.chk}>
            <input
              type="checkbox"
              checked={drivesValue?.back ?? false}
              onChange={(e) => onDrivesChange(a.key, { back: e.target.checked })}
            />
            Drive back
          </label>
          {(drivesValue?.out || drivesValue?.back) && (
            <div className={styles.daysRow}>
              <Stepper
                id={`seats-${a.key}`}
                label="Seats in your vehicle, including you"
                value={drivesValue?.seats ?? 4}
                min={1}
                max={99}
                onChange={(n) => onDrivesChange(a.key, { seats: n })}
                groupLabel="Seats in your vehicle"
                lessLabel="One fewer seat"
                moreLabel="One more seat"
              />
              <span className={styles.dayMath}>{Math.max(0, (drivesValue?.seats ?? 4) - 1)} for riders</span>
            </div>
          )}
          {choice === 'full' && (
            <RideFields
              personKey={key}
              name={a.name}
              drivenLegs={{ out: drivesValue?.out ?? false, back: drivesValue?.back ?? false }}
              driversNeeded={driversNeeded}
              values={rides}
              onChange={onRideChange}
            />
          )}
          <LegWhenFields personKey={key} name={a.name} driversNeeded={driversNeeded} values={whens} onChange={onWhenChange} />
        </div>
      )}
      {choice === 'full' && (
        <PickFields personKey={key} name={a.name} groupSets={groupSets} values={picks} onChange={onPickChange} />
      )}
    </div>
  );
});

export default function PersonFirstForm({
  eventId,
  signup,
  household,
  prices,
  questions,
  slots,
  offers,
  existingClaims,
  existing,
  groupSets = NO_GROUP_SETS,
  existingMemberships = [],
  householdGuests = [],
  submitAction,
  cancelAction,
  pay,
  renderProbe
}: {
  pay?: SignupPay;
  eventId: number;
  signup: EventSignup;
  household: Household;
  prices: EventPrice[];
  questions: SignupQuestion[];
  slots: SignupSlot[];
  /** What OTHER families wrote beside the items they are bringing, by slot id (lib/slot-offers). */
  offers?: Record<number, SlotOffer[]>;
  existingClaims: { slotId: number; personKey: string; comment?: string | null }[];
  existing: HouseholdEntry[];
  /** Sets the family may pick a group in (Plans/Event-Logistics.md §B) —
   *  "Tent preference". Blank = the leader decides. */
  groupSets?: PublicGroupSet[];
  existingMemberships?: PartyMembership[];
  /** The household's guests on record (Plans/Guests-As-People.md) — offered
   *  as one-click picks in named mode. */
  householdGuests?: HouseholdGuest[];
  submitAction: (fd: FormData) => void;
  cancelAction: (fd: FormData) => void;
  /** Test-only render-count probe (tests/person-first-form-row-memo.test.tsx)
   *  — never passed in production, never touches markup. */
  renderProbe?: (personKey: string) => void;
}) {
  const slotsTitle = signup.slots_title ?? 'What can you bring?';

  const scouts = household.scouts;
  const adults = household.adults;
  /** A stored `households` row, as opposed to the `scout:<id>` / `leader:<code>`
   *  parties that stand alone. Gates anything that needs a household id. */
  const hasStoredHousehold = /^\d+$/.test(household.key);

  /* person_id is the whole match — the scout_id / scout_parent_id /
     leader_code fallbacks went with their columns (D-066). */
  const priorScout = (s: { id: string; personId: number | null }) =>
    existing.find((e) => e.person_id === s.personId);
  const priorAdult = (a: HouseholdAdult) => existing.find((e) => e.person_id === a.personId);

  const [scoutChoice, setScoutChoice] = useState<Record<string, ScoutChoice>>(() =>
    Object.fromEntries(
      scouts.map((s) => {
        const p = priorScout(s);
        return [s.id, p ? (p.status === 'yes' || p.status === 'waitlist' ? 'yes' : 'no') : ''];
      })
    )
  );
  const [adultChoice, setAdultChoice] = useState<Record<string, AdultChoice>>(() =>
    Object.fromEntries(
      adults.map((a) => {
        const p = priorAdult(a);
        if (!p) return [a.key, ''];
        return [a.key, p.participation === 'driver_only' ? 'driver_only' : 'full'];
      })
    )
  );
  const [tier, setTier] = useState<Record<string, number | null>>(() => {
    const init: Record<string, number | null> = {};
    for (const s of scouts) init[`s:${s.id}`] = priorScout(s)?.price_id ?? null;
    for (const a of adults) init[`a:${a.key}`] = priorAdult(a)?.price_id ?? null;
    return init;
  });
  const [days, setDays] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const s of scouts) init[`s:${s.id}`] = priorScout(s)?.days ?? 1;
    for (const a of adults) init[`a:${a.key}`] = priorAdult(a)?.days ?? 1;
    return init;
  });
  // Driving, per adult: legs + seats INCLUDING the driver (Plans/Event-Logistics.md
  // §A). Prefilled from the prior entry, else the capacity this adult last
  // offered at any event (people.default_vehicle_seats), else an ordinary car.
  const [drives, setDrives] = useState<Record<string, { out: boolean; back: boolean; seats: number }>>(
    () =>
      Object.fromEntries(
        adults.map((a) => {
          const p = priorAdult(a);
          return [
            a.key,
            {
              out: p?.drives_out ?? false,
              back: p?.drives_back ?? false,
              seats: defaultSeats(p?.vehicle_seats_out ?? p?.vehicle_seats_back ?? a.defaultVehicleSeats)
            }
          ];
        })
      )
  );
  // Ride status per person per leg for anyone NOT driving that leg. Defaults
  // to "needs a ride" (Patrick, 2026-08-22) — the other three happen often
  // enough that every one is offered.
  const [rides, setRides] = useState<Record<string, Record<Leg, RideStatus>>>(() => {
    const init: Record<string, Record<Leg, RideStatus>> = {};
    for (const s of scouts) {
      const p = priorScout(s);
      init[`s:${s.id}`] = { out: p?.ride_out ?? 'needs_ride', back: p?.ride_back ?? 'needs_ride' };
    }
    for (const a of adults) {
      const p = priorAdult(a);
      init[`a:${a.key}`] = { out: p?.ride_out ?? 'needs_ride', back: p?.ride_back ?? 'needs_ride' };
    }
    return init;
  });
  const setRide = useCallback(
    (key: string, leg: Leg, value: RideStatus) =>
      setRides((v) => ({ ...v, [key]: { ...(v[key] ?? { out: 'needs_ride', back: 'needs_ride' }), [leg]: value } })),
    []
  );

  // When each leg happens, per person: with the group (null) or a day + time of
  // their own, kept as Central wall-clock parts and sent as an ISO instant.
  const [whens, setWhens] = useState<Record<string, LegWhens>>(() => {
    const init: Record<string, LegWhens> = {};
    for (const s of scouts) {
      const p = priorScout(s);
      init[`s:${s.id}`] = { out: whenOf(p?.out_departs_at), back: whenOf(p?.back_departs_at) };
    }
    for (const a of adults) {
      const p = priorAdult(a);
      init[`a:${a.key}`] = { out: whenOf(p?.out_departs_at), back: whenOf(p?.back_departs_at) };
    }
    return init;
  });
  const setWhen = useCallback(
    (key: string, leg: Leg, patch: Partial<LegWhen>) =>
      setWhens((v) => ({ ...v, [key]: { ...(v[key] ?? { out: NO_WHEN, back: NO_WHEN }), [leg]: { ...(v[key]?.[leg] ?? NO_WHEN), ...patch } } })),
    []
  );

  // Self-select placements: picks[personKey][setId] = groupId | '' (leader decides).
  // Prefilled from the party's existing memberships so an edit shows the tent
  // they already chose (or a leader already put them in).
  const [picks, setPicks] = useState<Record<string, Record<number, number | ''>>>(() => {
    const init: Record<string, Record<number, number | ''>> = {};
    const keyOfEntry = (e: HouseholdEntry) => {
      const sc = e.person_kind === 'scout' ? scouts.find((s) => s.personId === e.person_id) : null;
      if (sc) return `s:${sc.id}`;
      const ad = e.person_kind === 'adult' ? adults.find((a) => a.personId === e.person_id) : null;
      return ad ? `a:${ad.key}` : null;
    };
    const keyByEntryId = new Map(existing.map((e) => [e.id, keyOfEntry(e)]));
    for (const m of existingMemberships) {
      const key = keyByEntryId.get(m.entryId);
      if (!key) continue;
      init[key] = { ...(init[key] ?? {}), [m.setId]: m.groupId };
    }
    return init;
  });
  const setPick = useCallback(
    (key: string, setId: number, groupId: number | '') =>
      setPicks((v) => ({ ...v, [key]: { ...(v[key] ?? {}), [setId]: groupId } })),
    []
  );

  // Guests (Plans/Guests-As-People.md). Named mode: rows seeded from the
  // party's existing guest entries (a guest row is one with a host) so an
  // edit shows who's already listed — each carries its people id, so saving
  // again re-picks the same person. Count mode: the number + note the host
  // entry carries.
  const [guestRows, setGuestRows] = useState<GuestRowValue[]>(() =>
    existing
      .filter((e) => e.host_entry_id != null)
      .map((e) => ({
        personId: e.person_id,
        name: e.guest_name ?? '',
        cls: e.participant_class as GuestRowValue['cls'],
        phone: householdGuests.find((g) => g.personId === e.person_id)?.phone ?? '',
        // A saved guest marked 'no' comes back toggled to Can't make it — the
        // same thing a member's row does.
        attending: e.status === 'yes' || e.status === 'waitlist',
        priceId: e.price_id,
        days: e.days
      }))
  );
  // "Saving changes…" overlay from the moment the form submits (save-feedback.tsx).
  const [saving, setSaving] = useState<SaveIntent | null>(null);
  const [guestCount, setGuestCount] = useState<{ count: number; note: string }>(() => {
    const host = existing.find((e) => e.guest_count > 0);
    return { count: host?.guest_count ?? 0, note: host?.guest_note ?? '' };
  });
  const [notes, setNotes] = useState(existing[0]?.notes ?? '');
  const [newAdults, setNewAdults] = useState<AdHocAdult[]>([]);
  const [claims, setClaims] = useState<Record<number, string[]>>(() => {
    const init: Record<number, string[]> = {};
    // signup-context keys claims by position (a0, a1…); this form keys people
    // by identity (a:<key>) — translate, or an existing claim's chip prints the
    // raw key (lib/claim-keys; found live 2026-08-26).
    for (const c of existingClaims) {
      const key = positionalToIdentityKey(household, c.personKey);
      if (key) init[c.slotId] = [...(init[c.slotId] ?? []), key];
    }
    return init;
  });
  /** slotId -> what this household is bringing for that item. One note per item for the whole household, seeded
   *  from what is saved; other families read it on this page. */
  const [slotComments, setSlotComments] = useState<Record<number, string>>(() => {
    // Two notes on one item (only a leader's edit leaves that) are kept together, never one dropped.
    const init: Record<number, string> = {};
    for (const c of existingClaims) {
      const text = c.comment?.trim();
      if (!text) continue;
      const have = init[c.slotId];
      if (!have) init[c.slotId] = text;
      else if (!have.split('; ').includes(text)) init[c.slotId] = `${have}; ${text}`.slice(0, 300);
    }
    return init;
  });
  const [openSlot, setOpenSlot] = useState<number | null>(null);
  // answers[personKey][questionId]
  const [answers, setAnswers] = useState<Record<string, Record<number, string>>>(() => {
    const init: Record<string, Record<number, string>> = {};
    for (const e of existing) {
      // Both halves key off person_id. The scout half used to read e.scout_id
      // directly; that column is gone (D-066), so a scout is resolved through
      // the household list exactly as an adult already was.
      const adult = e.person_kind === 'adult' ? adults.find((a) => a.personId === e.person_id) : null;
      const scout = e.person_kind === 'scout' ? scouts.find((s) => s.personId === e.person_id) : null;
      const key = scout ? `s:${scout.id}` : adult ? `a:${adult.key}` : null;
      if (!key) continue;
      init[key] = Object.fromEntries((e.answers ?? []).map((x) => [x.question_id, x.value]));
    }
    return init;
  });

  // Kind-level slices, computed once per render (not per row): the same tier
  // list and question set apply to every scout, and to every adult. Hoisting
  // them keeps each row's props referentially stable across renders where
  // `prices`/`questions` haven't changed, which is what lets React.memo below
  // actually skip unrelated rows (Performance-Review-2026-08-27 #15).
  const scoutTiers = useMemo(
    () => prices.filter((p) => p.applies_to === 'both' || p.applies_to === 'scouts'),
    [prices]
  );
  const adultTiers = useMemo(
    () => prices.filter((p) => p.applies_to === 'both' || p.applies_to === 'adults'),
    [prices]
  );
  const scoutAutoTier = useMemo(() => pickAutoTier(scoutTiers), [scoutTiers]);
  const adultAutoTier = useMemo(() => pickAutoTier(adultTiers), [adultTiers]);

  // A named guest is priced like a member of their kind (Patrick, 2026-11-12: Webelos guests came
  // through at $0): youth classes take the scout tiers, an adult guest the adult tiers. A single tier
  // is implied; otherwise the guest's own pick stands while it is still offered to their class.
  const guestTiersFor = useCallback(
    (cls: GuestRowValue['cls']) =>
      cls === 'adult_guest' ? { tiers: adultTiers, auto: adultAutoTier } : { tiers: scoutTiers, auto: scoutAutoTier },
    [adultTiers, adultAutoTier, scoutTiers, scoutAutoTier]
  );
  const pricedGuestRows = useMemo(
    () =>
      guestRows.map((g) => {
        const { tiers, auto } = guestTiersFor(g.cls);
        const chosen = auto ?? tiers.find((t) => t.id === g.priceId) ?? null;
        return { ...g, priceId: chosen?.id ?? null, days: chosen?.per === 'day' ? (g.days ?? 1) : null };
      }),
    [guestRows, guestTiersFor]
  );
  const handleGuestTier = useCallback(
    (key: string, priceId: number) =>
      setGuestRows((rows) => rows.map((r, i) => (`g:${i}` === key ? { ...r, priceId } : r))),
    []
  );
  const handleGuestDays = useCallback(
    (key: string, n: number) => setGuestRows((rows) => rows.map((r, i) => (`g:${i}` === key ? { ...r, days: n } : r))),
    []
  );
  const scoutQuestions = useMemo(
    () => questions.filter((q) => q.applies_to === 'both' || q.applies_to === 'scouts'),
    [questions]
  );
  const adultQuestions = useMemo(
    () => questions.filter((q) => q.applies_to === 'both' || q.applies_to === 'adults'),
    [questions]
  );

  // Stable per-row callbacks — one function identity for the form's whole
  // life, keyed by the id/key each row passes back in. Functional setState
  // means none of these need to close over anything that changes, so they
  // never invalidate a memoised row's props.
  // Pressing the answer that is already chosen takes it back (Patrick, 2026-11-13: "a toggle off"): the person
  // returns to what they were before that answer was picked (nothing yet, or the other answer), and the price
  // and ride fields it opened close again. `before` is only read and written inside these handlers.
  const before = useRef<Record<string, string>>({});
  const handleScoutChoice = useCallback((id: string, choice: ScoutChoice) => {
    setScoutChoice((v) => {
      if (v[id] !== choice) {
        before.current[`s:${id}`] = v[id];
        return { ...v, [id]: choice };
      }
      const prior = before.current[`s:${id}`];
      return prior === undefined ? v : { ...v, [id]: prior as ScoutChoice };
    });
  }, []);
  const handleAdultChoice = useCallback((key: string, choice: AdultChoice) => {
    setAdultChoice((v) => {
      if (v[key] !== choice) {
        before.current[`a:${key}`] = v[key];
        return { ...v, [key]: choice };
      }
      const prior = before.current[`a:${key}`];
      return prior === undefined ? v : { ...v, [key]: prior as AdultChoice };
    });
  }, []);
  const handleTierSelect = useCallback((key: string, priceId: number) => {
    setTier((v) => ({ ...v, [key]: priceId }));
  }, []);
  const handleDaysChange = useCallback((key: string, value: number) => {
    setDays((v) => ({ ...v, [key]: Math.max(1, value || 1) }));
  }, []);
  const handleAnswerChange = useCallback((key: string, questionId: number, value: string) => {
    setAnswers((v) => ({ ...v, [key]: { ...(v[key] ?? {}), [questionId]: value } }));
  }, []);
  const handleDrivesChange = useCallback(
    (key: string, patch: Partial<{ out: boolean; back: boolean; seats: number }>) => {
      setDrives((v) => ({ ...v, [key]: { ...v[key], ...patch } }));
    },
    []
  );

  /** Only people marked as attending can take an item — you bring a dessert
   *  because you're coming. (The donate-without-attending case belongs to
   *  fundraisers, which use the job-first surface instead.) */
  const attendingPeople = () => [
    ...scouts
      .filter((sc) => scoutChoice[sc.id] === 'yes')
      .map((sc) => ({ key: `s:${sc.id}`, name: sc.displayName, kind: 'scout' as const })),
    ...adults
      .filter((a) => adultChoice[a.key] === 'full')
      .map((a) => ({ key: `a:${a.key}`, name: a.name, kind: 'adult' as const }))
  ];

  // Only someone attending holds an item: marking them "Can't make it" lets it go (the items are off the screen
  // with nobody attending, so a claim kept for them would be saved unseen). Their pick returns if they come back.
  const attendingKeys = new Set(attendingPeople().map((p) => p.key));
  const claimersOf = (slotId: number) => (claims[slotId] ?? []).filter((k) => attendingKeys.has(k));
  const filledOf = (sl: SignupSlot) => {
    const mineExisting = existingClaims.filter((c) => c.slotId === sl.id).length;
    return sl.filled - mineExisting + claimersOf(sl.id).length;
  };
  const toggleClaim = (slotId: number, key: string) =>
    setClaims((prev) => {
      const cur = prev[slotId] ?? [];
      return {
        ...prev,
        [slotId]: cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]
      };
    });
  // The note box to put the cursor in, after a press took an item (`n` so taking the same item twice still moves it).
  const [focusNote, setFocusNote] = useState<{ slotId: number; n: number } | null>(null);
  useEffect(() => {
    if (focusNote) document.getElementById(`bring-${focusNote.slotId}`)?.focus();
  }, [focusNote]);
  /**
   * One press on an item is the whole commitment (Patrick, 2026-12-07): it goes to the first person attending who
   * may take it, the item opens, and the cursor lands in "What are you bringing?". Which person holds it rarely
   * matters, so it is a default to change, not a question to answer first. An item the household already holds
   * only opens and closes; a full item opens to say why nobody can take it.
   */
  const pressSlot = (sl: SignupSlot, full: boolean) => {
    if (claimersOf(sl.id).length > 0) return setOpenSlot((v) => (v === sl.id ? null : sl.id));
    const first = full ? undefined : attendingPeople().find((p) => sl.eligibility === 'both' || sl.eligibility === (p.kind === 'scout' ? 'scouts' : 'adults'));
    if (first) {
      toggleClaim(sl.id, first.key);
      setFocusNote((f) => ({ slotId: sl.id, n: (f?.n ?? 0) + 1 }));
    }
    setOpenSlot(sl.id);
  };

  const lines = useMemo(() => {
    const out: { name: string; label: string; amount: number; math: string | null }[] = [];
    for (const s of scouts) {
      if (scoutChoice[s.id] !== 'yes') continue;
      const t = resolveChosenTier(scoutAutoTier, prices, tier[`s:${s.id}`]);
      if (!t) continue;
      const d = t.per === 'day' ? days[`s:${s.id}`] : 1;
      out.push({
        name: s.displayName,
        label: t.label,
        amount: t.amount * d,
        math: t.per === 'day' ? `${money(t.amount)} × ${d} days` : null
      });
    }
    for (const a of adults) {
      const c = adultChoice[a.key];
      if (c === 'driver_only') {
        out.push({ name: a.name, label: 'Driver only — not attending', amount: 0, math: null });
        continue;
      }
      if (c !== 'full') continue;
      const t = resolveChosenTier(adultAutoTier, prices, tier[`a:${a.key}`]);
      if (!t) continue;
      const d = t.per === 'day' ? days[`a:${a.key}`] : 1;
      out.push({
        name: a.name,
        label: t.label,
        amount: t.amount * d,
        math: t.per === 'day' ? `${money(t.amount)} × ${d} days` : null
      });
    }
    // Named guests count too — they ride with an attending member, so only while someone attends.
    const someoneAttends =
      scouts.some((s) => scoutChoice[s.id] === 'yes') || adults.some((a) => adultChoice[a.key] === 'full');
    if (signup.guest_mode === 'named' && someoneAttends) {
      pricedGuestRows.forEach((g, i) => {
        if (!g.attending || g.priceId == null) return;
        const t = prices.find((p) => p.id === g.priceId);
        if (!t) return;
        const d = t.per === 'day' ? (g.days ?? 1) : 1;
        out.push({
          name: g.name.trim() || `Guest ${i + 1}`,
          label: t.label,
          amount: t.amount * d,
          math: t.per === 'day' ? `${money(t.amount)} × ${d} days` : null
        });
      });
    }
    return out;
  }, [scoutChoice, adultChoice, tier, days, scouts, adults, prices, scoutAutoTier, adultAutoTier, signup.guest_mode, pricedGuestRows]);

  const total = lines.reduce((n, l) => n + l.amount, 0);

  // How the family will pay: a request saved with the signup. What is still due is the draft's total less what the
  // ledger says this party has paid; the server recomputes it before any card is charged.
  const [payMethod, setPayMethod] = useState<PayChoice | null>(() => {
    const saved = existing.find((e) => isPayChoice(e.pay_method))?.pay_method;
    return isPayChoice(saved) ? saved : null;
  });
  const [payFrom, setPayFrom] = useState<number | null>(
    () => existing.find((e) => e.pay_from_person_id != null)?.pay_from_person_id ?? pay?.scouts[0]?.personId ?? null
  );
  const paidSoFar = pay?.paid ?? 0;
  const stillDue = Math.max(0, Math.round((total - paidSoFar) * 100) / 100);

  const entries = useMemo(() => {
    const out: Record<string, unknown>[] = [];
    for (const s of scouts) {
      const c = scoutChoice[s.id];
      if (!c) continue;
      const t = c === 'yes' ? resolveChosenTier(scoutAutoTier, prices, tier[`s:${s.id}`]) : null;
      out.push({
        key: `s:${s.id}`,
        person_kind: 'scout',
        scout_id: s.id,
        person_id: s.personId,
        status: c,
        participation: 'full',
        price_id: t?.id ?? null,
        days: t?.per === 'day' ? days[`s:${s.id}`] : null,
        guest_count: 0,
        notes: notes || null,
        ride_out: signup.drivers_needed ? (rides[`s:${s.id}`]?.out ?? 'needs_ride') : null,
        ride_back: signup.drivers_needed ? (rides[`s:${s.id}`]?.back ?? 'needs_ride') : null,
        out_departs_at: c === 'yes' && signup.drivers_needed ? whenToInstant(whens[`s:${s.id}`]?.out) : null,
        back_departs_at: c === 'yes' && signup.drivers_needed ? whenToInstant(whens[`s:${s.id}`]?.back) : null,
        answers:
          c === 'yes'
            ? scoutQuestions
                .map((q) => ({ question_id: q.id, value: answers[`s:${s.id}`]?.[q.id] ?? '' }))
                .filter((x) => x.value !== '')
            : []
      });
    }
    for (const a of adults) {
      const c = adultChoice[a.key];
      if (!c || c === 'no') continue;
      const attending = c === 'full';
      const t = attending ? resolveChosenTier(adultAutoTier, prices, tier[`a:${a.key}`]) : null;
      const d = drives[a.key] ?? { out: false, back: false, seats: 3 };
      out.push({
        key: `a:${a.key}`,
        person_kind: 'adult',
        // person_id is the sole identity sent now (signup_entries_person_uniq
        // + the RPC's party-membership check) — scout_parent_id/leader_code
        // are no longer needed since person_id is always resolvable here.
        person_id: a.personId,
        status: 'yes',
        participation: attending ? 'full' : 'driver_only',
        price_id: t?.id ?? null,
        days: t?.per === 'day' ? days[`a:${a.key}`] : null,
        drives_out: d.out,
        drives_back: d.back,
        // Seats INCLUDING the driver; the DB derives the legacy besides-the-
        // driver column from this. A leg not driven carries a ride status.
        vehicle_seats_out: d.out ? d.seats : null,
        vehicle_seats_back: d.back ? d.seats : null,
        ride_out: d.out || !signup.drivers_needed ? null : (rides[`a:${a.key}`]?.out ?? 'needs_ride'),
        ride_back: d.back || !signup.drivers_needed ? null : (rides[`a:${a.key}`]?.back ?? 'needs_ride'),
        out_departs_at: signup.drivers_needed ? whenToInstant(whens[`a:${a.key}`]?.out) : null,
        back_departs_at: signup.drivers_needed ? whenToInstant(whens[`a:${a.key}`]?.back) : null,
        // Legacy count stays 0 — guests are NAMED ROWS now (hidden `guests`
        // field, written by the submit action under this party's host entry).
        guest_count: 0,
        guest_note: null,
        notes: notes || null,
        answers: attending
          ? adultQuestions
              .map((q) => ({ question_id: q.id, value: answers[`a:${a.key}`]?.[q.id] ?? '' }))
              .filter((x) => x.value !== '')
          : []
      });
    }
    // Count mode: "+N guests" rides on the host entry — the first attending
    // member, an adult when there is one (the same rule the named rows use
    // for their host). Named rows travel in the `guests` field instead.
    if (signup.guest_mode === 'count' && guestCount.count > 0) {
      const hostKey = guestHostKey(out);
      const host = hostKey ? out.find((e) => e.key === hostKey) : null;
      if (host) {
        host.guest_count = guestCount.count;
        host.guest_note = guestCount.note.trim() || null;
      }
    }
    return out;
  }, [
    scoutChoice,
    adultChoice,
    tier,
    days,
    drives,
    rides,
    whens,
    notes,
    scouts,
    adults,
    signup.drivers_needed,
    signup.guest_mode,
    guestCount,
    prices,
    scoutAutoTier,
    adultAutoTier,
    scoutQuestions,
    adultQuestions,
    answers
  ]);

  const anyChoice = entries.length > 0;

  // Dirty = the draft differs from what was on screen when the page loaded
  // (which is what is saved — the page reloads after every save). Save
  // changes is greyed out and reads "Saved" otherwise (Patrick, 2026-08-23:
  // "gray it out when it will do nothing") — the same rule the job board has.
  // Only the notes of items the household still holds travel: giving an item back drops its note.
  const heldComments: Record<number, string> = {};
  for (const slotId of Object.keys(claims)) {
    const text = (slotComments[Number(slotId)] ?? '').trim();
    if (claimersOf(Number(slotId)).length > 0 && text) heldComments[Number(slotId)] = text;
  }
  const draftKey = JSON.stringify({ entries, picks, claims, heldComments, newAdults, guestRows, guestCount, payMethod, payFrom: payMethod === 'scout_account' ? payFrom : null });
  const [savedKey] = useState(() => draftKey); // captured once, on mount
  const hasExisting = existing.length > 0;
  const dirty = draftKey !== savedKey;

  return (
    <form action={submitAction} className={styles.signupForm} onSubmit={(e) => setSaving(intentOf(e))}>
      <SavingOverlay intent={saving} />
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="signupId" value={signup.id} />
      <input type="hidden" name="householdKey" value={household.key} />
      <input type="hidden" name="entries" value={JSON.stringify(entries)} />
      {pay && <input type="hidden" name="payMethod" value={payMethod ?? ''} />}
      {pay && <input type="hidden" name="payFrom" value={payMethod === 'scout_account' && payFrom != null ? payFrom : ''} />}
      <input type="hidden" name="placements" value={JSON.stringify(picks)} />
      <input
        type="hidden"
        name="slotClaims"
        value={JSON.stringify(
          Object.keys(claims).reduce<Record<string, number[]>>((acc, slotId) => {
            for (const k of claimersOf(Number(slotId))) acc[k] = [...(acc[k] ?? []), Number(slotId)];
            return acc;
          }, {})
        )}
      />
      <input type="hidden" name="slotComments" value={JSON.stringify(heldComments)} />
      <input type="hidden" name="newAdults" value={JSON.stringify(newAdults.filter((a) => a.name.trim()))} />

      <p className={styles.formLede}>
        Mark each person, then submit once for the whole household. “Can’t make it” still helps — it
        tells the planners who <em>not</em> to wait for.
      </p>

      {signup.audience !== 'adults' && scouts.length > 0 && (
        <>
          <p className={styles.dayHead}>Scouts</p>
          {scouts.map((s) => (
            <ScoutRow
              key={s.id}
              s={s}
              choice={scoutChoice[s.id]}
              tierId={tier[`s:${s.id}`]}
              days={days[`s:${s.id}`] ?? 1}
              activeTier={resolveChosenTier(scoutAutoTier, prices, tier[`s:${s.id}`])}
              tiers={scoutTiers}
              auto={scoutAutoTier}
              questions={scoutQuestions}
              answers={answers[`s:${s.id}`]}
              rides={rides[`s:${s.id}`]}
              whens={whens[`s:${s.id}`]}
              driversNeeded={!!signup.drivers_needed}
              groupSets={groupSets}
              picks={picks[`s:${s.id}`]}
              onChoice={handleScoutChoice}
              onTierSelect={handleTierSelect}
              onDaysChange={handleDaysChange}
              onAnswerChange={handleAnswerChange}
              onRideChange={setRide}
              onWhenChange={setWhen}
              onPickChange={setPick}
              renderProbe={renderProbe}
            />
          ))}
        </>
      )}

      {signup.audience !== 'scouts' && (
        <>
          <p className={styles.dayHead}>Adults</p>
          {adults.map((a) => (
            <AdultRow
              key={a.key}
              a={a}
              choice={adultChoice[a.key]}
              tierId={tier[`a:${a.key}`]}
              days={days[`a:${a.key}`] ?? 1}
              activeTier={resolveChosenTier(adultAutoTier, prices, tier[`a:${a.key}`])}
              tiers={adultTiers}
              auto={adultAutoTier}
              questions={adultQuestions}
              answers={answers[`a:${a.key}`]}
              drivesValue={drives[a.key]}
              rides={rides[`a:${a.key}`]}
              whens={whens[`a:${a.key}`]}
              driversNeeded={!!signup.drivers_needed}
              groupSets={groupSets}
              picks={picks[`a:${a.key}`]}
              onChoice={handleAdultChoice}
              onTierSelect={handleTierSelect}
              onDaysChange={handleDaysChange}
              onAnswerChange={handleAnswerChange}
              onRideChange={setRide}
              onWhenChange={setWhen}
              onPickChange={setPick}
              onDrivesChange={handleDrivesChange}
              renderProbe={renderProbe}
            />
          ))}

          {/* Parent contact info is hard to collect ahead of time; this is often
              the first moment a second adult's details exist. Saved as a real
              person so the roster improves instead of staying stale.

              Offered only to parties that HAVE a stored household: a new adult
              is written by add_parent_to_household, which needs a household id.
              (It no longer needs that household to contain a SCOUT — that
              requirement went with scout_parents in D-066.) Showing the field
              to a standalone adult would take their input and silently drop it
              on submit, since the action skips the add step when there's no
              household. Growing a committee-only household is a real want, but
              it needs its own design — see Plans/. */}
          {hasStoredHousehold && <div className={styles.addAdult}>
            {newAdults.map((na, i) => (
              <div key={na.tempId} className={styles.addAdultRow}>
                <input
                  className={styles.gateInput}
                  placeholder="Adult's full name"
                  value={na.name}
                  onChange={(e) =>
                    setNewAdults((v) => v.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                  }
                />
                <input
                  className={styles.gateInput}
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  placeholder="Email (optional)"
                  value={na.email}
                  onChange={(e) =>
                    setNewAdults((v) => v.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)))
                  }
                />
                <input
                  className={styles.gateInput}
                  placeholder="Mom / Dad / Guardian"
                  value={na.relationship}
                  onChange={(e) =>
                    setNewAdults((v) =>
                      v.map((x, j) => (j === i ? { ...x, relationship: e.target.value } : x))
                    )
                  }
                />
                <button
                  type="button"
                  className={styles.linkBtn}
                  onClick={() => setNewAdults((v) => v.filter((_, j) => j !== i))}
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              type="button"
              className={styles.addAdultBtn}
              onClick={() =>
                setNewAdults((v) => [
                  ...v,
                  { tempId: `n${v.length}${Date.now()}`, name: '', email: '', relationship: '' }
                ])
              }
            >
              + Add another parent or guardian
            </button>
            <p className={styles.pickerHint}>
              Missing a parent or guardian from the list above? Add them here — we’ll save them to your
              scout’s record so you don’t have to type it again next time. (Friends, siblings and other
              guests go under Guests, below.)
            </p>
          </div>}
        </>
      )}

      {/* Guests sit with the people, not with the jobs (Patrick, 2026-08-23:
          "display guest in the same style as scouts and adults at the top"). */}
      {signup.guest_mode !== 'none' && !guestHostKey(entries) && (
        <GuestsLocked
          mode={signup.guest_mode}
          why="Mark at least one person in your household as Attending first — guests come along with them."
        />
      )}
      {signup.guest_mode === 'named' && guestHostKey(entries) && (
        <GuestRowsEditor
          guests={pricedGuestRows}
          onChange={setGuestRows}
          prompt={signup.guest_prompt}
          previousGuests={householdGuests}
          renderPrice={(g, i) => {
            const { tiers, auto } = guestTiersFor(g.cls);
            return (
              <TierPicker
                personKey={`g:${i}`}
                opts={tiers}
                auto={auto}
                active={prices.find((p) => p.id === g.priceId) ?? null}
                tierId={g.priceId}
                days={g.days ?? 1}
                onTierSelect={handleGuestTier}
                onDaysChange={handleGuestDays}
                label={`Price for guest ${i + 1}`}
              />
            );
          }}
        />
      )}
      {signup.guest_mode === 'count' && guestHostKey(entries) && (
        <GuestCountField
          count={guestCount.count}
          note={guestCount.note}
          onChange={setGuestCount}
          prompt={signup.guest_prompt}
        />
      )}

      {slots.length > 0 && (
        <div className={styles.guestBlock}>
          <p className={styles.dayHead}>{slotsTitle}</p>
          {/* One step at a time: the items stay off the screen until someone is attending. Shown greyed they drew
              presses that did nothing (Patrick, 2026-12-07); one line says what opens them. */}
          {attendingPeople().length === 0 && (
            <p className={styles.recapEmpty}>
              Mark who&rsquo;s attending above, then say what you can bring.
            </p>
          )}
          {attendingPeople().length > 0 && (
            <ul className={styles.slotList}>
              {slots.map((sl) => {
                const mine = claimersOf(sl.id);
                const filled = filledOf(sl);
                const full = sl.needed != null && filled >= sl.needed;
                return (
                  <li key={sl.id}>
                    <button
                      type="button"
                      className={styles.slotTrigger}
                      aria-expanded={openSlot === sl.id}
                      onClick={() => pressSlot(sl, full)}
                    >
                      <span className={styles.slotTop}>
                        <span>
                          <strong>{sl.label}</strong>
                        </span>
                        <span className={styles.slotMeta}>
                          <span className={styles.count}>
                            {sl.needed == null
                              ? `${filled} signed up`
                              : full
                                ? `Covered (${sl.needed}/${sl.needed})`
                                : `${filled} of ${sl.needed}`}
                          </span>
                          <span className={styles.jobCue}>{mine.length > 0 ? 'Change' : 'I can bring this'}</span>
                        </span>
                      </span>
                      {/* Full-width row under the header — see slot-first-form
                          for why this can't live inside the title block. */}
                      {sl.description && (
                        <span className={styles.slotDesc}>{sl.description}</span>
                      )}
                    </button>

                    {(offers?.[sl.id]?.length ?? 0) > 0 && (
                      <div className={styles.offers}>
                        <p className={styles.offersHead}>Already offered</p>
                        <ul className={styles.offerList} aria-label={`Already offered for ${sl.label}`}>
                          {offers![sl.id].map((o, i) => (
                            <li key={i}>
                              {o.text}
                              {o.by && (
                                <>
                                  {' '}
                                  <span className={styles.offerBy}>{o.by}</span>
                                </>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {mine.length > 0 && (
                      <div className={styles.noteRow}>
                        <label className={styles.noteLabel} htmlFor={`bring-${sl.id}`}>
                          What are you bringing? <span className={styles.offerHint}>Optional. Other families see this.</span>
                        </label>
                        <input
                          id={`bring-${sl.id}`}
                          type="text"
                          maxLength={300}
                          className={styles.offerInput}
                          aria-label={`What are you bringing for ${sl.label}?`}
                          value={slotComments[sl.id] ?? ''}
                          onChange={(e) => setSlotComments((v) => ({ ...v, [sl.id]: e.target.value }))}
                        />
                      </div>
                    )}

                    {mine.length > 0 && (
                      <div className={styles.claimerChips}>
                        {mine.map((k) => {
                          const p = attendingPeople().find((x) => x.key === k);
                          return (
                            <span key={k} className={styles.claimerChip}>
                              {(p?.name ?? k).split(' ')[0]}
                              <button
                                type="button"
                                className={styles.claimerX}
                                aria-label="Remove"
                                onClick={() => toggleClaim(sl.id, k)}
                              >
                                ×
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    )}

                    {openSlot === sl.id && (
                      <div className={styles.memberPick}>
                        <p className={styles.pickPrompt}>Who&rsquo;s bringing it?</p>
                        <div className={styles.pickChips}>
                          {attendingPeople().map((p) => {
                            const on = mine.includes(p.key);
                            const elig =
                              sl.eligibility === 'both' ||
                              sl.eligibility === (p.kind === 'scout' ? 'scouts' : 'adults');
                            const blocked = !elig || (full && !on);
                            return (
                              <button
                                key={p.key}
                                type="button"
                                className={`${styles.pickChip} ${on ? styles.pickOn : ''} ${blocked ? styles.pickBlocked : ''}`}
                                disabled={blocked}
                                aria-pressed={on}
                                onClick={() => toggleClaim(sl.id, p.key)}
                              >
                                <span className={styles.pickName}>{p.name}</span>
                                <span className={styles.pickSub}>
                                  {!elig
                                    ? sl.eligibility === 'adults'
                                      ? 'Adults only'
                                      : 'Scouts only'
                                    : full && !on
                                      ? 'Already covered'
                                      : ''}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}



      {signup.notes_prompt && (
        <div className={styles.guestBlock}>
          <p className={styles.dayHead}>Notes</p>
          <label className={styles.gateLabel}>
            {signup.notes_prompt}
            <textarea
              className={styles.notesArea}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
            />
          </label>
        </div>
      )}

      {prices.length > 0 && (
        <div className={styles.recap} aria-live="polite">
          <p className={styles.dayHead}>Your household total</p>
          {lines.length === 0 ? (
            <p className={styles.recapEmpty}>
              Mark someone “Yes” and the math shows up here.
            </p>
          ) : (
            <>
              <ul className={styles.recapList}>
                {lines.map((l, i) => (
                  <li key={i} className={styles.owedLine}>
                    <span>
                      <strong>{l.name}</strong> — {l.label}
                      {l.math && <em className={styles.recapJobs}>{l.math}</em>}
                    </span>
                    <span className={l.amount === 0 ? styles.owedZero : styles.owedAmt}>
                      {money(l.amount)}
                    </span>
                  </li>
                ))}
              </ul>
              <p className={styles.owedTotal}>
                <span>Total owed</span>
                <span>{money(total)}</span>
              </p>
              {paidSoFar > 0 && (
                <>
                  <p className={styles.payStatus}>
                    <span>Paid so far</span>
                    <span className={styles.payStatusPaid}>{money(paidSoFar)}</span>
                  </p>
                  <p className={styles.payStatus}>
                    <span>Still due</span>
                    <span>{money(stillDue)}</span>
                  </p>
                </>
              )}
              {pay && stillDue > 0 && (
                <PaymentOptions
                  payTo={pay.payTo}
                  cardLive={pay.cardLive}
                  due={stillDue}
                  scouts={pay.scouts}
                  value={payMethod}
                  onChange={setPayMethod}
                  payFrom={payFrom}
                  onPayFrom={setPayFrom}
                />
              )}
              {signup.payment_instructions && (
                <p className={styles.payNote}>{signup.payment_instructions}</p>
              )}
            </>
          )}
        </div>
      )}

      <div className={styles.formActions}>
        <button
          type="submit"
          className={styles.gateBtn}
          disabled={hasExisting ? !dirty : !anyChoice}
          title={hasExisting && !dirty ? 'No changes to save yet' : undefined}
        >
          {(() => {
            const byCard = pay?.cardLive && payMethod === 'card' && stillDue > 0 ? ` and pay ${payMoney(cardTotalFor(stillDue).total)} by card` : '';
            if (!hasExisting) return byCard ? `Submit${byCard}` : 'Submit family signup';
            return dirty ? (byCard ? `Save${byCard}` : 'Save changes') : 'Saved';
          })()}
        </button>
        {/* A saved signup that chose card and still owes: the way back to Stripe (a closed tab, a declined card). */}
        {pay?.cardLive && hasExisting && !dirty && payMethod === 'card' && pay.due > 0 && (
          <button type="submit" formAction={pay.payByCardAction} className={styles.gateBtn}>
            Pay {payMoney(cardTotalFor(pay.due).total)} by card
          </button>
        )}
      </div>

      {existing.length > 0 && (
        <p className={styles.cancelRow}>
          <button type="submit" formAction={cancelAction} className={styles.linkBtn} data-intent="cancel">
            Cancel our whole signup
          </button>
        </p>
      )}
    </form>
  );
}
