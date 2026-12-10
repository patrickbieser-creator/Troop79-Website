'use client';

/**
 * "+ Add Scout" — the create-once dialog on the Scouts tabs.
 *
 * Since Phase 6 of Plans/Person-Editor-Rethink.md (2026-09-07) this form
 * CREATES only. Editing an existing scout — identity, details, contact,
 * parents / guardians, status, promote-to-adult — happens on the scout's
 * record page (`roster/[personId]/`), section by section. The edit branch
 * that used to share this component (`row !== null`, updateScout, the
 * Pending Update panel, ScoutRelations) is retired.
 *
 * `ScoutRow` stays exported from here: it is the flat scout + person shape
 * the Scouts grid renders and lib/scout-row.ts builds.
 */
import { useEffect, useRef, useState, useTransition } from 'react';
import { createScout } from '../lookups/actions';
import { INACTIVE_REASON_LABEL, type InactiveReason } from '@/lib/supabase/types';
import { ageOn, gradeLabel, gradYearFromGrade } from '@/lib/demographics';
import { DatePickerField } from '../../_components/date-picker-field';
import { Notice } from '../../_components/notice';
import { SaveButton, SaveFeedback, useSavedSnapshot, useSavePhase } from '../../_components/save-state';
import styles from '../lookups/lookups.module.css';
import { FormSection } from '../../../_components/form-panel';
import { SchoolCombobox } from '../../_components/school-combobox';
import { useSchools } from '../../_components/use-schools';
import { addSchool } from '../lookups/school-actions';
import { Button } from '../../../_components/button';
import { SegmentedControl } from '../../_components/segmented-control';
import saveState from '../../_components/save-state.module.css';
import { HOUSEHOLD_LINK_OPTIONS, linkField } from '@/lib/household-links';
import type { HouseholdOption } from './people-table';

export interface ScoutRow {
  /** people.id — the scout's identity in the person spine. */
  person_id: number | null;
  id: string;
  first_name: string;
  last_name: string;
  /** people.nickname — what the scout goes by; display_name is built from it. */
  nickname: string | null;
  display_name: string;
  patrol: string | null;
  current_rank: string | null;
  bsa_member_id: string | null;
  birthdate: string | null;
  gender: 'M' | 'F' | null;
  /** schools.id (lib/schools.ts). */
  school_id: number | null;
  /** The school's name, read through the join — never the retired scouts.school text. */
  school: string | null;
  graduation_year: number | null;
  swim_class: 'swimmer' | 'beginner' | 'nonswimmer' | null;
  /** Junior Leader override for event sign-ups (Plans/Participant-
   *  Classification.md): null = derive from grade 9–12. */
  junior_leader_override: 'yes' | 'no' | null;
  active: boolean;
  inactive_reason: InactiveReason | null;
  /** A Webelos on the way into the troop (scouts.is_webelos). */
  is_webelos?: boolean;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  phone: string | null;
  email: string | null;
  health_form_date: string | null;
  things_we_should_know: string | null;
}

/** Order the inactive reasons are offered in when a scout is marked inactive.
 *  Server-side validation of the same set lives in lookups/actions.ts. */
const REASON_ORDER: InactiveReason[] = [
  'dropped_out',
  'transferred',
  'moved_away',
  'aged_out',
  'other'
];

/** Section order for the rail nav + numbered section cards (Plans/Admin-Nav-And-
 *  Consistency.md, Section 3). Must match the FormSection calls below 1:1. */
const SECTION_TITLES = [
  'Identity',
  'Demographics',
  'Contact',
  'Things We Should Know',
  'Parents / Guardians',
  'Status'
];

