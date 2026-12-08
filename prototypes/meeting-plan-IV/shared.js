/* Meeting Plan IV prototypes: the one plan every concept page reads and writes.
 *
 * Three objects, nothing else:
 *   item        one requirement on the plan: { key, scoutIds[], tag, teacherId, bumped }
 *   membership  a scout id inside an item's scoutIds; a scout can be on any number of items
 *   tag         a cluster label over cards: { label, teacherId }, letters A–L (a dozen); a tag, never a container
 * `bumped` is the "Not this week" bucket. state.night is what happened on the night.
 *
 * State lives in memory and in localStorage (per meeting id), so a reload or a switch between concept pages keeps
 * the rearranging. Every change goes through act(), which is what makes Undo (button, Ctrl+Z) work everywhere.
 */
(function () {
  'use strict';
  const D = window.PLAN_DATA;
  const P = (window.Plan = { data: D, source: window.PLAN_SOURCE || 'sample' });
  P.q = /[?&]sample/.test(location.search) ? '?sample' : '';
  const TAGS = (P.TAGS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L']);

  const esc = (P.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const plural = (P.plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`);

  // ── lookups over the data file ────────────────────────────────────────────────────────────────────────────────
  const scoutBy = new Map(D.scouts.map((s) => [s.id, s]));
  const reqBy = new Map(D.requirements.map((r) => [r.key, r]));
  const teacherBy = new Map(D.teachers.map((t) => [t.id, t]));
  const needSet = new Set(D.needs.map((n) => n.scoutId + '|' + n.key));
  const hasSet = new Set(D.has.map((n) => n.scoutId + '|' + n.key));
  P.scout = (id) => scoutBy.get(id);
  P.req = (key) => reqBy.get(key);
  P.teacher = (id) => teacherBy.get(id) || null;
  /** 'has' = already signed off (a retake), 'needs' = open, 'other' = neither list has it. */
  P.status = (sid, key) => (hasSet.has(sid + '|' + key) ? 'has' : needSet.has(sid + '|' + key) ? 'needs' : 'other');
  P.needers = (key) => D.scouts.filter((s) => needSet.has(s.id + '|' + key));
  P.short = (p) => { const parts = p.name.trim().split(/\s+/); return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0]; };
  const RK = { 'new scout': 'new', 'no rank': 'new', scout: 'scout', tenderfoot: 'tenderfoot', 'second class': 'second', 'first class': 'first', star: 'star', life: 'life', eagle: 'eagle' };
  P.rk = (s) => 'rk-' + (RK[String(s.rankLabel).toLowerCase()] || 'new');
  P.mins = (m) => (m == null ? '? min' : m + ' min');
  const [Y, M, Dd] = D.meeting.date.split('-').map(Number);
  const day = new Date(Y, M - 1, Dd);   // a calendar day, built from its parts (never new Date('YYYY-MM-DD'))
  P.dateShort = day.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  P.weekday = day.toLocaleDateString('en-US', { weekday: 'long' });
  P.evening = D.meeting.minutes;

  // ── state ─────────────────────────────────────────────────────────────────────────────────────────────────────
  const STORE = `t79-plan-iv:${P.source}:${D.meeting.id}`;
  const fresh = () => ({
    v: 1,
    items: D.suggested.filter((s) => reqBy.has(s.key)).map((s) => ({ key: s.key, scoutIds: s.scoutIds.filter((id) => scoutBy.has(id)), tag: null, teacherId: null, bumped: false })),
    tags: {},
    night: { here: [], teachers: [], running: [], results: {} }
  });
  function clean(s) {
    if (!s || s.v !== 1 || !Array.isArray(s.items)) return fresh();
    s.items = s.items.filter((i) => reqBy.has(i.key) && !i.bumped);   // "Not this week" was dropped 2026-12-08: a set-aside card is gone
    for (const i of s.items) {
      i.scoutIds = (i.scoutIds || []).filter((id) => scoutBy.has(id));
      if (!TAGS.includes(i.tag)) i.tag = null;
      if (!teacherBy.has(i.teacherId)) i.teacherId = null;
      i.bumped = !!i.bumped;
    }
    s.tags = s.tags || {};
    s.night = Object.assign({ here: [], teachers: [], running: [], results: {} }, s.night || {});
    return s;
  }
  let state;
  try { state = clean(JSON.parse(localStorage.getItem(STORE))); } catch (e) { state = fresh(); }
  P.state = () => state;
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* private mode: memory only */ } };

  const undoStack = [], redoStack = [];
  const listeners = [];
  P.onChange = (fn) => listeners.push(fn);
  const emit = () => listeners.forEach((fn) => fn());

  /** Every change: snapshot for Undo, mutate, save, re-render, say what happened (toast + aria-live). */
  function act(msg, fn, opts) {
    opts = opts || {};
    undoStack.push({ snap: JSON.stringify(state), msg });
    if (undoStack.length > 200) undoStack.shift();
    redoStack.length = 0;
    fn(state);
    save();
    if (opts.focus) P._focus = opts.focus;
    emit();
    if (msg) P.toast(msg, { warn: opts.warn, undo: true });
  }
  P.act = act;
  P.canUndo = () => undoStack.length > 0;
  P.undo = function () {
    const u = undoStack.pop();
    if (!u) return;
    redoStack.push({ snap: JSON.stringify(state), msg: u.msg });
    state = clean(JSON.parse(u.snap));
    save(); emit();
    P.toast(u.msg ? `Undone: ${u.msg}` : 'Undone', {});
  };
  P.redo = function () {
    const r = redoStack.pop();
    if (!r) return;
    undoStack.push({ snap: JSON.stringify(state), msg: r.msg });
    state = clean(JSON.parse(r.snap));
    save(); emit();
    P.toast('Redone', {});
  };

  // ── reads ─────────────────────────────────────────────────────────────────────────────────────────────────────
  P.item = (key) => state.items.find((i) => i.key === key) || null;
  P.active = () => state.items.filter((i) => !i.bumped);
  P.bumpedItems = () => state.items.filter((i) => i.bumped);
  P.onPlan = (sid, key) => { const i = P.item(key); return !!i && !i.bumped && i.scoutIds.includes(sid); };
  P.scoutItems = (sid) => P.active().filter((i) => i.scoutIds.includes(sid));
  /**
   * A scout's evening. Minutes count only what is assigned: requirements on a card that carries a cluster letter.
   * What is merely on the plan (a suggestion, no cluster yet) is kept apart as `planned`.
   *   min, unknown, over  assigned minutes, assigned items with no estimate, more than the meeting holds
   *   nIn, n              requirements in a cluster, requirements on the plan
   */
  P.load = function (sid) {
    let min = 0, unknown = 0, n = 0, nIn = 0, planned = 0;
    for (const i of P.scoutItems(sid)) {
      const m = reqBy.get(i.key).minutes;
      n++; planned += m || 0;
      if (!i.tag) continue;
      nIn++; if (m == null) unknown++; else min += m;
    }
    return { min, unknown, n, nIn, planned, over: min > P.evening };
  };
  P.loadTitle = (sid) => {
    const l = P.load(sid);
    if (!l.n) return 'nothing on the plan';
    return `${l.min} of ${P.evening} min in clusters (${l.nIn} of ${plural(l.n, 'requirement')})${l.unknown ? `, ${l.unknown} with no estimate` : ''}; ${l.planned} min on the plan`;
  };
  P.teacherOf = (i) => P.teacher((i.tag && state.tags[i.tag] && state.tags[i.tag].teacherId) || i.teacherId);
  P.tagLabel = (t) => (state.tags[t] && state.tags[t].label) || '';
  /** Tags in use: the cards under each, the scouts on them, the minutes. */
  P.clusters = () => TAGS.map((t) => {
    const items = [].concat(...P.bands().map((b) => b.items)).filter((i) => i.tag === t);   // book order: SC 4a before SC 4b
    const ids = new Set(); let min = 0;
    items.forEach((i) => { i.scoutIds.forEach((id) => ids.add(id)); min += reqBy.get(i.key).minutes || 0; });
    return { tag: t, label: P.tagLabel(t), teacher: P.teacher(state.tags[t] && state.tags[t].teacherId), items, scoutIds: [...ids], min };
  }).filter((c) => c.items.length);
  const RANK_ORDER = ['Scout', 'Tenderfoot', 'Second Class', 'First Class', 'Star', 'Life', 'Eagle'];
  const reqNum = (key) => reqBy.get(key).code.trim().split(/\s+/).pop();
  /**
   * The plan's requirements in book order: ranks in rank order, then merit badges A to Z, and inside each the
   * requirement numbers in order (1d, 4a, 4b, 5, 11). opts.badgesTogether folds every badge into one last band.
   */
  P.bands = function (opts) {
    const by = new Map();
    P.active().forEach((i) => { const s = reqBy.get(i.key).source; if (!by.has(s)) by.set(s, []); by.get(s).push(i); });
    const rank = (s) => { const at = RANK_ORDER.indexOf(s); return at < 0 ? RANK_ORDER.length : at; };
    const bands = [...by.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((s) => ({
      source: s, kind: reqBy.get(by.get(s)[0].key).kind,
      items: by.get(s).sort((a, b) => reqNum(a.key).localeCompare(reqNum(b.key), undefined, { numeric: true, sensitivity: 'base' }))
    }));
    if (!(opts && (opts.badgesTogether || opts.byCluster))) return bands;
    const badges = bands.filter((b) => b.kind === 'mb');
    const book = bands.filter((b) => b.kind !== 'mb').concat(badges.length ? [{ source: 'Merit badges', kind: 'mb', items: [].concat(...badges.map((b) => b.items)) }] : []);
    if (!opts.byCluster) return book;
    // Grouped by cluster: one band per letter in use (A to L), book order inside, then everything still a suggestion.
    const all = [].concat(...book.map((b) => b.items));
    return TAGS.filter((t) => all.some((i) => i.tag === t)).map((t) => ({ source: 'Cluster ' + t + (P.tagLabel(t) ? ' · ' + P.tagLabel(t) : ''), tag: t, items: all.filter((i) => i.tag === t) }))
      .concat(all.some((i) => !i.tag) ? [{ source: 'Not in a cluster: suggestions', items: all.filter((i) => !i.tag) }] : []);
  };
  P.summary = function () {
    const items = P.active();
    const on = new Set(); let retakes = 0;
    items.forEach((i) => i.scoutIds.forEach((id) => { on.add(id); if (P.status(id, i.key) === 'has') retakes++; }));
    const over = D.scouts.filter((s) => P.load(s.id).over).length;
    return { reqs: items.length, scouts: on.size, over, retakes, idle: D.scouts.length - on.size };
  };
  P.summaryHtml = function () {
    const s = P.summary();
    return `<b>${plural(s.reqs, 'requirement')}</b> · ${plural(s.scouts, 'scout')}` +
      (s.over ? ` · ${s.over} over ${P.evening} min` : '') +
      (s.retakes ? ` · <span class="flagged">↻ ${plural(s.retakes, 'retake')}</span>` : '') +
      (s.idle ? ` · ${s.idle} with nothing yet` : '');
  };
  /** Scouts ordered so the ones planned for the same things sit together (nearest neighbour on shared items). */
  P.alikeOrder = function () {
    const sets = new Map(D.scouts.map((s) => [s.id, new Set(P.scoutItems(s.id).map((i) => i.key))]));
    const sim = (a, b) => { let n = 0; a.forEach((k) => { if (b.has(k)) n++; }); const u = a.size + b.size - n; return u ? n / u : 0; };
    const left = D.scouts.map((s) => s.id).filter((id) => sets.get(id).size);
    const out = [];
    let cur = left.slice().sort((a, b) => sets.get(b).size - sets.get(a).size)[0];
    while (cur) {
      out.push(cur); left.splice(left.indexOf(cur), 1);
      let best = null, bs = -1;
      for (const id of left) { const v = sim(sets.get(cur), sets.get(id)); if (v > bs) { bs = v; best = id; } }
      cur = best;
    }
    return out.concat(D.scouts.map((s) => s.id).filter((id) => !sets.get(id).size));
  };

  // ── writes ────────────────────────────────────────────────────────────────────────────────────────────────────
  const nm = (sid) => scoutBy.get(sid).name;
  const cd = (key) => reqBy.get(key).code;
  const ensure = (s, key) => { let i = s.items.find((x) => x.key === key); if (!i) { i = { key, scoutIds: [], tag: null, teacherId: null, bumped: false }; s.items.push(i); } return i; };
  const retakeMsg = (sid, key) => `${nm(sid)} already has ${cd(key)}. On the plan as a retake.`;

  P.add = function (sid, key, opts) {
    if (P.onPlan(sid, key)) return P.toast(`${nm(sid)} is already on ${cd(key)}`, {});
    const retake = P.status(sid, key) === 'has';
    act(retake ? retakeMsg(sid, key) : `${nm(sid)} added to ${cd(key)}`, (s) => { const i = ensure(s, key); i.bumped = false; if (!i.scoutIds.includes(sid)) i.scoutIds.push(sid); }, Object.assign({ warn: retake }, opts));
  };
  /** Several scouts onto one requirement in one step (one Undo). */
  P.addMany = function (sids, key, opts) {
    const ids = sids.filter((id) => !P.onPlan(id, key));
    if (!ids.length) return;
    const re = ids.filter((id) => P.status(id, key) === 'has').length;
    act(`${plural(ids.length, 'scout')} added to ${cd(key)}${re ? `, ${re} as a retake` : ''}`, (s) => { const i = ensure(s, key); i.bumped = false; ids.forEach((id) => i.scoutIds.push(id)); }, Object.assign({ warn: re > 0 }, opts));
  };
  P.remove = function (sid, key, opts) {
    act(`${nm(sid)} off ${cd(key)}`, (s) => { const i = s.items.find((x) => x.key === key); if (i) i.scoutIds = i.scoutIds.filter((id) => id !== sid); }, opts);
  };
  P.move = function (sid, from, to, opts) {
    if (from === to) return;
    if (P.onPlan(sid, to)) return P.toast(`${nm(sid)} is already on ${cd(to)}`, {});
    const retake = P.status(sid, to) === 'has';
    act(retake ? `${nm(sid)} moved to ${cd(to)}, which they already have: a retake.` : `${nm(sid)} moved from ${cd(from)} to ${cd(to)}`, (s) => {
      const a = s.items.find((x) => x.key === from); if (a) a.scoutIds = a.scoutIds.filter((id) => id !== sid);
      ensure(s, to).scoutIds.push(sid);
    }, Object.assign({ warn: retake }, opts));
  };
  P.toggle = (sid, key, opts) => (P.onPlan(sid, key) ? P.remove(sid, key, opts) : P.add(sid, key, opts));
  /** The scouts Suggestions would offer for a requirement that is not on the plan: working on that rank and still need it
   *  (a merit badge requirement: everyone who needs it). */
  P.offer = function (key) {
    const r = reqBy.get(key);
    return P.needers(key).filter((s) => r.kind === 'mb' || s.workingOn === r.source).map((s) => s.id);
  };
  P.addReq = function (key, scoutIds, opts) {
    const ids = scoutIds || [];
    act(`${cd(key)} added${ids.length ? ` with ${plural(ids.length, 'scout')}` : ''}`, (s) => { const i = ensure(s, key); i.bumped = false; ids.forEach((id) => { if (!i.scoutIds.includes(id)) i.scoutIds.push(id); }); }, opts);
  };
  P.bump = function (key, on, opts) {
    act(on ? `${cd(key)} set aside: not this week` : `${cd(key)} back on the plan`, (s) => { const i = s.items.find((x) => x.key === key); if (i) i.bumped = on; }, opts);
  };
  P.dropReq = function (key, opts) {
    act(`${cd(key)} removed from the plan`, (s) => { s.items = s.items.filter((x) => x.key !== key); }, opts);
  };
  P.setTag = function (keys, tag, opts) {
    keys = [].concat(keys);
    const what = keys.length === 1 ? cd(keys[0]) : plural(keys.length, 'requirement');
    act(tag ? `${what} tagged ${tag}` : `${what} untagged`, (s) => {
      keys.forEach((k) => { const i = s.items.find((x) => x.key === k); if (i) i.tag = tag; });
      if (tag && !s.tags[tag]) s.tags[tag] = { label: '', teacherId: null };
    }, opts);
  };
  P.setTagLabel = function (tag, label) {
    act('', (s) => { s.tags[tag] = Object.assign({ label: '', teacherId: null }, s.tags[tag], { label: label.trim().slice(0, 24) }); });
  };
  /** A teacher goes on the card, or on its cluster when the card is tagged. Loose and optional: null clears. */
  P.setTeacher = function (target, teacherId) {
    const t = P.teacher(teacherId);
    if (target.tag) act(t ? `${t.name} on cluster ${target.tag}` : `No teacher on cluster ${target.tag}`, (s) => { s.tags[target.tag] = Object.assign({ label: '', teacherId: null }, s.tags[target.tag], { teacherId: teacherId || null }); });
    else act(t ? `${t.name} on ${cd(target.key)}` : `No teacher on ${cd(target.key)}`, (s) => { const i = s.items.find((x) => x.key === target.key); if (i) i.teacherId = teacherId || null; });
  };
  P.reset = () => act('Back to what Suggestions proposed', (s) => { const f = fresh(); s.items = f.items; s.tags = f.tags; s.night = f.night; });

  // ── focus that survives a re-render ───────────────────────────────────────────────────────────────────────────
  /** Re-render, then put focus back on the element with the same data-fid (or the one an action asked for). */
  P.keepFocus = function (render) {
    const a = document.activeElement;
    const fid = P._focus || (a && a.dataset ? a.dataset.fid : null);
    P._focus = null;
    render();
    if (fid) { const el = document.querySelector(`[data-fid="${CSS.escape(fid)}"]`); if (el) el.focus({ preventScroll: true }); }
  };

  // ── toast + live region ───────────────────────────────────────────────────────────────────────────────────────
  let toastEl, liveEl, toastTimer;
  /** Screen readers only: say it without a toast. */
  P.say = function (msg) {
    if (!liveEl) { liveEl = document.createElement('div'); liveEl.className = 'sr'; liveEl.setAttribute('aria-live', 'polite'); document.body.appendChild(liveEl); }
    liveEl.textContent = msg;
  };
  P.toast = function (msg, opts) {
    opts = opts || {};
    P.say(msg);
    if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'toast'; toastEl.setAttribute('role', 'status'); toastEl.setAttribute('aria-live', 'off'); document.body.appendChild(toastEl); }
    toastEl.className = 'toast' + (opts.warn ? ' warn' : '');
    toastEl.innerHTML = `<span>${opts.warn ? '↻ ' : ''}${esc(msg)}</span>` + (opts.undo ? '<button type="button">Undo</button>' : '');
    toastEl.hidden = false;
    const b = toastEl.querySelector('button');
    if (b) b.onclick = () => P.undo();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, opts.warn ? 9000 : 5000);
  };

  // ── popover ───────────────────────────────────────────────────────────────────────────────────────────────────
  let openPop = null;
  P.closePop = () => { if (openPop) openPop.close(); };
  P.pop = function (anchor, cls) {
    P.closePop();
    const el = document.createElement('div');
    el.className = 'pop ' + (cls || '');
    el.setAttribute('role', 'dialog');
    document.body.appendChild(el);
    const fid = anchor.dataset ? anchor.dataset.fid : null;
    const place = () => {
      const a = (fid && document.querySelector(`[data-fid="${CSS.escape(fid)}"]`)) || anchor;
      if (!a.isConnected) return;
      const r = a.getBoundingClientRect();
      const w = el.offsetWidth, vw = document.documentElement.clientWidth;
      el.style.left = Math.max(8, Math.min(r.left, vw - w - 8)) + window.scrollX + 'px';
      el.style.top = r.bottom + 6 + window.scrollY + 'px';
    };
    const onDown = (e) => { if (!el.contains(e.target)) api.close(true); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); api.close(); } };
    const api = {
      el, place,
      close(noFocus) {
        if (openPop !== api) return;
        openPop = null;
        document.removeEventListener('pointerdown', onDown, true);
        el.removeEventListener('keydown', onKey);
        el.remove();
        if (!noFocus) { const a = (fid && document.querySelector(`[data-fid="${CSS.escape(fid)}"]`)) || anchor; if (a && a.isConnected) a.focus({ preventScroll: true }); }
      }
    };
    openPop = api;
    setTimeout(() => document.addEventListener('pointerdown', onDown, true), 0);
    el.addEventListener('keydown', onKey);
    return api;
  };

  /** A searchable list in a popover. rows() is re-read after every pick, so keepOpen lists stay current.
   *  A row: { id, main, sub, meta, warn } or a divider { sep: 'text' }. */
  P.pick = function (anchor, o) {
    const pop = P.pop(anchor, 'pick');
    pop.el.innerHTML = `<input type="search" placeholder="${esc(o.placeholder || 'Search')}" aria-label="${esc(o.placeholder || 'Search')}" autocomplete="off"><ul role="listbox"></ul>`;
    const input = pop.el.querySelector('input'), ul = pop.el.querySelector('ul');
    let shown = [], at = 0;
    const draw = () => {
      const q = input.value.trim().toLowerCase();
      const all = o.rows();
      shown = all.filter((r) => !r.sep && (!q || `${r.main} ${r.sub || ''} ${r.find || ''}`.toLowerCase().includes(q)));
      at = Math.min(at, Math.max(0, shown.length - 1));
      let html = '', n = 0;
      for (const r of q ? shown : all) {
        if (r.sep) { html += `<li class="sep" role="presentation">${esc(r.sep)}</li>`; continue; }
        html += `<li role="option" data-i="${n}" aria-selected="${n === at}"><span class="main">${esc(r.main)}</span><span class="sub">${esc(r.sub || '')}</span>` +
          (r.warn ? `<span class="warnNote">↻ ${esc(r.warn)}</span>` : '') + (r.meta ? `<span class="meta">${esc(r.meta)}</span>` : '') + '</li>';
        n++;
      }
      ul.innerHTML = html || `<li class="none" role="presentation">${esc(o.empty || 'Nothing matches')}</li>`;
      const sel = ul.querySelector('[aria-selected="true"]');
      if (sel) sel.scrollIntoView({ block: 'nearest' });
    };
    const choose = (i, e) => {
      const r = shown[i];
      if (!r) return;
      if (!o.keepOpen) pop.close();
      o.onPick(r.id, e);
      if (o.keepOpen) { input.value = ''; draw(); pop.place(); input.focus(); }
    };
    input.addEventListener('input', () => { at = 0; draw(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); at = Math.min(shown.length - 1, at + 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, at - 1); draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(at, e); }
    });
    ul.addEventListener('click', (e) => { const li = e.target.closest('li[data-i]'); if (li) choose(+li.dataset.i, e); });
    draw(); pop.place(); input.focus();
    return pop;
  };

  // ── shared pickers ────────────────────────────────────────────────────────────────────────────────────────────
  /** Add scouts to one requirement: those who need it first (their own rank's first), then the rest; one who already
   *  has it carries the retake note. Stays open so several can go on in a row. */
  P.pickScout = function (anchor, key) {
    const r = reqBy.get(key);
    const row = (s) => { const l = P.load(s.id); return { id: s.id, main: s.name, sub: s.rankLabel, meta: l.n ? `${l.min} min` : '', warn: P.status(s.id, key) === 'has' ? 'has it' : '' }; };
    return P.pick(anchor, {
      placeholder: `Add a scout to ${r.code}`, keepOpen: true, empty: 'Everyone is on it',
      rows: () => {
        const off = D.scouts.filter((s) => !P.onPlan(s.id, key));
        const need = off.filter((s) => P.status(s.id, key) === 'needs');
        const own = need.filter((s) => s.workingOn === r.source), ahead = need.filter((s) => s.workingOn !== r.source);
        const rest = off.filter((s) => P.status(s.id, key) !== 'needs');
        return [].concat(own.length ? [{ sep: 'Need it' }] : [], own.map(row), ahead.length ? [{ sep: own.length ? 'Need it, working another rank' : 'Need it' }] : [], ahead.map(row), rest.length ? [{ sep: 'Everyone else' }] : [], rest.map(row));
      },
      onPick: (sid) => P.add(sid, key)
    });
  };
  /** The merit badges in the data: name, Eagle-required, their requirements, and the scouts who have started one and
   *  still have something open on it. */
  const badgeList = (function () {
    const by = new Map();
    D.requirements.forEach((r) => {
      if (r.kind !== 'mb') return;
      if (!by.has(r.source)) by.set(r.source, { name: r.source, eagle: !!r.eagle, reqs: [], scouts: new Set() });
      by.get(r.source).reqs.push(r);
    });
    D.needs.forEach((n) => { const r = reqBy.get(n.key); if (r && r.kind === 'mb') by.get(r.source).scouts.add(n.scoutId); });
    return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
  })();

  /**
   * Add requirements Suggestions did not offer: a dialog that stays open, so several go on in a row. Ranks are one
   * list; Merit badges pick a badge, then its requirements. Each lands with the scouts who need it (see offer()).
   */
  P.pickReq = function (anchor, after) {
    P.closePop();
    const dlg = document.createElement('dialog');
    dlg.className = 'addDlg';
    dlg.setAttribute('aria-labelledby', 'addDlgH');
    dlg.innerHTML =
      '<div class="addHead"><h2 id="addDlgH">Add requirements</h2>' +
      '<span class="seg" role="group" aria-label="Rank or merit badge"><button type="button" data-kind="rank" aria-pressed="true">Ranks</button><button type="button" data-kind="mb" aria-pressed="false">Merit badges</button></span>' +
      '<input type="search" autocomplete="off"><button type="button" class="btn primary" data-done>Done</button></div>' +
      '<div class="addBody"></div>' +
      '<div class="addFoot"><span class="addSay" role="status" aria-live="polite"></span><button type="button" class="btn" data-undo disabled>Undo</button></div>';
    document.body.appendChild(dlg);
    const body = dlg.querySelector('.addBody'), input = dlg.querySelector('input'), sayEl = dlg.querySelector('.addSay'), undoBtn = dlg.querySelector('[data-undo]');
    let kind = 'rank', badge = null, added = 0;
    const tail = (code) => code.trim().split(/\s+/).pop();

    const rowHtml = (r) => {
      const i = P.item(r.key), on = i && !i.bumped, n = P.needers(r.key).length;
      return `<li><button type="button" class="reqRow" data-key="${esc(r.key)}" data-fid="add|${esc(r.key)}"${on ? ' aria-disabled="true"' : ''} title="${esc(r.label)}">` +
        `<span class="main">${esc(kind === 'mb' ? tail(r.code) : r.code)}</span><span class="sub">${esc(r.label)}</span>` +
        `<span class="meta">${n ? plural(n, 'scout') + (n === 1 ? ' needs it' : ' need it') + ' · ' : ''}${P.mins(r.minutes)}</span>` +
        `<span class="st">${on ? '✓ On the plan' : i ? 'Set aside · + Add' : '+ Add'}</span></button></li>`;
    };
    const draw = () => {
      const keep = [...body.querySelectorAll('[data-scroll]')].map((el) => [el.dataset.scroll, el.scrollTop]);
      const a = document.activeElement, fid = a && body.contains(a) ? a.dataset.fid : null;
      const q = input.value.trim().toLowerCase();
      dlg.querySelectorAll('[data-kind]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === kind)));
      input.placeholder = kind === 'rank' ? 'Search rank requirements' : 'Find a merit badge';
      input.setAttribute('aria-label', input.placeholder);
      if (kind === 'rank') {
        const rows = D.requirements.filter((r) => r.kind === 'rank' && (!q || `${r.code} ${r.label} ${r.source} ${r.skill || ''}`.toLowerCase().includes(q)));
        let html = '', src = null;
        rows.forEach((r) => { if (r.source !== src) { html += `${src == null ? '' : '</ul>'}<h3>${esc(r.source)}</h3><ul>`; src = r.source; } html += rowHtml(r); });
        body.className = 'addBody';
        body.innerHTML = rows.length ? `<div class="pane" data-scroll="reqs">${html}</ul></div>` : '<p class="none">Nothing matches</p>';
      } else {
        const shown = badgeList.filter((b) => !q || b.name.toLowerCase().includes(q));
        const working = shown.filter((b) => b.scouts.size).sort((x, y) => y.scouts.size - x.scouts.size || x.name.localeCompare(y.name));
        const rest = shown.filter((b) => !b.scouts.size);
        // Nothing chosen yet (or the search hid it): open the first badge in the list.
        if (!shown.some((b) => b.name === badge)) badge = shown.length ? (working[0] || rest[0]).name : null;
        const badgeRow = (b) => {
          const onPlan = b.reqs.filter((r) => { const i = P.item(r.key); return i && !i.bumped; }).length;
          return `<li><button type="button" class="badgeRow" data-badge="${esc(b.name)}" data-fid="badge|${esc(b.name)}" aria-pressed="${b.name === badge}">` +
            `<span class="main">${esc(b.name)}</span>${b.eagle ? '<span class="eagle" title="Eagle-required">Eagle</span>' : ''}` +
            `<span class="meta">${onPlan ? onPlan + ' on plan' : b.scouts.size ? plural(b.scouts.size, 'scout') : ''}</span></button></li>`;
        };
        const cur = badgeList.find((b) => b.name === badge);
        body.className = 'addBody two';
        body.innerHTML = !shown.length ? '<p class="none">No merit badge matches</p>' :
          '<div class="pane badges" data-scroll="badges">' +
          (working.length ? `<h3>Scouts working on it</h3><ul>${working.map(badgeRow).join('')}</ul>` : '') +
          (rest.length ? `<h3>${working.length ? 'Every other badge' : 'Merit badges'}</h3><ul>${rest.map(badgeRow).join('')}</ul>` : '') + '</div>' +
          `<div class="pane" data-scroll="reqs"><h3>${esc(cur.name)}${cur.scouts.size ? ` · ${plural(cur.scouts.size, 'scout')} working on it` : ''}</h3><ul>${cur.reqs.map(rowHtml).join('')}</ul></div>`;
      }
      keep.forEach(([name, top]) => { const el = body.querySelector(`[data-scroll="${name}"]`); if (el) el.scrollTop = top; });
      if (fid) { const el = body.querySelector(`[data-fid="${CSS.escape(fid)}"]`); if (el) el.focus({ preventScroll: true }); }
      undoBtn.disabled = added < 1;
    };

    dlg.addEventListener('click', (e) => {
      if (e.target === dlg || e.target.closest('[data-done]')) { dlg.close(); return; }
      const seg = e.target.closest('[data-kind]');
      if (seg) { kind = seg.dataset.kind; input.value = ''; body.innerHTML = ''; draw(); input.focus(); return; }
      if (e.target.closest('[data-undo]')) { P.undo(); added--; sayEl.textContent = 'Taken back off the plan'; draw(); return; }
      const b = e.target.closest('.badgeRow');
      if (b) { badge = b.dataset.badge; draw(); const reqs = body.querySelector('[data-scroll="reqs"]'); if (reqs) reqs.scrollTop = 0; return; }
      const row = e.target.closest('.reqRow');
      if (row && row.getAttribute('aria-disabled') !== 'true') {
        const key = row.dataset.key, ids = P.offer(key);
        P.addReq(key, ids);
        added++;
        sayEl.textContent = `${reqBy.get(key).code} added${ids.length ? ` with ${plural(ids.length, 'scout')}` : ': no scouts on it yet'}`;
        draw();
        if (after) after(key);
      }
    });
    input.addEventListener('input', draw);
    // Arrow keys walk a list; from the search box, Down steps into it.
    dlg.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const here = document.activeElement;
      const pane = here === input ? body.querySelector('.pane') : here.closest ? here.closest('.pane') : null;
      if (!pane) return;
      const rows = [...pane.querySelectorAll('button')], at = rows.indexOf(here);
      const next = rows[e.key === 'ArrowDown' ? at + 1 : at - 1];
      e.preventDefault();
      if (next) next.focus(); else if (at <= 0 && e.key === 'ArrowUp') input.focus();
    });
    dlg.addEventListener('close', () => { dlg.remove(); if (anchor && anchor.isConnected) anchor.focus({ preventScroll: true }); });
    draw();
    dlg.showModal();
    input.focus();
    return dlg;
  };
  const teacherOptions = function (keys, current) {
    const skills = new Set(keys.map((k) => reqBy.get(k).skill));
    const youthOk = keys.every((k) => reqBy.get(k).youthTeachable);
    const ans = (t) => (t.answer === 'yes' ? 'yes' : t.answer === 'no' ? "can't come" : 'no answer');
    const rank = { yes: 0, null: 1, no: 2 };
    const sorted = D.teachers.slice().sort((a, b) => rank[String(a.answer)] - rank[String(b.answer)]);
    const fits = (t) => t.skills.some((s) => skills.has(s)) && (t.kind === 'adult' || youthOk);
    const opt = (t) => `<option value="${esc(t.id)}"${t.id === current ? ' selected' : ''}>${esc(t.name)}${t.kind === 'scout' ? ' (scout)' : ''} · ${ans(t)}</option>`;
    const a = sorted.filter(fits), b = sorted.filter((t) => !fits(t));
    return `<option value="">No teacher</option>` + (a.length ? `<optgroup label="Teaches this">${a.map(opt).join('')}</optgroup>` : '') + (b.length ? `<optgroup label="Others">${b.map(opt).join('')}</optgroup>` : '');
  };
  P.teacherOptions = teacherOptions;

  /** One card's own menu: cluster tag (one tap), the tag's name, a teacher, and the two ways off the plan. */
  P.cardMenu = function (anchor, key) {
    const pop = P.pop(anchor, 'menu');
    const r = reqBy.get(key);
    let used = new Map();   // letters in use → their cluster
    /** What a letter holds: its name, its requirements, how many scouts, who teaches. */
    const about = (x) => {
      const c = used.get(x);
      if (!c) return { text: `${x}: not used yet`, html: `<b>${x}</b> not used yet` };
      const parts = [c.label, c.items.map((q) => cd(q.key)).join(', '), plural(c.scoutIds.length, 'scout'), c.teacher ? c.teacher.name : 'no teacher'].filter(Boolean).join(' · ');
      return { text: `${x}: ${parts}`, html: `<b>${x}</b> ${esc(parts)}` };
    };
    /** The line under the letters when nothing is pointed at: this card's own cluster, or how many letters are taken. */
    const resting = (i) => (i.tag ? about(i.tag).html : `Filled letters are in use: ${used.size} of ${TAGS.length}`);
    const point = (e) => {
      const b = e.target.closest && e.target.closest('.tags [data-set]'), info = pop.el.querySelector('#pm-info'), i = P.item(key);
      if (info && i) info.innerHTML = b && b.dataset.set ? about(b.dataset.set).html : resting(i);
    };
    const build = (focusSel) => {
      const i = P.item(key);
      if (!i) return pop.close();
      const cluster = i.tag ? P.active().filter((x) => x.tag === i.tag) : [i];
      const t = P.teacherOf(i);
      used = new Map(P.clusters().map((c) => [c.tag, c]));
      pop.el.innerHTML =
        `<div class="popHead"><h2>${esc(r.code)} <span style="font-weight:400">${esc(r.label)}</span></h2><button type="button" class="popX" data-do="close" aria-label="Close" title="Close (Esc)">×</button></div>` +
        `<div class="tags" role="group" aria-label="Cluster tag">` +
        TAGS.map((x) => `<button type="button" class="tag${used.has(x) ? '' : ' free'}" data-tag="${x}" data-set="${x}" aria-pressed="${i.tag === x}" aria-label="Tag ${esc(about(x).text)}" title="${esc(about(x).text)}">${x}</button>`).join('') +
        `<button type="button" class="tag none" data-set="" aria-pressed="${!i.tag}">None</button></div>` +
        `<p class="tagInfo" id="pm-info">${resting(i)}</p>` +
        (i.tag ? `<div class="row"><label for="pm-name">Name</label><input id="pm-name" type="text" maxlength="24" value="${esc(P.tagLabel(i.tag))}" placeholder="optional"></div>` : '') +
        `<div class="row"><label for="pm-teach">Teacher</label><select id="pm-teach">${teacherOptions(cluster.map((x) => x.key), t ? t.id : '')}</select></div>` +
        `<div class="foot"><button type="button" class="ghost danger" data-do="drop">Remove</button></div>`;
      pop.place();
      const f = focusSel && pop.el.querySelector(focusSel);
      (f || pop.el.querySelector('.tags [aria-pressed="true"]') || pop.el.querySelector('.tags button')).focus();
    };
    pop.el.addEventListener('mouseover', point);
    pop.el.addEventListener('focusin', point);
    pop.el.addEventListener('mouseleave', point);
    pop.el.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.do === 'close') pop.close();
      else if (b.dataset.set !== undefined) { const v = b.dataset.set || null; if (P.item(key).tag !== v) P.setTag(key, v); build(`[data-set="${b.dataset.set}"]`); }
      else if (b.dataset.do === 'drop') { pop.close(); P.dropReq(key); }
    });
    pop.el.addEventListener('change', (e) => {
      const i = P.item(key);
      if (e.target.id === 'pm-teach') { P.setTeacher(i.tag ? { tag: i.tag } : { key }, e.target.value || null); build('#pm-teach'); }
      else if (e.target.id === 'pm-name') { P.setTagLabel(i.tag, e.target.value); build('#pm-name'); }
    });
    build();
    return pop;
  };

  // ── shared panels: clusters, not-this-week ────────────────────────────────────────────────────────────────────
  const whoOpen = new Set();   // cluster tags whose scout list is pulled down: stays open while the plan changes under it
  /** The scouts in a cluster, roster order, to look at only. One on some of the cluster's cards but not all says which. */
  function whoListHtml(c) {
    const oneSource = new Set(c.items.map((i) => reqBy.get(i.key).source)).size === 1;
    const name = (key) => (oneSource ? cd(key).trim().split(/\s+/).pop() : cd(key));
    return D.scouts.filter((s) => c.scoutIds.includes(s.id)).map((s) => {
      const on = c.items.filter((i) => i.scoutIds.includes(s.id));
      const part = on.length < c.items.length ? on.map((i) => name(i.key)).join(', ') : '';
      return `<li class="chip ${P.rk(s)}" title="${esc(s.rankLabel)} · ${esc(on.map((i) => cd(i.key)).join(', '))}">${esc(s.name)}${part ? `<span class="part">${esc(part)}</span>` : ''}</li>`;
    }).join('');
  }
  /** opts.scouts: the scout count becomes a pull-down that lists who is in the cluster. */
  P.clustersHtml = function (opts) {
    const cs = P.clusters(), pull = !!(opts && opts.scouts);
    if (!cs.length) return '';
    return `<h2>Clusters</h2><ul class="groups">` + cs.map((c) => {
      const n = plural(c.scoutIds.length, 'scout'), open = whoOpen.has(c.tag);
      const count = pull && c.scoutIds.length
        ? `<button type="button" class="whoBtn" data-who="${c.tag}" data-fid="who|${c.tag}" aria-expanded="${open}" aria-controls="who-${c.tag}">${n}<span class="car" aria-hidden="true"></span></button>`
        : n;
      return `<li><button type="button" class="tag" data-tag="${c.tag}" data-spot="${c.tag}" data-fid="spot|${c.tag}" aria-label="Show cluster ${c.tag}">${c.tag}</button>` +
        `<div class="line"><span class="codes">${esc(c.label || c.items.map((i) => cd(i.key)).join(', '))}</span></div>` +
        `<div class="who">${c.label ? esc(c.items.map((i) => cd(i.key)).join(', ')) + ' · ' : ''}${count} · ${c.min} min</div>` +
        (pull && c.scoutIds.length ? `<ul class="whoList" id="who-${c.tag}" aria-label="Scouts in cluster ${c.tag}"${open ? '' : ' hidden'}>${whoListHtml(c)}</ul>` : '') +
        `<select class="teach" data-tagteacher="${c.tag}" data-fid="tt|${c.tag}" aria-label="Teacher for cluster ${c.tag}">${teacherOptions(c.items.map((i) => i.key), c.teacher ? c.teacher.id : '')}</select></li>`;
    }).join('') + '</ul>';
  };
  P.bumpedHtml = function () {
    const b = P.bumpedItems();
    if (!b.length) return '';
    return `<details class="bumped" open><summary>Not this week · ${b.length}</summary><ul>` + b.map((i) => {
      const r = reqBy.get(i.key);
      return `<li><span class="code">${esc(r.code)}</span><span class="lbl">${esc(r.label)}</span><span class="meta">${plural(i.scoutIds.length, 'scout')}</span>` +
        `<button type="button" class="ghost" data-unbump="${esc(i.key)}" data-fid="ub|${esc(i.key)}">Put back</button><button type="button" class="ghost danger" data-drop="${esc(i.key)}">Remove</button></li>`;
    }).join('') + '</ul></details>';
  };
  /** One delegated listener for the shared panels, wherever a page puts them. onSpot(tag) is the page's own highlight. */
  P.wirePanels = function (root, onSpot) {
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.unbump) P.bump(b.dataset.unbump, false, { focus: 'k|' + b.dataset.unbump });
      else if (b.dataset.drop) P.dropReq(b.dataset.drop);
      else if (b.dataset.spot && onSpot) onSpot(b.dataset.spot);
      else if (b.dataset.who) {
        const t = b.dataset.who, open = !whoOpen.has(t);
        open ? whoOpen.add(t) : whoOpen.delete(t);
        b.setAttribute('aria-expanded', String(open));
        root.querySelector('#who-' + t).hidden = !open;
      }
    });
    root.addEventListener('change', (e) => { const t = e.target.dataset && e.target.dataset.tagteacher; if (t) P.setTeacher({ tag: t }, e.target.value || null); });
  };

  // ── top bar ───────────────────────────────────────────────────────────────────────────────────────────────────
  const TABS = [['board', 'Board', 'board.html'], ['grid', 'Grid', 'grid.html'], ['family', 'Family', 'family.html']];
  /** opts: { actions: html for the title line, keys: [[keys, what]] for the ? list }. */
  P.mountTop = function (active, opts) {
    opts = opts || {};
    const top = document.createElement('header');
    top.className = 'top';
    top.innerHTML = `<div class="topIn"><h1>${esc(P.dateShort)}<small>proposed · ${P.evening} min${P.source === 'sample' ? ' · sample names' : ''}</small></h1>` +
      `<nav class="tabs" aria-label="Concepts"><a href="index.html${P.q}">Index</a>` + TABS.map(([id, label, href]) => `<a href="${href}${P.q}"${id === active ? ' aria-current="page"' : ''}>${label}</a>`).join('') + '</nav>' +
      `<div class="topEnd">${opts.actions || ''}<button type="button" class="btn" id="undoBtn" title="Ctrl+Z">Undo</button>` +
      (opts.keys ? '<button type="button" class="ghost" id="keysBtn" data-fid="keys" aria-label="Keyboard shortcuts">Keys</button>' : '') +
      '<button type="button" class="ghost" id="resetBtn">Reset</button></div></div>';
    document.body.prepend(top);
    const undoBtn = top.querySelector('#undoBtn');
    const sync = () => { undoBtn.disabled = !P.canUndo(); };
    undoBtn.onclick = () => P.undo();
    top.querySelector('#resetBtn').onclick = () => P.reset();
    if (opts.keys) top.querySelector('#keysBtn').onclick = (e) => {
      const pop = P.pop(e.currentTarget);
      pop.el.innerHTML = '<div class="keys">' + opts.keys.map(([k, what]) => `<span>${k.split(' ').map((x) => `<kbd>${esc(x)}</kbd>`).join(' ')}</span><span>${esc(what)}</span>`).join('') + '</div>';
      pop.place();
    };
    P.onChange(sync); sync();
    return top;
  };
  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); e.shiftKey ? P.redo() : P.undo(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); P.redo(); }
  });
  // Another tab changed the plan (two concept pages open side by side): follow it.
  window.addEventListener('storage', (e) => { if (e.key === STORE && e.newValue) { try { state = clean(JSON.parse(e.newValue)); emit(); } catch (err) { /* ignore */ } } });
})();
