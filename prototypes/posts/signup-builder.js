/* Posts prototype — the Signup tab, replicated from
     next-app/src/app/admin/(workspace)/events/[id]/builder-panels.tsx   (BuilderPanels)
     next-app/src/app/admin/(workspace)/events/[id]/confirmation-panel.tsx (ConfirmationPanel)
     next-app/src/app/admin/(workspace)/events/[id]/bugle-link-field.tsx  (BugleLinkField)
     next-app/src/app/admin/(workspace)/_components/message-editor-dialog.tsx (Customize…)
     next-app/src/app/admin/(workspace)/calendar/[id]/workbench.tsx       (Enable a signup)
   plus the constants they import: lib/guest-mode.ts, lib/group-sets.ts, lib/leader-columns.ts, lib/job-codes.ts,
   lib/event-signup-shared.ts (jobDateNote), lib/email-templates.ts (merge fields), events/actions.ts (PRESETS,
   enableSignup, the dry-run and validation messages).
   Copy is verbatim from those files. Every control changes prototype state; nothing is persisted. */
(function () {
  'use strict';
  var esc = PC.esc;

  /* ── Constants copied from lib/ ──────────────────────────────────── */
  var GUEST_MODES = ['none', 'count', 'named'];
  var GUEST_MODE_LABEL = { none: 'No guests', count: 'Count only', named: 'Named guests' };
  var GUEST_MODE_HINT = {
    none: 'Families sign up only the people in their household.',
    count: 'Families give a number ("+3 guests") on their signup — a Court of Honor, a service project.',
    named: 'Each guest is listed by name and class, and becomes a person with a ride, money and a history — campouts, anything priced.'
  };
  var COUNT_MODE_PRICE_WARNING = 'Guests can’t be charged as a count — switch to Named guests to price them.';
  function defaultGuestPrompt(mode) { return mode === 'count' ? 'How many guests are you bringing?' : 'Bringing anyone else?'; }
  var GUEST_MODE_PRESETS = { 'Ceremony / Recognition': 'count', 'Recognition': 'count', 'Service Project': 'count', 'Recruiting / Outreach': 'count', 'Social Event': 'count', 'Social': 'count', Fundraiser: 'count', 'Campout / Overnight': 'named', 'Summer Camp': 'named', 'High Adventure': 'named' };
  /* events/actions.ts PRESETS (enableSignup) */
  var PRESETS = {
    'Campout / Overnight': [true, true, true, false], 'Day Activity / Outing': [true, true, true, false], 'High Adventure': [true, true, true, true],
    'Summer Camp': [true, true, true, true], 'Service Project': [false, true, true, false], Fundraiser: [false, false, false, false],
    'Advancement Event': [true, true, false, false], Training: [true, false, false, false], 'Ceremony / Recognition': [true, false, false, false],
    'Recognition': [true, false, false, false], 'Leadership / Planning': [true, false, false, false], 'Recruiting / Outreach': [false, false, false, false],
    'Social Event': [false, false, false, false], 'Social': [false, false, false, false]
  };
  var SET_KINDS = ['patrol', 'crew', 'tent', 'cabin', 'car', 'team', 'meal', 'custom'];
  var SET_KIND_LABEL = { patrol: 'Patrol', crew: 'Crew', tent: 'Tent', cabin: 'Cabin', car: 'Car', team: 'Team', meal: 'Meal group', custom: 'Other' };
  var P_PATROLS = { kind: 'patrol', label: 'Patrols', seedFromRoster: true, selfSelect: false, familyVisible: true, defaultCapacity: null };
  var P_TENTS = { kind: 'tent', label: 'Tents', seedFromRoster: false, selfSelect: true, familyVisible: true, defaultCapacity: 2 };
  var P_CREWS = { kind: 'crew', label: 'Crews', seedFromRoster: false, selfSelect: false, familyVisible: true, defaultCapacity: null };
  var P_TEAMS = { kind: 'team', label: 'Teams', seedFromRoster: false, selfSelect: false, familyVisible: true, defaultCapacity: null };
  var SET_PRESETS = { 'Campout / Overnight': [P_PATROLS, P_TENTS], 'High Adventure': [P_CREWS], 'Summer Camp': [P_PATROLS, P_TENTS], 'Service Project': [P_TEAMS] };
  var LEADER_PRESETS = [{ prompt: 'Health form in hand', appliesTo: 'both' }, { prompt: 'Registered with council', appliesTo: 'both' }];
  var JOB_CODE_MAX = 5;
  var MAX_LEADER_RECIPIENTS = 5;
  var MERGE_FIELDS = ['event', 'date', 'time', 'location', 'map', 'deadline', 'link', 'name', 'scouts', 'adults', 'going', 'going_count', 'guests', 'days', 'jobs', 'rides', 'answers', 'notes', 'slip', 'prices', 'amount_due', 'paid', 'paid_note', 'payment', 'changed', 'changes', 'summary'];
  var LEADER_ONLY_FIELDS = ['household', 'email', 'phone', 'roster_link', 'headcount'];
  var FIELD_LABEL = { event: 'Event title', date: 'Date (or date range)', time: 'Start–end time', location: 'Location', map: 'Google Maps link', deadline: 'Signup deadline', link: 'Event page link', name: 'Who signed up (adult)', scouts: 'Scouts going', adults: 'Adults going', going: 'Going (list)', going_count: 'Going (count)', guests: 'Guests', days: 'Days chosen', jobs: 'Jobs claimed', rides: 'Driving / rides', answers: 'Question answers', notes: 'Their notes', slip: 'Permission slip / AHMR', prices: 'Price tiers', amount_due: 'Amount due', paid: 'Paid so far', paid_note: '(paid …) note', payment: 'Payment instructions', changed: 'New / Updated / Cancelled', changes: 'What changed (updates)', summary: 'The whole signup (default layout)', household: 'Household', email: 'Their email', phone: 'Their phone', roster_link: 'Roster link (admin)', headcount: 'Event headcount so far' };
  /* lib/signup-confirmation.ts:156-184 */
  var DEFAULT_SUMMARY_MD = ['**Going**', '[going]', '', '**Guests**', '[guests]', '', '**Days**', '[days]', '', '**Jobs**', '[jobs]', '', '**Rides**', '[rides]', '', '**Prices**', '[prices]', '', '**Amount due:** [amount_due] [paid_note]', '', '[slip]', '', '**Your answers**', '[answers]', '', '**Notes**', '[notes]'].join('\n');
  var DEFAULT_TEMPLATES = {
    family: { subject: 'Signed up: [event]', body: "Hi [name] — you're signed up for **[event]** on [date].\n\nWe'll be at [location]. [map]\n\n**Amount due:** [amount_due]. [payment]\n\nReply to this email if anything changes before [deadline].\n\n[summary]" },
    leader: { subject: '[changed]: [household] — [event]', body: '**[household]** ([email], [phone]) — [changed]. [headcount].\n\n[changes]\n\n[summary]' }
  };
  /* The email template library (Lookups & Admin › Email templates) — prototype rows. */
  var TEMPLATES = [
    { id: 11, kind: 'signup.family', name: 'Campout receipt (packing list)', subject: 'You’re going: [event]', body: "Hi [name] — **[event]**, [date].\n\nMeet at [location]. [map]\n\nPacking list: [link]\n\n**Amount due:** [amount_due]. [payment]\n\n[summary]" },
    { id: 12, kind: 'signup.family', name: 'Fundraiser thank-you', subject: 'Thank you for helping: [event]', body: 'Thanks, [name]. You signed up for [jobs].\n\n[summary]' },
    { id: 13, kind: 'signup.family', name: 'Old campout receipt', retired: true, subject: 'Signup received', body: '[summary]' },
    { id: 21, kind: 'signup.leader', name: 'Short leader note', subject: '[changed] — [household]', body: '[household] [changed]. [headcount].' }
  ];

  function deriveJobCode(label, taken) {
    var words = label.split(/[^A-Za-z0-9]+/).filter(Boolean), base;
    function skeleton(w) { w = w.toUpperCase(); var s = (w[0] + w.slice(1).replace(/[AEIOU]/g, '')).slice(0, 4); return s.length >= 2 ? s : w.slice(0, 4); }
    if (!words.length) base = 'JOB'; else if (words.length === 1) base = skeleton(words[0]); else base = words.slice(0, 4).map(function (w) { return w[0].toUpperCase(); }).join('');
    base = base.slice(0, JOB_CODE_MAX);
    if (!taken[base]) return base;
    for (var n = 2; ; n++) { var c = base.slice(0, JOB_CODE_MAX - String(n).length) + n; if (!taken[c]) return c; }
  }
  function resolveJobCodes(slots) {
    var out = {}, taken = {};
    slots.forEach(function (j) { var c = (j.code || '').trim().toUpperCase(); if (c && !taken[c]) { out[j.id] = c; taken[c] = 1; } });
    slots.forEach(function (j) { if (out[j.id]) return; var c = deriveJobCode(j.label, taken); out[j.id] = c; taken[c] = 1; });
    return out;
  }
  function dayMs(iso) { return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)); }
  function jobDateNote(slotDate, entryDate, endDate) {
    if (!slotDate || !entryDate) return null;
    var last = endDate && endDate > entryDate ? endDate : entryDate;
    if (slotDate >= entryDate && slotDate <= last) return null;
    var before = slotDate < entryDate, days = Math.round(Math.abs(before ? dayMs(entryDate) - dayMs(slotDate) : dayMs(slotDate) - dayMs(last)) / 864e5);
    return days + ' day' + (days === 1 ? '' : 's') + ' ' + (before ? 'before' : 'after') + ' the event';
  }
  function isEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e); }
  function recipientErrors(list) {
    var seen = {};
    return list.map(function (raw) { var e = raw.trim().toLowerCase(); if (!e) return null; if (!isEmail(e)) return 'Not an email address.'; if (seen[e]) return 'Listed twice.'; seen[e] = 1; return null; });
  }
  var M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(iso) { return iso ? M[+iso.slice(5, 7) - 1] + ' ' + (+iso.slice(8, 10)) + ', ' + iso.slice(0, 4) : ''; }
  function parseTyped(s) { var t = Date.parse(s); if (isNaN(t)) return null; var d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function addDaysIso(iso, n) { var d = new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* ── State: one signup per prototype stage ───────────────────────── */
  var store = {}, C = null, nextId = 100;

  function hatSignup(withPeople) {
    var P = withPeople;
    return {
      attendance: true, drivers: true, slip: true, ahmr: true, waitlist: false, guestMode: 'named', guestPrompt: '',
      deadline: '2027-02-15', deadlineTime: '21:00', capacity: '16', audience: 'both', status: P ? 'closed' : 'open',
      payNote: '$300 deposit at signup; the balance is due May 1.', notesPrompt: 'Allergies, medications or anything the trip leaders should know?', slotsTitle: '',
      entries: P ? 15 : 0, unpriced: P ? 1 : 0,
      prices: [{ id: 1, label: 'Scout', amount: 1150, per: 'event', applies: 'scouts' }, { id: 2, label: 'Adult', amount: 950, per: 'event', applies: 'adults' }],
      slots: [
        { id: 1, kind: 'shift', label: 'Van driver, leg 1', code: '', desc: 'Milwaukee to North Platte, then on to Estes Park. Two drivers per van.', date: '2027-07-17', start: '05:00', end: '21:00', who: 'adults', needed: 3, attend: true, claimants: P ? ['Dan Kowalski', 'Tom Brennan'] : [] },
        { id: 2, kind: 'shift', label: 'Van driver, leg 2', code: '', desc: '', date: '2027-07-24', start: '06:00', end: '21:00', who: 'adults', needed: 3, attend: true, claimants: P ? ['Patrick Bieser'] : [] },
        { id: 3, kind: 'task', label: 'Gear shakedown', code: 'GS', desc: 'Bring your full pack to the church Saturday morning; we weigh every pack.', date: '2027-07-10', start: '', end: '', who: 'both', needed: 16, attend: true, claimants: P ? ['Ethan Kowalski', 'Owen Martinez', 'Liam Brennan'] : [] },
        { id: 4, kind: 'task', label: 'Bear canister loan', code: '', desc: 'Lend a bear canister (BV500 or similar). It comes back after the trip.', date: '', start: '', end: '', who: 'both', needed: 2, attend: false, claimants: P ? ['Rachel Martinez'] : [] }
      ],
      questions: [
        { id: 1, prompt: 'Shirt size', type: 'choice', choices: ['YS', 'YM', 'YL', 'S', 'M', 'L', 'XL'], who: 'both', required: true, leader: false, print: false, answers: P ? [['Ethan Kowalski', 'M'], ['Owen Martinez', 'L'], ['Noah Vang', 'S']] : [] },
        { id: 2, prompt: 'Dietary needs', type: 'text', choices: null, who: 'both', required: false, leader: false, print: false, answers: P ? [['Diego Okafor', 'No nuts']] : [] },
        { id: 3, prompt: 'Health form in hand', type: 'choice', choices: ['Yes'], who: 'both', required: false, leader: true, print: false, answers: [] },
        { id: 4, prompt: 'Swim check notes', type: 'text', choices: null, who: 'scouts', required: false, leader: true, print: false, answers: [] }
      ],
      sets: [
        { id: 1, kind: 'crew', label: 'Crews', groups: 2, members: P ? 11 : 0, cap: null, selfSelect: false, familyVisible: true },
        { id: 2, kind: 'car', label: 'Cars', groups: 3, members: P ? 15 : 0, cap: null, selfSelect: false, familyVisible: true },
        { id: 3, kind: 'tent', label: 'Tents', groups: 6, members: P ? 9 : 0, cap: 2, selfSelect: true, familyVisible: true }
      ],
      confirm: { enabled: true, familyEnabled: true, familyTemplateId: 11, familySubject: null, familyBody: null, leaderEnabled: true, leaderTemplateId: null, leaderSubject: null, leaderBody: null, leaderUseFamily: false,
        recipients: ['dan.kowalski@troop-79.com', 'tom.brennan@troop-79.com', '', '', ''] },
      lastError: P ? 'Resend rejected rachel.martinez@exmaple.com (address does not exist).' : ''
    };
  }

  /* workbench "Enable a signup" → events/actions.ts enableSignup: category preset, deadline 5 days before at 9 PM. */
  function enabledSignup(category, startIso) {
    var p = PRESETS[category] || [true, false, false, false];
    return {
      attendance: p[0], drivers: p[1], slip: p[2], ahmr: p[3], waitlist: false, guestMode: GUEST_MODE_PRESETS[category] || 'none', guestPrompt: '',
      deadline: addDaysIso(startIso, -5), deadlineTime: '21:00', capacity: '', audience: 'both', status: 'open',
      payNote: '', notesPrompt: '', slotsTitle: '', entries: 0, unpriced: 0, prices: [], slots: [], questions: [], sets: [],
      confirm: { enabled: false, familyEnabled: true, familyTemplateId: null, familySubject: null, familyBody: null, leaderEnabled: false, leaderTemplateId: null, leaderSubject: null, leaderBody: null, leaderUseFamily: true, recipients: ['', '', '', '', ''] },
      lastError: ''
    };
  }

  function ui(su) {
    if (!su.ui) {
      su.ui = { tab: PC.param('sbtab', 'settings'), error: null, flash: '', priceNote: null, editPrice: null, ePrice: {}, editSlot: null, eSlot: {}, slotDel: null, qDel: null, setDel: null,
        addJobOpen: false, sk: 'shift', sl: '', sc: '', sd: '', sdate: '', ss: '08:00', se: '10:00', sw: 'both', sn: '4', sa: true, slotError: null, slotNote: null,
        pl: '', pa: '0', pp: 'event', pw: 'both', qp: '', qt: 'text', qc: '', qw: 'both', qr: true, ql: false, gl: '', gk: 'tent', gc: '', gs: false,
        dangerArmed: false, dangerWarning: null, copied: false, confirmSaved: clone(su.confirm), confirmFlash: '', editor: null };
    }
    return su.ui;
  }

  function current() { return C ? store[C.key] : null; }

  /* ── Small builders ──────────────────────────────────────────────── */
  function toggle(field, label, hint, checked) {
    return '<label class="sb-toggleRow"><input type="checkbox" data-sbt="' + field + '"' + (checked ? ' checked' : '') + '><span><strong>' + label + '</strong>' + (hint ? '<span class="sb-toggleHint">' + hint + '</span>' : '') + '</span></label>';
  }
  function whoSelect(attr, val, labels) {
    var L = labels || { both: 'Everyone', scouts: 'Scouts', adults: 'Adults' };
    return '<select ' + attr + '>' + ['both', 'scouts', 'adults'].map(function (k) { return '<option value="' + k + '"' + (val === k ? ' selected' : '') + '>' + L[k] + '</option>'; }).join('') + '</select>';
  }
  function saveBtn(attr, dirty, blocked, blockedReason) {
    var disabled = !dirty || blocked;
    var title = !dirty ? 'No changes to save yet' : blocked ? blockedReason : '';
    return '<button type="button" class="btn' + (dirty && !blocked ? ' primary' : '') + '" ' + attr + (disabled ? ' disabled' : '') + (title ? ' title="' + esc(title) + '"' : '') + '>' + (dirty ? 'Save changes' : 'Saved') + '</button>';
  }
  function panel(title, body, actions) {
    return '<section class="sb-panel"><div class="sb-panelHead"><h3>' + title + '</h3>' + (actions ? '<div class="sb-panelActions">' + actions + '</div>' : '') + '</div>' + body + '</section>';
  }

  /* ── The tab ─────────────────────────────────────────────────────── */
  function render() {
    var su = current();
    if (!su) {
      // workbench.tsx, signup tab before a signup exists
      return '<section class="sb-panel"><div class="sb-panelHead"><h3>Signup</h3><div class="sb-panelActions"><button type="button" class="btn" data-sb="enable">Enable a signup</button></div></div>' +
        '<p class="sb-panelHint" style="margin:0">No signup on this entry. Not every event needs one — some you just come to.</p></section>';
    }
    var u = ui(su);
    var h = '<div class="sb">';
    h += '<p class="sb-status" role="status" aria-live="polite">' + (u.flash ? esc(u.flash) : '') + '</p>';
    if (u.error) h += '<p class="sb-err">' + esc(u.error) + '</p>';
    h += blocksPanel(su, u);
    var tabs = [['settings', 'Settings', null], ['prices', 'Price tiers', su.prices.length], ['jobs', 'Jobs', su.slots.length], ['questions', 'Questions', su.questions.length], ['assignments', 'Assignments', su.sets.length]];
    h += '<div class="tabs sb-builderTabs" role="tablist" aria-label="Builder sections">' + tabs.map(function (t) {
      return '<button type="button" role="tab" class="tab" data-sbtab="' + t[0] + '" aria-selected="' + (u.tab === t[0]) + '">' + t[1] + (t[2] != null ? ' <span class="count">' + t[2] + '</span>' : '') + '</button>';
    }).join('') + '</div>';
    if (u.tab === 'settings') h += settingsPanel(su, u) + confirmationPanel(su, u);
    if (u.tab === 'prices') h += pricesPanel(su, u);
    if (u.tab === 'jobs') h += jobsPanel(su, u);
    if (u.tab === 'questions') h += questionsPanel(su, u);
    if (u.tab === 'assignments') h += assignmentsPanel(su, u);
    h += dangerPanel(su, u);
    h += '</div>';
    if (u.editor) h += editorDialog(su, u);
    return h;
  }

  function blocksPanel(su, u) {
    var slotDriven = !su.attendance && su.slots.length > 0;
    var b = '<p class="sb-panelHint">Seeded from the event’s category — change anything. Turning attendance off makes this a job-first signup, where claiming a job <em>is</em> the RSVP.</p>' +
      toggle('attendance', 'Attendance (RSVP per person)', 'Off for fundraisers — the job list becomes the signup.', su.attendance) +
      toggle('drivers', 'Drivers', 'Offer seats per leg, there and back.', su.drivers) +
      '<fieldset class="sb-modeRow"><legend>Guests</legend><div class="sb-modeChoices" role="radiogroup" aria-label="Guest mode">' +
        GUEST_MODES.map(function (m) { return '<label class="sb-modeChoice"><input type="radio" name="sb_guest_mode" value="' + m + '" data-sbguest' + (su.guestMode === m ? ' checked' : '') + '>' + GUEST_MODE_LABEL[m] + '</label>'; }).join('') +
        '</div><span class="sb-toggleHint">' + GUEST_MODE_HINT[su.guestMode] + '</span>' +
        (su.guestMode !== 'none' ? '<label class="sb-modeField"><span class="label">Prompt shown to families (optional)</span><input type="text" maxlength="200" data-sbf="guestPrompt" value="' + esc(su.guestPrompt) + '" placeholder="' + esc(defaultGuestPrompt(su.guestMode)) + '"></label>' : '') +
        (su.guestMode === 'count' && su.prices.length > 0 ? '<div class="notice warn sb-modeField">' + COUNT_MODE_PRICE_WARNING + '</div>' : '') +
      '</fieldset>' +
      toggle('slip', 'Permission slip required', '', su.slip) +
      toggle('ahmr', 'AHMR Part C required', 'Events running 72+ hours.', su.ahmr) +
      toggle('waitlist', 'Waitlist when full', 'Requires a capacity.', su.waitlist) +
      (slotDriven ? '<p class="sb-note">This event is <strong>job-first</strong>: families will see the job list, not a per-person RSVP.</p>' : '');
    return panel('Blocks', b);
  }

  function bugleLink() {
    return 'https://www.troop-79.com/signin/hint?for={{EmailAddress}}&next=' + encodeURIComponent('/posts/' + C.slug + '/signup');
  }
  function settingsPanel(su, u) {
    var b = '<div class="sb-fieldGrid">' +
      '<label><span class="label">Signup deadline</span><span class="sb-dt"><input type="text" data-sbf="deadlineText" value="' + fmtDate(su.deadline) + '" aria-label="Deadline date"><input type="time" data-sbf="deadlineTime" value="' + su.deadlineTime + '" aria-label="Deadline time"></span></label>' +
      '<label><span class="label">Capacity (blank = no limit)</span><input type="number" min="1" data-sbf="capacity" value="' + esc(su.capacity) + '"></label>' +
      '<label><span class="label">Who it’s for</span>' + whoSelect('data-sbf="audience"', su.audience, { both: 'Everyone', scouts: 'Scouts only', adults: 'Adults only' }) + '</label>' +
      '<label><span class="label">Status</span><select data-sbf="status"><option value="open"' + (su.status === 'open' ? ' selected' : '') + '>Open</option><option value="closed"' + (su.status === 'closed' ? ' selected' : '') + '>Closed</option></select></label>' +
      '</div>' +
      '<label class="sb-fullField"><span class="label">Payment note (optional)</span><textarea rows="2" data-sbf="payNote" placeholder="Only what is different for this event. Venmo, PayPal, check, cash, scout account and card are listed for every event.">' + esc(su.payNote) + '</textarea></label>' +
      '<label class="sb-fullField"><span class="label">Question to ask each household (optional)</span><input type="text" data-sbf="notesPrompt" placeholder="e.g. Allergies or dietary needs we should know about?" value="' + esc(su.notesPrompt) + '"></label>' +
      '<div class="sb-fullField"><span class="label">Bugle “Register Now” link</span><div class="sb-bugleRow"><input type="text" readonly value="' + esc(bugleLink()) + '" aria-label="Bugle Register Now link" data-sbselect><button type="button" class="btn sm" data-sb="copy">' + (u.copied ? 'Copied' : 'Copy') + '</button></div>' +
        '<span class="sb-addHint">Paste as the button link in EmailOctopus. It fills in each family’s own address, so a parent lands on this signup one tap from a sign-in code — no troop password, no name search.</span></div>';
    return panel('Settings', b);
  }

  /* ── Confirmation email (confirmation-panel.tsx) ─────────────────── */
  function ctxSample() {
    return { event: C.title, date: C.dateLabel, time: '5:00 AM – 9:00 PM', location: C.location || 'Rocky Mountain National Park', map: 'Map', deadline: 'Feb 15, 2027', link: 'troop-79.com/posts/' + C.slug,
      name: 'Alex', household: 'Sample', changed: 'New', email: 'alex@example.com', phone: '(414) 555-0100', headcount: '15 going', amount_due: '$1,150.00', payment: 'Pay by Venmo, PayPal, check, cash, scout account or card.', summary: '' };
  }
  function fill(str, ctx) { return str.replace(/\[([a-z_]+)\]/g, function (m, k) { return ctx[k] != null ? ctx[k] : m; }); }
  function templateFor(c, aud) { var id = aud === 'family' ? c.familyTemplateId : c.leaderTemplateId; return TEMPLATES.filter(function (t) { return t.id === id; })[0] || null; }
  function overrideFor(c, aud) { return aud === 'family' ? { subject: c.familySubject, body: c.familyBody } : { subject: c.leaderSubject, body: c.leaderBody }; }
  function customized(c, aud) { var o = overrideFor(c, aud); return !!(o.subject && o.body); }
  function resolved(c, aud) { var o = overrideFor(c, aud); if (o.subject && o.body) return o; return templateFor(c, aud) || DEFAULT_TEMPLATES[aud]; }

  function picker(c, aud) {
    var kind = aud === 'family' ? 'signup.family' : 'signup.leader', cur = aud === 'family' ? c.familyTemplateId : c.leaderTemplateId;
    var opts = TEMPLATES.filter(function (t) { return t.kind === kind && (!t.retired || t.id === cur); });
    return '<label class="sb-fullField"><span class="label">Template</span><select data-sbc="' + (aud === 'family' ? 'familyTemplateId' : 'leaderTemplateId') + '"><option value="">Built-in default</option>' +
      opts.map(function (t) { return '<option value="' + t.id + '"' + (t.id === cur ? ' selected' : '') + '>' + esc(t.name) + (t.retired ? ' (retired)' : '') + '</option>'; }).join('') + '</select></label>' +
      '<p class="sb-confirmSubject"><span class="sb-addHint">Subject: </span>' + esc(fill(resolved(c, aud).subject, ctxSample())) + (customized(c, aud) ? ' <span class="chip">Customized</span>' : '') + '</p>' +
      '<div class="sb-confirmActions"><button type="button" class="btn sm" data-sbedit="' + aud + '">Customize for this event…</button>' + (customized(c, aud) ? '<button type="button" class="quiet" data-sbreset="' + aud + '">Reset to template</button>' : '') + '</div>';
  }
  function confirmationPanel(su, u) {
    var c = su.confirm, dirty = JSON.stringify(c) !== JSON.stringify(u.confirmSaved);
    var errs = recipientErrors(c.recipients), blocked = errs.some(Boolean);
    var actions = '<button type="button" class="btn" data-sb="cdiscard"' + (dirty ? '' : ' disabled') + '>Discard changes</button>' + saveBtn('data-sb="csave"', dirty, blocked, 'Fix the leader addresses first');
    var b = '<p class="sb-panelHint">Sent automatically when a family submits, updates or cancels a signup. Pick a library template per audience, or customize the words for this event only.</p>' +
      (su.lastError ? '<div class="notice warn">Last send failed: ' + esc(su.lastError) + '</div>' : '') +
      (u.confirmFlash ? '<p class="sb-okNote" role="status">' + u.confirmFlash + '</p>' : '') +
      '<label class="sb-toggleRow"><input type="checkbox" data-sbc="enabled"' + (c.enabled ? ' checked' : '') + '><span><strong>Send confirmation emails</strong><span class="sb-toggleHint">Off: nothing is sent for this signup.</span></span></label>';
    if (c.enabled) {
      b += '<div class="sb-sec"><span class="sec-num" aria-hidden="true">1</span><h4>Family receipt</h4>' +
        '<label class="sb-toggleRow"><input type="checkbox" data-sbc="familyEnabled"' + (c.familyEnabled ? ' checked' : '') + '><span><strong>Email the family a receipt</strong><span class="sb-toggleHint">Every signed-up member with an email, plus the adult who submitted.</span></span></label>' +
        (c.familyEnabled ? picker(c, 'family') : '') + '</div>';
      b += '<div class="sb-sec"><span class="sec-num" aria-hidden="true">2</span><h4>Leader notification</h4>' +
        '<label class="sb-toggleRow"><input type="checkbox" data-sbc="leaderEnabled"' + (c.leaderEnabled ? ' checked' : '') + '><span><strong>Notify leaders of each signup</strong></span></label>';
      if (c.leaderEnabled) {
        b += '<label class="sb-toggleRow"><input type="checkbox" data-sbc="leaderUseFamily"' + (c.leaderUseFamily ? ' checked' : '') + '><span><strong>Use the family message</strong></span></label>' +
          (c.leaderUseFamily ? '<p class="sb-panelHint">Leaders receive exactly what the family receives.</p>' : picker(c, 'leader')) +
          '<div class="sb-fieldGrid">' + c.recipients.map(function (a, i) {
            return '<label><span class="label">Leader address ' + (i + 1) + '</span><input type="email" data-sbr="' + i + '" value="' + esc(a) + '"' + (errs[i] ? ' aria-invalid="true" class="sb-bad"' : '') + '>' + (errs[i] ? '<span class="sb-err">' + errs[i] + '</span>' : '') + '</label>';
          }).join('') + '</div><p class="sb-addHint">Reply-To is the first address.</p>';
      }
      b += '</div>';
    }
    return panel('Confirmation email <span class="sb-help" title="Template: wording from the library under Lookups &amp; Admin › Email templates. Customize copies it into this event only. Up to five leader addresses; the first is the Reply-To.">ⓘ</span>', b, actions);
  }

  /* The Customize… dialog (message-editor-dialog.tsx). */
  function editorDialog(su, u) {
    var e = u.editor, aud = e.aud, fields = MERGE_FIELDS.concat(aud === 'leader' ? LEADER_ONLY_FIELDS : []);
    var dirty = e.subject !== e.savedSubject || e.body !== e.savedBody, blocked = !e.subject.trim() || !e.body.trim();
    var ctx = ctxSample(); if (e.as !== 'sample') { ctx.name = e.as === 'k' ? 'Dan' : 'Rachel'; ctx.household = e.as === 'k' ? 'Kowalski' : 'Martinez'; ctx.summary = e.as === 'k' ? 'Going: Ethan Kowalski, Dan Kowalski' : 'Going: Owen Martinez, Rachel Martinez'; }
    var subj = fill(e.subject, ctx), body = fill(e.body, ctx);
    var html = body.split(/\n\n/).map(function (p) { return '<p>' + esc(p).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\n/g, '<br>') + '</p>'; }).join('');
    return '<div class="scrim" data-sbscrim><div class="dialog sb-editor" role="dialog" aria-modal="true" aria-labelledby="sbEdH">' +
      '<h2 id="sbEdH">' + (aud === 'family' ? 'Customize the family receipt' : 'Customize the leader notification') + '</h2>' +
      '<p class="sb-addHint" style="margin:0 0 10px">' + (aud === 'family' ? 'Signup — family receipt' : 'Signup — leader notification') + ' · markdown · fields in [brackets] fill in when the email is sent</p>' +
      '<div class="sb-split"><div>' +
        '<label class="label" for="sbSubj">Subject</label><input class="input" id="sbSubj" data-sbe="subject" value="' + esc(e.subject) + '">' +
        '<label class="label" for="sbBody" style="margin-top:10px">Message</label>' +
        '<div class="mdtoolbar" role="group" aria-label="Insert a merge field">' + fields.map(function (f) { return '<button type="button" class="quiet sb-token" data-sbtok="' + f + '" title="' + esc(FIELD_LABEL[f]) + '">[' + f + ']</button>'; }).join('') + '</div>' +
        '<textarea class="textarea" id="sbBody" data-sbe="body" rows="10" placeholder="Markdown — **bold**, *italic*, [links](https://…), - lists, ## headings">' + esc(e.body) + '</textarea>' +
        '<details class="cheat"><summary>Markdown cheat sheet</summary><div class="cheat-grid"><code>## Heading</code><span>Section heading</span><code>**bold**</code><span>Bold text</span><code>[text](url)</code><span>Link</span><code>- item</code><span>Bulleted list</span></div></details>' +
        '<div style="margin-top:6px"><button type="button" class="quiet" data-sb="summarylayout">Show the summary layout</button> <span class="sb-addHint">Inserts the Going / Guests / Days… block so you can edit its captions and order. Sections left empty disappear.</span></div>' +
      '</div><aside class="sb-preview" aria-label="Preview"><div class="sb-previewHead"><span class="label" style="margin:0">Preview</span><button type="button" class="quiet" data-sb="plaintext" aria-pressed="' + !!e.text + '">' + (e.text ? 'Show HTML' : 'Plain-text') + '</button></div>' +
        '<label class="sb-addHint">Preview as <select data-sbe="as"><option value="sample"' + (e.as === 'sample' ? ' selected' : '') + '>Sample family</option><option value="k"' + (e.as === 'k' ? ' selected' : '') + '>Kowalski</option><option value="m"' + (e.as === 'm' ? ' selected' : '') + '>Martinez</option></select></label>' +
        '<div class="sb-emailFrame" aria-live="polite">' + (e.text ? '<pre>' + esc(subj + '\n\n' + body) + '</pre>' : '<h4 style="margin:0 0 8px">' + esc(subj || '(no subject)') + '</h4>' + html + '<p><span class="btn sm primary">' + (aud === 'leader' ? 'Open roster' : 'Open event') + '</span></p>') + '</div>' +
        '<p class="sb-addHint">' + (e.as === 'sample' ? 'Sample family, this event’s real dates and place.' : (e.as === 'k' ? 'Kowalski' : 'Martinez') + '’s real signup.') + '</p>' +
      '</aside></div>' +
      '<div class="bar"><button type="button" class="btn" data-sb="edcancel">Cancel</button><button type="button" class="btn" data-sb="eddiscard"' + (dirty ? '' : ' disabled') + '>Discard changes</button>' +
        '<button type="button" class="btn' + (dirty && !blocked ? ' primary' : '') + '" data-sb="edsave"' + (!dirty || blocked ? ' disabled' : '') + ' title="' + (!dirty ? 'No changes to save yet' : blocked ? 'Subject and message are both required' : '') + '">' + (dirty ? 'Save message' : 'Saved') + '</button></div>' +
      '</div></div>';
  }

  /* ── Price tiers ─────────────────────────────────────────────────── */
  function pricesPanel(su, u) {
    var b = '<p class="sb-panelHint">No tiers = a free event. Costs differ by who’s attending, so add one per class of participant. Amount owed is always derived, never stored. Adding or editing a tier automatically prices any existing entry wherever the choice is unambiguous.</p>' +
      (u.priceNote ? '<p class="sb-note">' + esc(u.priceNote) + '</p>' : '') +
      (su.guestMode === 'count' ? '<div class="notice warn">' + COUNT_MODE_PRICE_WARNING + '</div>' : '');
    if (su.prices.length) {
      b += '<table class="sb-miniTable"><tbody>' + su.prices.map(function (p) {
        if (u.editPrice === p.id) {
          var e = u.ePrice, dirty = JSON.stringify(e) !== JSON.stringify(priceDraft(p));
          return '<tr class="sb-editRow"><td colspan="4"><div class="sb-addRow">' +
            '<input data-sbep="label" placeholder="Label" value="' + esc(e.label) + '" aria-label="Tier label">' +
            '<input type="number" min="0" step="0.01" data-sbep="amount" value="' + esc(e.amount) + '" aria-label="Amount">' +
            '<select data-sbep="per" aria-label="Per"><option value="event"' + (e.per === 'event' ? ' selected' : '') + '>per event</option><option value="day"' + (e.per === 'day' ? ' selected' : '') + '>per day</option></select>' +
            whoSelect('data-sbep="applies" aria-label="Who"', e.applies) +
            saveBtn('data-sbpsave="' + p.id + '"', dirty, !e.label.trim(), 'A label is required') +
            '<button type="button" class="sb-rowDel" data-sb="pcancel">Cancel</button></div></td></tr>';
        }
        return '<tr><td><strong>' + esc(p.label) + '</strong></td><td>$' + p.amount + (p.per === 'day' ? '/day' : '') + '</td><td>' + p.applies + '</td>' +
          '<td class="sb-rowActions"><button type="button" class="sb-rowEdit" data-sbpedit="' + p.id + '">Edit</button><button type="button" class="sb-rowDel" data-sbpdel="' + p.id + '">Remove</button></td></tr>';
      }).join('') + '</tbody></table>';
    }
    b += '<div class="sb-addRow"><input placeholder="Label (e.g. Adult — chaperone)" data-sbd="pl" value="' + esc(u.pl) + '" aria-label="New tier label"><input type="number" min="0" step="0.01" data-sbd="pa" value="' + esc(u.pa) + '" aria-label="New tier amount">' +
      '<select data-sbd="pp" aria-label="New tier per"><option value="event"' + (u.pp === 'event' ? ' selected' : '') + '>per event</option><option value="day"' + (u.pp === 'day' ? ' selected' : '') + '>per day</option></select>' +
      whoSelect('data-sbd="pw" aria-label="New tier who"', u.pw) + '<button type="button" class="btn primary" data-sb="padd">Add tier</button></div>';
    if (su.prices.length) b += '<button type="button" class="sb-rowEdit" data-sb="backfill">Apply to existing entries</button>';
    return panel('Price tiers', b);
  }
  function priceDraft(p) { return { label: p.label, amount: String(p.amount), per: p.per, applies: p.applies }; }
  /* events/actions.ts backfillNote(): what the prototype's one un-priced entry turns into. */
  function backfill(su) {
    if (!su.entries || !su.unpriced) return null;
    var adultTiers = su.prices.filter(function (p) { return p.applies === 'adults' || p.applies === 'both'; });
    if (adultTiers.length === 1 && adultTiers[0].per === 'event') { su.unpriced = 0; return 'Priced 1 existing entry automatically.'; }
    if (!adultTiers.length) return null;
    return 'Priced 0 existing entries automatically. 1 entry needs a tier assigned by hand (' + (adultTiers.length > 1 ? 'more than one tier could apply' : 'per-day pricing has no stored day count for them') + ').';
  }

  /* ── Jobs ────────────────────────────────────────────────────────── */
  function slotDraft(sl) { return { label: sl.label, code: sl.code, desc: sl.desc, date: sl.date, start: sl.start, end: sl.end, who: sl.who, needed: sl.needed == null ? '' : String(sl.needed), attend: sl.attend ? '1' : '' }; }
  function jobsPanel(su, u) {
    var codes = resolveJobCodes(su.slots), taken = {}; Object.keys(codes).forEach(function (k) { taken[codes[k]] = 1; });
    var suggested = u.sl.trim() ? deriveJobCode(u.sl, taken) : '';
    var b = '<div class="sb-fieldGrid"><label><span class="label">What families see this called</span><input type="text" data-sbf="slotsTitle" placeholder="e.g. What can you bring?" value="' + esc(su.slotsTitle) + '"></label></div>' +
      '<p class="sb-panelHint">One mechanism: a task is a shift without times. A task that doesn’t need attendance (a donation) can be claimed by someone who isn’t coming. Detail that applies to one job goes in that job’s own description — the event’s description covers the rest. Each job has a short <strong>code</strong> — its column header on the roster grid; leave it blank to use the suggested one.</p>';
    if (su.slots.length) {
      b += '<div class="tablewrap"><table class="sb-miniTable"><thead><tr><th>Job</th><th>When</th><th>Who</th><th>Needed</th><th aria-label="Actions"></th></tr></thead><tbody>' + su.slots.map(function (sl) {
        var isShift = sl.kind === 'shift';
        if (u.editSlot === sl.id) {
          var e = u.eSlot, dirty = JSON.stringify(e) !== JSON.stringify(slotDraft(sl));
          return '<tr class="sb-editRow"><td colspan="5"><div class="sb-addRow">' +
            '<input data-sbes="label" placeholder="Job name" value="' + esc(e.label) + '" aria-label="Job name">' +
            '<input class="sb-codeInput" data-sbes="code" maxlength="' + JOB_CODE_MAX + '" placeholder="' + codes[sl.id] + '" value="' + esc(e.code) + '" aria-label="Roster code" title="Roster column code — 1–5 letters or digits, unique on this event. Blank uses the suggested one.">' +
            '<input class="sb-dateField" data-sbes="dateText" value="' + fmtDate(e.date) + '" placeholder="Date" aria-label="Job date">' +
            (isShift ? '<input type="time" data-sbes="start" value="' + e.start + '" aria-label="Starts"><input type="time" data-sbes="end" value="' + e.end + '" aria-label="Ends">' : '') +
            whoSelect('data-sbes="who" aria-label="Who"', e.who) +
            '<input type="number" min="1" placeholder="needed" data-sbes="needed" value="' + esc(e.needed) + '" aria-label="Needed">' +
            (!isShift ? '<label class="sb-inlineChk"><input type="checkbox" data-sbes="attend"' + (e.attend === '1' ? ' checked' : '') + '>needs attendance</label>' : '') +
            '<label class="sb-addDescField"><span class="label">Description (optional)</span><textarea rows="2" data-sbes="desc" placeholder="What this job involves">' + esc(e.desc) + '</textarea></label>' +
            saveBtn('data-sbssave="' + sl.id + '"', dirty, !e.label.trim(), 'A job name is required') +
            '<button type="button" class="sb-rowDel" data-sb="scancel">Cancel</button></div></td></tr>';
        }
        if (u.slotDel && u.slotDel.id === sl.id) {
          var claimed = u.slotDel.claimed;
          return '<tr class="sb-editRow"><td colspan="5"><p class="sb-err">' + (claimed ? esc(u.slotDel.message) : 'Remove “' + esc(sl.label) + '”?') + '</p>' +
            (claimed ? '<p class="sb-panelHint">' + sl.claimants.map(esc).join(', ') + '</p>' : '') +
            '<div class="sb-addRow"><button type="button" class="btn danger" data-sbsdel="' + sl.id + '">' + (claimed ? 'Yes, remove anyway' : 'Yes, remove') + '</button><button type="button" class="sb-rowEdit" data-sb="skeep">Keep it</button></div></td></tr>';
        }
        var note = jobDateNote(sl.date || null, C.startIso, C.endIso);
        return '<tr><td><button type="button" class="sb-rowLabelBtn" data-sbsedit="' + sl.id + '" title="Edit this job — the code in parentheses is its roster column header">' + esc(sl.label) + ' (' + codes[sl.id] + ')</button>' +
          (!isShift ? '<span class="sb-tag">task</span>' : '') + (!sl.attend ? '<span class="sb-tag">no attendance</span>' : '') +
          (sl.desc ? '<span class="sb-rowDesc">' + esc(sl.desc) + '</span>' : '') +
          (sl.claimants.length ? '<span class="sb-rowDesc">' + sl.claimants.length + ' claimed</span>' : '') + '</td>' +
          '<td class="sb-nowrap">' + (sl.date || '—') + ' ' + (sl.start ? sl.start + '–' + sl.end : '') + (note ? '<span class="sb-offEventNote" title="This job\'s date is outside the event">' + note + '</span>' : '') + '</td>' +
          '<td>' + sl.who + '</td><td class="sb-nowrap">' + (sl.needed == null ? 'no limit' : sl.needed + ' needed') + '</td>' +
          '<td class="sb-rowActions"><button type="button" class="sb-rowDup" data-sbsdup="' + sl.id + '">Duplicate</button><button type="button" class="sb-rowEdit" data-sbsedit="' + sl.id + '">Edit</button><button type="button" class="sb-rowDel" data-sbsask="' + sl.id + '">Remove</button></td></tr>';
      }).join('') + '</tbody></table></div>';
    }
    /* v1.276.2: with the Add-a-job card closed, a refused Edit or Remove reports under the list (builder-panels.tsx). */
    if (!u.addJobOpen && u.slotError) b += '<p class="sb-err" role="alert">' + esc(u.slotError) + '</p>';
    if (u.addJobOpen) {
      b += '<form class="sb-addCard" data-sbaddjob><h4>Add a job</h4><div class="sb-addRow">' +
        '<label class="sb-addField"><span class="label">Type</span><select data-sbd="sk"><option value="shift"' + (u.sk === 'shift' ? ' selected' : '') + '>Shift (timed)</option><option value="task"' + (u.sk === 'task' ? ' selected' : '') + '>Task (untimed)</option></select></label>' +
        '<label class="sb-addField"><span class="label">Job name</span><input id="sbJobName" data-sbd="sl" placeholder="e.g. Setup crew" value="' + esc(u.sl) + '"></label>' +
        '<label class="sb-addField" title="Roster column code — 1–5 letters or digits, unique on this event. Blank uses the suggested one."><span class="label">Code</span><input class="sb-codeInput" data-sbd="sc" maxlength="' + JOB_CODE_MAX + '" placeholder="' + (suggested || 'auto') + '" value="' + esc(u.sc) + '"></label>' +
        '<label class="sb-addField"><span class="label">Date</span><input class="sb-dateField" data-sbd="sdateText" value="' + fmtDate(u.sdate) + '"></label>' +
        (u.sk === 'shift' ? '<label class="sb-addField"><span class="label">Starts</span><input type="time" data-sbd="ss" value="' + u.ss + '"></label><label class="sb-addField"><span class="label">Ends</span><input type="time" data-sbd="se" value="' + u.se + '"></label>' : '') +
        '<label class="sb-addField"><span class="label">Who</span>' + whoSelect('data-sbd="sw"', u.sw) + '</label>' +
        '<label class="sb-addField"><span class="label">Needed</span><input type="number" min="1" placeholder="no limit" data-sbd="sn" value="' + esc(u.sn) + '"></label>' +
        (u.sk === 'task' ? '<label class="sb-inlineChk"><input type="checkbox" data-sbd="sa"' + (u.sa ? ' checked' : '') + '>needs attendance</label>' : '') +
        '</div><label class="sb-addDescField"><span class="label">Description (optional)</span><textarea rows="2" data-sbd="sd" placeholder="What this job involves — e.g. “Bring a folding table, 6ft or larger. Drop off Friday evening.”">' + esc(u.sd) + '</textarea></label>' +
        '<div class="sb-addCardActions"><button type="submit" class="btn primary">Add job</button><button type="button" class="sb-rowEdit" data-sb="jobdone">Done</button><span class="sb-addHint">Enter adds the job and puts the cursor back in the name — everything else stays for the next one.</span></div>' +
        (u.slotError ? '<p class="sb-err">' + esc(u.slotError) + '</p>' : '') + (u.slotNote ? '<p class="sb-okNote" role="status">' + esc(u.slotNote) + '</p>' : '') + '</form>';
    }
    return panel('Jobs — shifts &amp; tasks' + (su.slots.length ? ' (' + su.slots.length + ')' : ''), b, u.addJobOpen ? '' : '<button type="button" class="btn primary" data-sb="addjob">Add a job</button>');
  }

  /* ── Questions ───────────────────────────────────────────────────── */
  function questionsPanel(su, u) {
    var b = '<p class="sb-panelHint">Per person, not per household — the ski outing needs every skier’s own height, weight and shoe size before the rental shop can stage gear. Answers are validated server-side.</p>';
    if (su.questions.length) {
      b += '<div class="tablewrap"><table class="sb-miniTable"><tbody>' + su.questions.map(function (q) {
        if (u.qDel && u.qDel.id === q.id) {
          return '<tr class="sb-editRow"><td colspan="5"><p class="sb-err">' + esc(u.qDel.message) + '</p>' +
            (q.answers.length ? '<p class="sb-panelHint">' + q.answers.map(function (a) { return esc(a[0] + ': ' + a[1]); }).join(' · ') + '</p>' : '') +
            '<div class="sb-addRow"><button type="button" class="btn danger" data-sbqdel="' + q.id + '">Yes, remove anyway</button><button type="button" class="sb-rowEdit" data-sb="qkeep">Keep it</button></div></td></tr>';
        }
        return '<tr><td><strong>' + esc(q.prompt) + '</strong>' + (q.required ? '<span class="sb-tag">required</span>' : '') + (q.leader ? '<span class="sb-tag">leader only</span>' : '') + '</td>' +
          '<td>' + q.type + (q.leader && q.type === 'text' ? '<label class="sb-inlineChk" title="Free-text leader columns print on the snapshot/CSV only when ticked — the snapshot goes to scouts."><input type="checkbox" data-sbqprint="' + q.id + '"' + (q.print ? ' checked' : '') + '>prints</label>' : '') + '</td>' +
          '<td>' + (q.choices ? q.choices.map(esc).join(' / ') : '—') + '</td><td>' + q.who + '</td>' +
          '<td><button type="button" class="sb-rowDel" data-sbqask="' + q.id + '">Remove</button></td></tr>';
      }).join('') + '</tbody></table></div>';
    }
    b += '<div class="sb-addRow"><input placeholder="Question (e.g. Shoe size)" data-sbd="qp" value="' + esc(u.qp) + '" aria-label="New question">' +
      '<select data-sbd="qt" aria-label="Answer type"><option value="text"' + (u.qt === 'text' ? ' selected' : '') + '>Short text</option><option value="number"' + (u.qt === 'number' ? ' selected' : '') + '>Number</option><option value="choice"' + (u.qt === 'choice' ? ' selected' : '') + '>Pick one</option></select>' +
      (u.qt === 'choice' ? '<input placeholder="Options, comma separated" data-sbd="qc" value="' + esc(u.qc) + '" aria-label="Options">' : '') +
      whoSelect('data-sbd="qw" aria-label="Who answers"', u.qw) +
      '<label class="sb-inlineChk"><input type="checkbox" data-sbd="qr"' + (u.qr ? ' checked' : '') + (u.ql ? ' disabled' : '') + '>required</label>' +
      '<label class="sb-inlineChk" title="A column the LEADER fills on the roster — families never see it."><input type="checkbox" data-sbd="ql"' + (u.ql ? ' checked' : '') + '>leader only</label>' +
      '<button type="button" class="btn primary" data-sb="qadd">Add question</button></div>';
    var presets = LEADER_PRESETS.filter(function (p) { return !su.questions.some(function (q) { return q.leader && q.prompt === p.prompt; }); });
    b += '<p class="sb-panelHint" style="margin-top:12px">Leader columns the sheet always had: ' + presets.map(function (p) { return '<button type="button" class="sb-rowEdit" data-sbqpre="' + esc(p.prompt) + '">+ ' + esc(p.prompt) + '</button>'; }).join(' ') + '</p>';
    return panel('Questions asked of each attendee', b);
  }

  /* ── Assignments ─────────────────────────────────────────────────── */
  function assignmentsPanel(su, u) {
    var b = '<p class="sb-panelHint">The campout sheet’s Patrol / Tent / Crew / Team columns, per event. Presets follow the category; add any other set. People are placed on <a href="#" class="sb-actionLink">Rides &amp; assignments</a>. Cars come from the <strong>Drivers</strong> block above. Patrols seed from the roster and place late sign-ups automatically; nothing ever writes back to the roster.</p>';
    (SET_PRESETS[C.category] || []).forEach(function (p) {
      var ex = su.sets.filter(function (x) { return x.kind === p.kind && x.label.toLowerCase() === p.label.toLowerCase(); })[0];
      var hint = p.seedFromRoster ? 'Seeded from each scout’s roster patrol.' : p.selfSelect ? 'Families may pick one on the sign-up form' + (p.defaultCapacity ? ' (' + p.defaultCapacity + ' per ' + SET_KIND_LABEL[p.kind].toLowerCase() + ')' : '') + '.' : 'Leaders place people on the board.';
      b += '<label class="sb-toggleRow"><input type="checkbox" data-sbpreset="' + p.label + '"' + (ex ? ' checked' : '') + '><span><strong>' + p.label + '</strong><span class="sb-toggleHint">' + hint + '</span></span></label>';
    });
    var list = su.sets.filter(function (x) { return x.kind !== 'car'; });
    if (list.length) {
      b += '<div class="tablewrap"><table class="sb-miniTable"><tbody>' + list.map(function (x) {
        if (u.setDel && u.setDel.id === x.id) {
          return '<tr class="sb-editRow"><td colspan="4"><p class="sb-err">' + esc(u.setDel.message) + '</p><div class="sb-addRow"><button type="button" class="btn danger" data-sbgdel="' + x.id + '">Yes, remove anyway</button><button type="button" class="sb-rowEdit" data-sb="gkeep">Keep it</button></div></td></tr>';
        }
        return '<tr><td><strong>' + esc(x.label) + '</strong><span class="sb-evCat">' + SET_KIND_LABEL[x.kind] + ' · ' + x.groups + ' groups · ' + x.members + ' placed' + (x.cap ? ' · ' + x.cap + ' each' : '') + '</span></td>' +
          '<td><label class="sb-inlineChk"><input type="checkbox" data-sbgself="' + x.id + '"' + (x.selfSelect ? ' checked' : '') + '>families pick</label></td>' +
          '<td><label class="sb-inlineChk"><input type="checkbox" data-sbgvis="' + x.id + '"' + (x.familyVisible ? ' checked' : '') + '>families see it</label></td>' +
          '<td><button type="button" class="sb-rowDel" data-sbgask="' + x.id + '">Remove</button></td></tr>';
      }).join('') + '</tbody></table></div>';
    }
    b += '<div class="sb-addRow"><input placeholder="Set label (e.g. Cooking groups)" data-sbd="gl" value="' + esc(u.gl) + '" aria-label="Set label">' +
      '<select data-sbd="gk" aria-label="Kind of group">' + SET_KINDS.filter(function (k) { return k !== 'car'; }).map(function (k) { return '<option value="' + k + '"' + (u.gk === k ? ' selected' : '') + '>' + SET_KIND_LABEL[k] + '</option>'; }).join('') + '</select>' +
      '<input type="number" min="1" placeholder="Capacity (optional)" aria-label="Capacity per group" data-sbd="gc" value="' + esc(u.gc) + '">' +
      '<label class="sb-inlineChk"><input type="checkbox" data-sbd="gs"' + (u.gs ? ' checked' : '') + '>families pick</label>' +
      '<button type="button" class="btn primary" data-sb="gadd">Add a set</button></div>';
    return panel('Assignments', b);
  }

  function dangerPanel(su, u) {
    return '<section class="sb-dangerPanel"><h3>Remove signup from this event</h3>' +
      '<p class="sb-panelHint">For an event that never needed a signup — a planning entry, say — or one enabled by mistake. This deletes the jobs, price tiers, questions and any entries families have submitted. The calendar entry itself stays; only the signup goes.</p>' +
      (u.dangerWarning ? '<p class="sb-err">' + esc(u.dangerWarning) + '</p>' : '') +
      (u.dangerArmed ? '<div class="sb-addRow"><button type="button" class="btn danger" data-sb="dconfirm">Yes, delete this signup</button><button type="button" class="sb-rowEdit" data-sb="dkeep">Keep it</button></div>'
                     : '<button type="button" class="btn danger" data-sb="dremove">Remove signup</button>') + '</section>';
  }

  /* ── Events ──────────────────────────────────────────────────────── */
  function refresh(full) {
    if (full) { C.rerender(); return; }
    var tp = document.getElementById('tabpanel'); if (!tp) return;
    var a = document.activeElement, id = a && (a.id || a.getAttribute('data-sbfocus')), sel = a && a.getAttribute && (a.getAttribute('data-sbd') || a.getAttribute('data-sbf') || a.getAttribute('data-sbep') || a.getAttribute('data-sbes') || a.getAttribute('data-sbe') || a.getAttribute('data-sbr'));
    var key = a && a.getAttribute ? ['data-sbd', 'data-sbf', 'data-sbep', 'data-sbes', 'data-sbe', 'data-sbr'].filter(function (k) { return a.hasAttribute(k); })[0] : null;
    var pos = a && a.selectionStart;
    tp.innerHTML = render();
    var el = id ? document.getElementById(id) : key ? tp.querySelector('[' + key + '="' + sel + '"]') : null;
    if (el) { el.focus(); try { if (pos != null) el.setSelectionRange(pos, pos); } catch (e) {} }
  }
  /* A 'change' fires on blur, and a blur can fire while innerHTML is tearing the old field down: re-render a tick later. */
  function soon(full) { setTimeout(function () { refresh(full); }, 0); }
  var flashT;
  function saved(su, msg) {
    var u = ui(su); u.flash = msg || 'Saved'; u.error = null;
    clearTimeout(flashT); flashT = setTimeout(function () { u.flash = ''; var s = document.querySelector('.sb-status'); if (s) s.textContent = ''; }, 1500);
  }
  function byId(list, id) { return list.filter(function (x) { return x.id === id; })[0]; }

  function onInput(e) {
    var su = current(); if (!su || !e.target.closest('.sb, .sb-editor')) return;
    var t = e.target, u = ui(su), k;
    if ((k = t.getAttribute('data-sbd'))) {
      var v = t.type === 'checkbox' ? t.checked : t.value;
      if (k === 'sdateText') { u.sdate = parseTyped(v) || ''; return; }
      u[k] = v;
      if (k === 'ql' && v) u.qr = false;
      if (t.tagName === 'SELECT' || t.type === 'checkbox' || k === 'sl') refresh(); // the code placeholder follows the name
      return;
    }
    if ((k = t.getAttribute('data-sbep'))) { u.ePrice[k] = t.value; if (e.type === 'input' || t.tagName === 'SELECT') refresh(); return; }
    if ((k = t.getAttribute('data-sbes'))) {
      if (k === 'dateText') u.eSlot.date = parseTyped(t.value) || '';
      else if (k === 'attend') u.eSlot.attend = t.checked ? '1' : '';
      else u.eSlot[k] = k === 'code' ? t.value.toUpperCase() : t.value;
      if (k !== 'dateText') refresh();
      return;
    }
    if ((k = t.getAttribute('data-sbr'))) { su.confirm.recipients[+k] = t.value; refresh(); return; }
    if ((k = t.getAttribute('data-sbe'))) { u.editor[k] = t.value; refresh(); return; }
  }
  function onChange(e) {
    var su = current(); if (!su || !e.target.closest('.sb, .sb-editor')) return;
    var t = e.target, u = ui(su), k;
    if ((k = t.getAttribute('data-sbt'))) { su[k] = t.checked; saved(su); return soon(); }   // Toggle: saves at once
    if (t.hasAttribute('data-sbguest')) { su.guestMode = t.value; saved(su); return soon(); }
    if ((k = t.getAttribute('data-sbf'))) {                                                   // onBlur / onChange saves
      if (k === 'deadlineText') { var d = parseTyped(t.value); if (d) su.deadline = d; }
      else su[k] = t.value;
      saved(su); return soon();
    }
    if ((k = t.getAttribute('data-sbc'))) {
      su.confirm[k] = t.type === 'checkbox' ? t.checked : (t.value ? Number(t.value) : null); u.confirmFlash = ''; return soon();
    }
    if ((k = t.getAttribute('data-sbqprint'))) { byId(su.questions, +k).print = t.checked; saved(su); return soon(); }
    if ((k = t.getAttribute('data-sbgself'))) { byId(su.sets, +k).selfSelect = t.checked; saved(su); return soon(); }
    if ((k = t.getAttribute('data-sbgvis'))) { byId(su.sets, +k).familyVisible = t.checked; saved(su); return soon(); }
    if ((k = t.getAttribute('data-sbpreset'))) {
      var p = (SET_PRESETS[C.category] || []).filter(function (x) { return x.label === k; })[0];
      var ex = su.sets.filter(function (x) { return x.kind === p.kind && x.label.toLowerCase() === p.label.toLowerCase(); })[0];
      if (t.checked) { su.sets.push({ id: nextId++, kind: p.kind, label: p.label, groups: 0, members: 0, cap: p.defaultCapacity, selfSelect: p.selfSelect, familyVisible: p.familyVisible }); saved(su); return soon(true); }
      if (ex.members > 0) { u.setDel = { id: ex.id, message: ex.members + ' ' + (ex.members === 1 ? 'person is' : 'people are') + ' placed in "' + ex.label + '". Removing the set un-places them — this can\'t be undone.' }; return soon(); }
      su.sets = su.sets.filter(function (x) { return x !== ex; }); saved(su); return soon(true);
    }
    if (t.tagName === 'SELECT' || t.type === 'checkbox') return onInput(e);
    if (t.getAttribute('data-sbes') === 'dateText') { ui(su).eSlot.date = parseTyped(t.value) || ''; return soon(); }
  }

  function onSubmit(e) {
    if (!e.target.hasAttribute('data-sbaddjob')) return;
    e.preventDefault(); addJob();
  }
  function addJob() {
    var su = current(), u = ui(su), name = u.sl.trim(), code = u.sc.trim().toUpperCase();
    if (!name) { u.slotNote = null; u.slotError = 'Give the job a name.'; return refresh(); }
    if (u.sk === 'shift' && (!u.ss || !u.se)) { u.slotNote = null; u.slotError = 'A shift needs both a start and an end time.'; return refresh(); }
    if (code && !/^[A-Z0-9]{1,5}$/.test(code)) { u.slotNote = null; u.slotError = 'A job code is 1–5 letters or digits (e.g. SET, CASH, TRK).'; return refresh(); }
    if (code && su.slots.some(function (s) { return (s.code || '').toUpperCase() === code; })) { u.slotNote = null; u.slotError = 'Another job on this event already uses the code ' + code + '. Pick a different one.'; return refresh(); }
    su.slots.push({ id: nextId++, kind: u.sk, label: name, code: code, desc: u.sd, date: u.sdate, start: u.sk === 'shift' ? u.ss : '', end: u.sk === 'shift' ? u.se : '', who: u.sw, needed: u.sn ? Number(u.sn) : null, attend: u.sk === 'shift' ? true : u.sa, claimants: [] });
    u.slotError = null; u.slotNote = 'Added “' + name + '” — ' + su.slots.length + ' ' + (su.slots.length === 1 ? 'job' : 'jobs');
    u.sl = ''; u.sc = ''; u.sd = '';
    refresh(); var n = document.getElementById('sbJobName'); if (n) n.focus();
  }

  function onClick(e) {
    var b = e.target.closest('button, [data-sbscrim]');
    if (!b || !b.closest('.sb, .sb-editor, [data-sbscrim], #tabpanel')) return;
    var su = current(), u = su ? ui(su) : null, a, id;
    if (b.hasAttribute('data-sbscrim')) { if (e.target === b) { u.editor = null; refresh(); } return; }
    if ((a = b.getAttribute('data-sb'))) {
      switch (a) {
        case 'enable': store[C.key] = enabledSignup(C.category, C.startIso); C.onEnable(); return;
        case 'copy': try { navigator.clipboard.writeText(bugleLink()); } catch (x) {} u.copied = true; refresh(); setTimeout(function () { u.copied = false; refresh(); }, 2000); return;
        case 'padd':
          if (!u.pl.trim()) { u.error = 'Give the tier a label.'; return refresh(); }
          if (su.prices.some(function (p) { return p.label.toLowerCase() === u.pl.trim().toLowerCase(); })) { u.error = 'A tier with that label already exists on this event.'; return refresh(); }
          su.prices.push({ id: nextId++, label: u.pl.trim(), amount: Number(u.pa) || 0, per: u.pp, applies: u.pw }); u.pl = ''; u.pa = '0'; u.priceNote = backfill(su); saved(su); return refresh(true);
        case 'pcancel': u.editPrice = null; return refresh();
        case 'backfill': u.priceNote = backfill(su) || 'Nothing to backfill — every entry already has a tier, or none apply.'; return refresh();
        case 'addjob': u.addJobOpen = true; refresh(); var n = document.getElementById('sbJobName'); if (n) n.focus(); return;
        case 'jobdone': u.addJobOpen = false; return refresh();
        case 'scancel': u.editSlot = null; return refresh();
        case 'skeep': u.slotDel = null; return refresh();
        case 'qkeep': u.qDel = null; return refresh();
        case 'gkeep': u.setDel = null; return refresh();
        case 'qadd':
          if (!u.qp.trim()) { u.error = 'Give the question a prompt.'; return refresh(); }
          var ch = u.qc.split(',').map(function (c) { return c.trim(); }).filter(Boolean);
          if (u.qt === 'choice' && !ch.length) { u.error = 'A choice question needs at least one option.'; return refresh(); }
          su.questions.push({ id: nextId++, prompt: u.qp.trim(), type: u.qt, choices: u.qt === 'choice' ? ch : null, who: u.qw, required: u.ql ? false : u.qr, leader: u.ql, print: false, answers: [] });
          u.qp = ''; u.qc = ''; saved(su); return refresh(true);
        case 'gadd':
          if (!u.gl.trim()) { u.error = 'Give the set a label.'; return refresh(); }
          if (su.sets.some(function (x) { return x.label.toLowerCase() === u.gl.trim().toLowerCase(); })) { u.error = 'A set called "' + u.gl.trim() + '" already exists on this event.'; return refresh(); }
          su.sets.push({ id: nextId++, kind: u.gk, label: u.gl.trim(), groups: 0, members: 0, cap: u.gc ? Number(u.gc) : null, selfSelect: u.gs, familyVisible: true });
          u.gl = ''; u.gc = ''; u.gs = false; saved(su); return refresh(true);
        case 'dremove':
          if (su.entries > 0) { u.dangerWarning = su.entries + ' ' + (su.entries === 1 ? 'person has' : 'people have') + ' already signed up. Removing the signup deletes their entries too — this can\'t be undone.'; u.dangerArmed = true; return refresh(); }
          delete store[C.key]; C.onRemove(); return;
        case 'dconfirm': delete store[C.key]; C.onRemove(); return;
        case 'dkeep': u.dangerArmed = false; u.dangerWarning = null; return refresh();
        case 'cdiscard': su.confirm = clone(u.confirmSaved); return refresh();
        case 'csave': u.confirmSaved = clone(su.confirm); u.confirmFlash = 'Done'; refresh(); setTimeout(function () { u.confirmFlash = ''; refresh(); }, 1500); return;
        case 'edcancel': u.editor = null; return refresh();
        case 'eddiscard': u.editor.subject = u.editor.savedSubject; u.editor.body = u.editor.savedBody; return refresh();
        case 'edsave':
          if (u.editor.aud === 'family') { su.confirm.familySubject = u.editor.subject; su.confirm.familyBody = u.editor.body; } else { su.confirm.leaderSubject = u.editor.subject; su.confirm.leaderBody = u.editor.body; }
          u.editor = null; return refresh();
        case 'plaintext': u.editor.text = !u.editor.text; return refresh();
        case 'summarylayout': {
          /* signup-confirmation.ts DEFAULT_SUMMARY_MD, inserted like MarkdownEditorHandle.insertAtCursor: one blank line either side */
          var ta2 = document.getElementById('sbBody'), v2 = u.editor.body, st2 = ta2 ? ta2.selectionStart : v2.length, en2 = ta2 ? ta2.selectionEnd : v2.length;
          var bf = v2.slice(0, st2).replace(/\n*$/, ''), af = v2.slice(en2).replace(/^\n*/, '');
          u.editor.body = (bf ? bf + '\n\n' : '') + DEFAULT_SUMMARY_MD + (af ? '\n\n' + af : ''); return refresh();
        }
      }
      return;
    }
    if ((a = b.getAttribute('data-sbtab'))) { u.tab = a; return refresh(); }
    if ((id = b.getAttribute('data-sbpedit'))) { var p = byId(su.prices, +id); u.editPrice = p.id; u.ePrice = priceDraft(p); return refresh(); }
    if ((id = b.getAttribute('data-sbpsave'))) {
      var pp = byId(su.prices, +id), e2 = u.ePrice;
      pp.label = e2.label; pp.amount = Number(e2.amount) || 0; pp.per = e2.per; pp.applies = e2.applies; u.editPrice = null; u.priceNote = backfill(su); saved(su, 'Done'); return refresh();
    }
    if ((id = b.getAttribute('data-sbpdel'))) { su.prices = su.prices.filter(function (x) { return x.id !== +id; }); saved(su); return refresh(true); }
    if ((id = b.getAttribute('data-sbsedit'))) { var sl = byId(su.slots, +id); u.slotDel = null; u.editSlot = sl.id; u.eSlot = slotDraft(sl); return refresh(); }
    if ((id = b.getAttribute('data-sbssave'))) {
      var s2 = byId(su.slots, +id), es = u.eSlot, code = (es.code || '').trim().toUpperCase();
      /* events/actions.ts updateSlot (lines 558-588), in its order. A refusal goes to slotError, shown under the
         jobs list while the "Add a job" card is closed and inside the card while it is open (v1.276.2). The row stays open. */
      var refuse = null;
      if (code && !/^[A-Z0-9]{1,5}$/.test(code)) refuse = 'A job code is 1–5 letters or digits (e.g. SET, CASH, TRK).';
      else if (s2.kind === 'shift' && (!es.start || !es.end)) refuse = 'A shift needs both a start and an end time.';
      else if (es.needed && Number(es.needed) < s2.claimants.length) { var tk = s2.claimants.length; refuse = tk + ' ' + (tk === 1 ? 'person has' : 'people have') + ' already claimed this job, so it can\'t be set below ' + tk + '.'; }
      else if (code && su.slots.some(function (o) { return o !== s2 && (o.code || '').toUpperCase() === code; })) refuse = 'Another job on this event already uses the code ' + code + '. Pick a different one.';
      if (refuse) { u.slotError = refuse; u.slotNote = null; return refresh(); }
      s2.label = es.label; s2.code = es.code; s2.desc = es.desc; s2.date = es.date; s2.start = es.start; s2.end = es.end; s2.who = es.who; s2.needed = es.needed ? Number(es.needed) : null; s2.attend = es.attend === '1';
      u.editSlot = null; u.slotError = null; saved(su, 'Done'); return refresh();
    }
    if ((id = b.getAttribute('data-sbsdup'))) {
      var src = byId(su.slots, +id);
      u.addJobOpen = true; u.sk = src.kind; u.sl = src.label; u.sc = ''; u.sd = src.desc; u.sdate = src.date; u.ss = src.start || '08:00'; u.se = src.end || '10:00'; u.sw = src.who; u.sn = src.needed == null ? '' : String(src.needed); u.sa = src.attend;
      u.slotError = null; u.slotNote = 'Copied “' + src.label + '” into the form — change what differs, then add.';
      refresh(); var nm = document.getElementById('sbJobName'); if (nm) { nm.focus(); nm.select(); } return;
    }
    if ((id = b.getAttribute('data-sbsask'))) { u.editSlot = null; u.slotDel = { id: +id, claimed: false, message: '' }; return refresh(); }
    if ((id = b.getAttribute('data-sbsdel'))) {
      var s3 = byId(su.slots, +id);
      // deleteSlot: the first confirm is a dry run; claimed jobs need a second, explicit confirm.
      if (!u.slotDel.claimed && s3.claimants.length) { var n2 = s3.claimants.length; u.slotDel = { id: s3.id, claimed: true, message: n2 + ' ' + (n2 === 1 ? 'person has' : 'people have') + ' claimed this job. Removing it drops their claim — let them know a change was made.' }; return refresh(); }
      su.slots = su.slots.filter(function (x) { return x !== s3; }); u.slotDel = null; saved(su); return refresh(true);
    }
    if ((id = b.getAttribute('data-sbqask'))) {
      var q = byId(su.questions, +id);
      if (q.answers.length) { var n3 = q.answers.length; u.qDel = { id: q.id, message: n3 + ' ' + (n3 === 1 ? 'answer has' : 'answers have') + ' already been submitted for this question. Removing it deletes them — this can\'t be undone.' }; return refresh(); }
      su.questions = su.questions.filter(function (x) { return x !== q; }); saved(su); return refresh(true);
    }
    if ((id = b.getAttribute('data-sbqdel'))) { su.questions = su.questions.filter(function (x) { return x.id !== +id; }); u.qDel = null; saved(su); return refresh(true); }
    if ((id = b.getAttribute('data-sbqpre'))) {
      var pr = LEADER_PRESETS.filter(function (x) { return x.prompt === id; })[0];
      su.questions.push({ id: nextId++, prompt: pr.prompt, type: 'choice', choices: ['Yes'], who: pr.appliesTo, required: false, leader: true, print: false, answers: [] }); saved(su); return refresh(true);
    }
    if ((id = b.getAttribute('data-sbgask'))) {
      var g = byId(su.sets, +id);
      if (g.members > 0) { u.setDel = { id: g.id, message: g.members + ' ' + (g.members === 1 ? 'person is' : 'people are') + ' placed in "' + g.label + '". Removing the set un-places them — this can\'t be undone.' }; return refresh(); }
      su.sets = su.sets.filter(function (x) { return x !== g; }); saved(su); return refresh(true);
    }
    if ((id = b.getAttribute('data-sbgdel'))) { su.sets = su.sets.filter(function (x) { return x.id !== +id; }); u.setDel = null; saved(su); return refresh(true); }
    if ((a = b.getAttribute('data-sbedit'))) {
      var r = resolved(su.confirm, a);
      u.editor = { aud: a, subject: r.subject, body: r.body, savedSubject: r.subject, savedBody: r.body, as: 'sample', text: false }; refresh();
      var f = document.getElementById('sbSubj'); if (f) f.focus(); return;
    }
    if ((a = b.getAttribute('data-sbreset'))) { if (a === 'family') { su.confirm.familySubject = null; su.confirm.familyBody = null; } else { su.confirm.leaderSubject = null; su.confirm.leaderBody = null; } return refresh(); }
    if ((a = b.getAttribute('data-sbtok'))) {
      var ta = document.getElementById('sbBody'), pos = ta ? ta.selectionStart : u.editor.body.length;
      u.editor.body = u.editor.body.slice(0, pos) + '[' + a + ']' + u.editor.body.slice(pos); refresh(); return;
    }
  }
  function onKey(e) {
    var su = current(); if (!su) return; var u = ui(su);
    if (e.key === 'Escape' && u.editor) { u.editor = null; refresh(); }
    if (e.key === 'Enter' && e.target.closest && e.target.closest('.sb-addRow') && !e.target.closest('[data-sbaddjob]') && e.target.tagName === 'INPUT') {
      var row = e.target.closest('.sb-addRow'), btn = row.querySelector('.btn.primary'); if (btn) { e.preventDefault(); btn.click(); }
    }
  }
  document.addEventListener('input', onInput);
  document.addEventListener('change', onChange);
  document.addEventListener('click', onClick);
  document.addEventListener('submit', onSubmit);
  document.addEventListener('keydown', onKey);
  document.addEventListener('focusin', function (e) { if (e.target.hasAttribute && e.target.hasAttribute('data-sbselect')) e.target.select(); });

  window.SB = {
    /* ctx: { key, category, title, slug, dateLabel, location, startIso, endIso, rerender(), onEnable(), onRemove() } */
    use: function (ctx) { C = ctx; },
    /* A stage keeps its builder state across stage switches; 'none' never overwrites a signup that exists. */
    seed: function (key, kind) {
      if (kind === 'none') { if (!(key in store)) store[key] = null; return; }
      if (!store[key]) store[key] = kind === 'people' ? hatSignup(true) : hatSignup(false);
    },
    has: function (key) { return !!store[key]; },
    /* event-nav-data.ts hasMoney: prices + transactions + payment requests + milestones */
    hasMoney: function (key) { var su = store[key]; return !!su && (su.prices.length > 0 || su.entries > 0); },
    sets: function (key) { var su = store[key]; return su ? su.sets.filter(function (x) { return x.kind !== 'car'; }) : []; },
    /* event-nav-data.ts:24 — the tab bar lists EVERY group set, cars included, in sort/id order */
    tabSets: function (key) { var su = store[key]; return su ? su.sets.slice().sort(function (a, b) { return a.id - b.id; }) : []; },
    render: render
  };
})();