export function ScoutForm({
  onClose,
  webelos = false,
  suggestedId,
  households = []
}: {
  /** Kept on the props so the Scouts tab's call is unchanged; a new scout
   *  has no rank (Current Rank is derived from the ledger), so nothing here
   *  reads the list. */
  ranks: { id: string; display_name: string }[];
  onClose: () => void;
  /** "+ Add Webelos" (Plans/Webelos-On-The-Roster.md): created as a Webelos —
   *  no Active/Inactive choice, ID prefilled with the next cohort's. */
  webelos?: boolean;
  suggestedId?: string;
  /** Family households, each with its adults (lib/household-adults): picking one asks how each adult relates. */
  households?: HouseholdOption[];
}) {
  const [id, setId] = useState(suggestedId ?? '');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [patrol, setPatrol] = useState('');
  const [bsaMemberId, setBsaMemberId] = useState('');
  const [active, setActive] = useState(true);
  const [inactiveReason, setInactiveReason] = useState<InactiveReason | ''>('');
  const [addr1, setAddr1] = useState('');
  const [addr2, setAddr2] = useState('');
  const [city, setCity] = useState('');
  const [stateAbbr, setStateAbbr] = useState('');
  const [zip, setZip] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [healthFormDate, setHealthFormDate] = useState('');
  const [thingsWeShouldKnow, setThingsWeShouldKnow] = useState('');
  const [birthdate, setBirthdate] = useState('');
  const [gender, setGender] = useState<string>('');
  // schools.id; '' = none. The list comes from listSchools (useSchools).
  const [schoolId, setSchoolId] = useState('');
  const { schools } = useSchools();
  const [grade, setGrade] = useState<string>('');
  const [swimClass, setSwimClass] = useState<string>('');
  const [jlOverride, setJlOverride] = useState<string>('');
  const [householdId, setHouseholdId] = useState('');
  // How each adult in the chosen household relates to the new scout; '' = not answered yet (lib/household-links).
  const [relations, setRelations] = useState<Record<number, '' | 'parent_of' | 'guardian_of' | 'none'>>({});
  const [tried, setTried] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const householdAdults = households.find((h) => String(h.id) === householdId)?.adults ?? [];
  const toAsk = householdAdults.filter((a) => !a.carer);
  const autoLinked = householdAdults.filter((a) => a.carer);
  const unanswered = toAsk.filter((a) => !relations[a.personId]);
  const youthWord = webelos ? 'Webelos' : 'scout';
  // Everything that stops a create, in screen order; the first is named beside the button after a try.
  const problems = [
    ...(!id.trim() ? ['add the Internal ID'] : []),
    ...(!firstName.trim() || !lastName.trim() ? ['add the first and last name'] : []),
    ...(!webelos && !active && !inactiveReason ? ['pick a reason for inactive'] : []),
    ...unanswered.map((a) => `say how ${a.name} is related`)
  ];
  // Save standard (2026-08-24): every field the form sends, against what it opened with.
  const { dirty } = useSavedSnapshot(
    JSON.stringify({
      id, firstName, lastName, patrol, bsaMemberId, active, inactiveReason, addr1, addr2, city,
      stateAbbr, zip, phone, email, healthFormDate, thingsWeShouldKnow, birthdate, gender, schoolId,
      grade, swimClass, jlOverride, householdId, relations
    })
  );
  const feedback = useSavePhase();

  // Rail nav + scroll-spy (Plans/Admin-Nav-And-Consistency.md, Section 3) — purely
  // additive wayfinding. Nothing is ever hidden: every section stays in the DOM and
  // visible, so this can't hit the <details> "skipped content" failure mode (D-070).
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [activeSection, setActiveSection] = useState(0);

  useEffect(() => {
    const root = scrollAreaRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const idx = Number((entry.target as HTMLElement).dataset.section);
          if (!Number.isNaN(idx)) setActiveSection(idx);
        });
      },
      { root, threshold: 0.5 }
    );
    sectionRefs.current.forEach((el) => el && observer.observe(el));
    return () => observer.disconnect();
  }, []);

  function scrollToSection(i: number) {
    sectionRefs.current[i]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /** A blocked create marks every problem in place, then brings the first into view and focuses it. */
  function showProblems() {
    setTried(true);
    requestAnimationFrame(() => {
      const first = scrollAreaRef.current?.querySelector<HTMLElement>('[data-bad]');
      first?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      first?.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true });
    });
  }

  function submit() {
    setErr(null);
    if (problems.length > 0) {
      showProblems();
      return;
    }
    const fd = new FormData();
    fd.set('id', id);
    fd.set('first_name', firstName);
    fd.set('last_name', lastName);
    fd.set('patrol', patrol);
    fd.set('bsa_member_id', bsaMemberId);
    fd.set('active', !webelos && active ? 'true' : 'false');
    fd.set('inactive_reason', webelos || active ? '' : inactiveReason);
    if (webelos) fd.set('is_webelos', 'true');
    fd.set('address_line1', addr1);
    fd.set('address_line2', addr2);
    fd.set('city', city);
    fd.set('state', stateAbbr);
    fd.set('zip', zip);
    fd.set('phone', phone);
    fd.set('email', email);
    fd.set('health_form_date', healthFormDate);
    fd.set('things_we_should_know', thingsWeShouldKnow);
    fd.set('birthdate', birthdate);
    fd.set('gender', gender);
    fd.set('school_id', schoolId);
    fd.set('graduation_year', grade === '' ? '' : String(gradYearFromGrade(Number(grade))));
    fd.set('swim_class', swimClass);
    fd.set('junior_leader_override', jlOverride);
    fd.set('household_id', householdId);
    for (const a of toAsk) fd.set(linkField(a.personId), relations[a.personId] ?? '');
    feedback.start();
    startTransition(async () => {
      const res = await createScout(fd);
      if (!res.ok) {
        feedback.fail();
        setErr(res.error ?? 'Save failed');
        return;
      }
      feedback.doneThen(onClose);
    });
  }

  return (
    <div className={styles.editDialogRosterInner}>
      <div className={styles.editDialogHeader}>
        <h3>{webelos ? 'Add Webelos' : 'Add Scout'}</h3>
        <p>
          {webelos
            ? 'The ID is the next cohort’s and stays with them when they cross over. Their advancement is tracked but left out of reports until then.'
            : 'Internal ID is permanent once created. Current Rank is derived from the ledger’s rank-award entries and updates automatically when a BoR is recorded.'}
        </p>
      </div>

      <div className={styles.editRailBody}>
        <nav className={styles.editRail} aria-label="Jump to section">
          {SECTION_TITLES.map((title, i) => (
            <button
              key={title}
              type="button"
              className={`${styles.editRailItem} ${
                activeSection === i ? styles.editRailItemActive : ''
              }`}
              onClick={() => scrollToSection(i)}
            >
              <span className={styles.editRailNum}>{i + 1}</span>
              <span>{title}</span>
            </button>
          ))}
        </nav>

        <div className={styles.editScrollArea} ref={scrollAreaRef}>

      <FormSection
        num={1}
        title="Identity"
        sectionRef={(el) => {
          sectionRefs.current[0] = el;
        }}
      >
        <div className={styles.fieldGrid}>
          <label className={tried && !id.trim() ? `${styles.editField} ${saveState.bad}` : styles.editField} data-bad={tried && !id.trim() ? '' : undefined}>
            <span className={styles.editLabel}>Internal ID</span>
            <input
              type="text"
              value={id}
              onChange={(e) => setId(e.target.value)}
              className={`${styles.editInput} ${styles.editInputMono}`}
              placeholder="e.g. F01"
              required
              aria-invalid={tried && !id.trim()}
            />
          </label>
          <label className={styles.editField}>
            <span className={styles.editLabel}>BSA Member ID</span>
            <input
              type="text"
              value={bsaMemberId}
              onChange={(e) => setBsaMemberId(e.target.value)}
              className={styles.editInput}
              placeholder="(optional)"
            />
          </label>
          <label className={tried && !firstName.trim() ? `${styles.editField} ${saveState.bad}` : styles.editField} data-bad={tried && !firstName.trim() ? '' : undefined}>
            <span className={styles.editLabel}>First Name</span>
            <input
              type="text"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              className={styles.editInput}
              required
              aria-invalid={tried && !firstName.trim()}
            />
          </label>
          <label className={tried && !lastName.trim() ? `${styles.editField} ${saveState.bad}` : styles.editField} data-bad={tried && !lastName.trim() ? '' : undefined}>
            <span className={styles.editLabel}>Last Name</span>
            <input
              type="text"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              className={styles.editInput}
              required
              aria-invalid={tried && !lastName.trim()}
            />
          </label>
          <label className={styles.editField}>
            <span className={styles.editLabel}>Patrol</span>
            <input
              type="text"
              value={patrol}
              onChange={(e) => setPatrol(e.target.value)}
              className={styles.editInput}
              placeholder="e.g. Hawk"
            />
          </label>
          <div className={styles.editField}>
            <span className={styles.editLabel}>Current Rank · derived</span>
            <div className={styles.readOnlyValue}>
              <span className={styles.muted}>— (no rank earned yet)</span>
            </div>
          </div>
        </div>
      </FormSection>

      <FormSection
        num={2}
        title="Demographics"
        sectionRef={(el) => {
          sectionRefs.current[1] = el;
        }}
      >
        <div className={styles.fieldGrid}>
          <label className={styles.editField}>
            <span className={styles.editLabel}>
              Birthdate{ageOn(birthdate || null) !== null ? ` · age ${ageOn(birthdate || null)}` : ''}
            </span>
            <DatePickerField value={birthdate} onChange={setBirthdate} />
          </label>
          <label className={styles.editField}>
            <span className={styles.editLabel}>Gender</span>
            <select value={gender} onChange={(e) => setGender(e.target.value)} className={styles.editInput}>
              <option value="">{'—'}</option>
              <option value="M">Male</option>
              <option value="F">Female</option>
            </select>
          </label>
          <div className={styles.editField}>
            <label className={styles.editLabel} htmlFor="new-scout-school">
              School
            </label>
            <SchoolCombobox
              id="new-scout-school"
              schools={schools}
              value={schoolId === '' ? null : Number(schoolId)}
              onChange={(id) => setSchoolId(id == null ? '' : String(id))}
              onAddSchool={addSchool}
            />
          </div>
          <label className={styles.editField}>
            <span className={styles.editLabel}>
              Grade{grade !== '' ? ` · class of ${gradYearFromGrade(Number(grade))}` : ''}
            </span>
            <select value={grade} onChange={(e) => setGrade(e.target.value)} className={styles.editInput}>
              <option value="">{'—'}</option>
              {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((g) => (
                <option key={g} value={g}>{gradeLabel(g)}</option>
              ))}
            </select>
          </label>
          <label className={styles.editField}>
            <span className={styles.editLabel}>Swim classification</span>
            <select value={swimClass} onChange={(e) => setSwimClass(e.target.value)} className={styles.editInput}>
              <option value="">{'—'}</option>
              <option value="swimmer">Swimmer</option>
              <option value="beginner">Beginner</option>
              <option value="nonswimmer">Non-swimmer</option>
            </select>
          </label>
          <label className={styles.editField}>
            <span className={styles.editLabel}>Junior Leader (event sign-ups)</span>
            <select
              value={jlOverride}
              onChange={(e) => setJlOverride(e.target.value)}
              className={styles.editInput}
              aria-label="Junior Leader override"
            >
              <option value="">Auto — grades 9–12</option>
              <option value="yes">Yes — always a Junior Leader</option>
              <option value="no">No — always a Scout</option>
            </select>
          </label>
        </div>
        <p className={styles.helpText}>
          Age and grade are derived automatically (grade advances each June 15) {'—'} the stored
          value is the graduation class year. Junior Leader (a scout in high school) is derived the
          same way for event sign-ups; the override above pins it either way for this scout.
        </p>
      </FormSection>

      <FormSection
        num={3}
        title="Contact"
        sectionRef={(el) => {
          sectionRefs.current[2] = el;
        }}
      >
        <div className={styles.fieldGrid}>
          <label className={styles.editFieldFull}>
            <span className={styles.editLabel}>Address Line 1</span>
            <input
              type="text"
              value={addr1}
              onChange={(e) => setAddr1(e.target.value)}
              className={styles.editInput}
            />
          </label>
          <label className={styles.editFieldFull}>
            <span className={styles.editLabel}>Address Line 2</span>
            <input
              type="text"
              value={addr2}
              onChange={(e) => setAddr2(e.target.value)}
              className={styles.editInput}
              placeholder="Apt / unit (optional)"
            />
          </label>
          <label className={styles.editField}>
            <span className={styles.editLabel}>City</span>
            <input
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className={styles.editInput}
            />
          </label>
          <div className={styles.editTinyGrid}>
            <label>
              <span className={styles.editLabel}>State</span>
              <input
                type="text"
                value={stateAbbr}
                onChange={(e) => setStateAbbr(e.target.value)}
                className={styles.editInput}
                maxLength={2}
                placeholder="WI"
              />
            </label>
            <label>
              <span className={styles.editLabel}>ZIP</span>
              <input
                type="text"
                value={zip}
                onChange={(e) => setZip(e.target.value)}
                className={styles.editInput}
                placeholder="53202"
              />
            </label>
          </div>
          <label className={styles.editField}>
            <span className={styles.editLabel}>Phone</span>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className={styles.editInput}
              placeholder="(414) 555-1234"
            />
          </label>
          <label className={styles.editField}>
            <span className={styles.editLabel}>Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={styles.editInput}
            />
          </label>
          <label className={styles.editField}>
            <span className={styles.editLabel}>Health Form Date</span>
            <DatePickerField value={healthFormDate} onChange={setHealthFormDate} />
          </label>
        </div>
      </FormSection>

      <FormSection
        num={4}
        title="Things We Should Know"
        sectionRef={(el) => {
          sectionRefs.current[3] = el;
        }}
      >
        <label className={styles.editFieldFull}>
          <span className={styles.editLabel}>Food allergies, medical conditions, special needs</span>
          <textarea
            value={thingsWeShouldKnow}
            onChange={(e) => setThingsWeShouldKnow(e.target.value)}
            className={styles.editInput}
            rows={3}
            placeholder="e.g. Peanut allergy (EpiPen in backpack), asthma inhaler, needs a lower bunk"
          />
        </label>
        <p className={styles.helpText}>
          Visible to leaders only. Feeds a future per-event report listing special needs for
          attending Scouts and adults.
        </p>
      </FormSection>

      <FormSection
        num={5}
        title="Parents / Guardians"
        sectionRef={(el) => {
          sectionRefs.current[4] = el;
        }}
      >
        <div className={styles.fieldGrid}>
          <label className={styles.editFieldFull}>
            <span className={styles.editLabel}>Household</span>
            <select
              className={styles.editInput}
              value={householdId}
              disabled={isPending}
              onChange={(e) => {
                setHouseholdId(e.target.value);
                setRelations({});
              }}
            >
              <option value="">— none —</option>
              {households.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.label}
                </option>
              ))}
            </select>
          </label>
          {toAsk.map((a) => {
            const bad = tried && !relations[a.personId];
            return (
              <div key={a.personId} className={bad ? `${styles.editFieldFull} ${saveState.bad}` : styles.editFieldFull} data-bad={bad ? '' : undefined}>
                <span className={styles.editLabel}>{a.name} is their</span>
                <SegmentedControl
                  name={`scout-relation-${a.personId}`}
                  label={`How ${a.name} is related to this ${youthWord}`}
                  value={relations[a.personId] ?? ''}
                  options={HOUSEHOLD_LINK_OPTIONS}
                  disabled={isPending}
                  onChange={(v) => setRelations((r) => ({ ...r, [a.personId]: v }))}
                />
                {bad && <p className={saveState.badNote}>Choose one. Family emails reach only a parent or guardian.</p>}
              </div>
            );
          })}
        </div>
        {autoLinked.length > 0 && (
          <p className={styles.helpText}>
            {autoLinked.map((a) => a.name).join(' and ')} {autoLinked.length === 1 ? 'is' : 'are'} linked automatically: already a parent in this household.
          </p>
        )}
        {!householdId && (
          <p className={styles.helpText}>Pick their household to link the parents now. Anyone else is added on the record page afterwards.</p>
        )}
      </FormSection>

      <FormSection
        num={6}
        title="Status"
        sectionRef={(el) => {
          sectionRefs.current[5] = el;
        }}
      >
        {webelos ? (
          <p className={styles.helpText}>
            Webelos. Becomes an active scout with this same ID on the record page&rsquo;s Cross over.
          </p>
        ) : (
          <>
        <div className={styles.statusRadioRow}>
          <label className={styles.statusRadio}>
            <input
              type="radio"
              name="status-new"
              checked={active}
              onChange={() => {
                setActive(true);
                setInactiveReason('');
              }}
            />
            <span>Active</span>
          </label>
          <label className={styles.statusRadio}>
            <input
              type="radio"
              name="status-new"
              checked={!active}
              onChange={() => setActive(false)}
            />
            <span>Inactive</span>
          </label>
        </div>
        {!active && (
          <select
            value={inactiveReason}
            onChange={(e) => setInactiveReason(e.target.value as InactiveReason | '')}
            className={`${styles.editInput} ${styles.reasonSelect}`}
            required
          >
            <option value="">— Pick a reason —</option>
            {REASON_ORDER.map((r) => (
              <option key={r} value={r}>
                {INACTIVE_REASON_LABEL[r]}
              </option>
            ))}
          </select>
        )}
        <p className={styles.helpText}>
          Inactive scouts disappear from rosters, dashboards, and the Fast Entry
          picker. Their ledger history is preserved.
        </p>
          </>
        )}
      </FormSection>

        </div>
      </div>

      {err && <Notice className={styles.noticeGutter}>{err}</Notice>}

      <div className={styles.editActionsRow}>
        <Button
          type="button"
          variant="secondary"
          onClick={onClose}
          disabled={isPending}
        >
          Cancel
        </Button>
        <SaveButton
          dirty={dirty}
          pending={isPending}
          isNew
          newLabel={webelos ? 'Create Webelos' : 'Create Scout'}
          blocked={problems.length > 0}
          onBlocked={showProblems}
          onClick={submit}
        />
        {tried && problems.length > 0 && (
          <span className={saveState.problem} role="alert">
            Can&rsquo;t create yet: {problems[0]}
            {problems.length > 1 && <span className={saveState.problemMore}> (+{problems.length - 1} more)</span>}
          </span>
        )}
        <SaveFeedback phase={feedback.phase} />
      </div>
    </div>
  );
}

// FormSection promoted to the shared admin/_components/form-panel (2026-08-24).
