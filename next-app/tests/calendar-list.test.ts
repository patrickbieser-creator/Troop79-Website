import { describe, it, expect } from 'vitest';
import { authorInitials, dateHover, dateLabel, goingLabel, PILL_COLUMNS, statusPills, truncate } from '../src/lib/calendar-list';

/**
 * Admin calendar list row helpers (Patrick, 2026-08-24: the Roll Call list
 * folded into the Calendar; every event on one line; letter status pills).
 */
describe('authorInitials', () => {
  it('FirstInitialPlusLastName', () => {
    expect(authorInitials('Patrick Bieser')).toBe('PBieser');
    expect(authorInitials('Maya Sankpal-Tatera')).toBe('MSankpal-Tatera');
  });
  it('MiddleNames_AreDropped', () => {
    expect(authorInitials('John Q. Public')).toBe('JPublic');
  });
  it('SingleWord_PassesThrough_AndBlankIsADash', () => {
    expect(authorInitials('Operator')).toBe('Operator');
    expect(authorInitials(null)).toBe('—');
    expect(authorInitials('  ')).toBe('—');
  });
});

describe('truncate', () => {
  it('CutsAtMax_WithEllipsis', () => {
    expect(truncate('Northwoods, 1572 E Capitol Drive', 12)).toBe('Northwoods,…');
  });
  it('LeavesShortText_Alone', () => {
    expect(truncate('Northwoods', 12)).toBe('Northwoods');
    expect(truncate(null, 12)).toBe('');
  });
});

describe('dateLabel — one line, year dropped on a same-year span', () => {
  it('SingleDay_IsMmmDdYyyy', () => {
    expect(dateLabel('2026-08-30', null)).toBe('Aug 30, 2026');
    expect(dateLabel('2026-08-30', '2026-08-30')).toBe('Aug 30, 2026');
  });
  it('SameMonthSpan_DropsTheYear', () => {
    expect(dateLabel('2026-10-09', '2026-10-11')).toBe('Oct 9–11');
  });
  it('CrossMonthSpan_DropsTheYear', () => {
    expect(dateLabel('2026-07-30', '2026-08-02')).toBe('Jul 30 – Aug 2');
  });
  it('CrossYearSpan_KeepsBothYears', () => {
    expect(dateLabel('2025-12-30', '2026-01-02')).toBe('Dec 30, 2025 – Jan 2, 2026');
  });
});

describe('dateHover — weekday, time, note', () => {
  it('CarriesWeekdayTimeRangeAndNote', () => {
    expect(
      dateHover({ entry_date: '2026-08-30', start_time: '16:00:00', end_time: '17:30:00', day_note: 'Bring a headlamp' })
    ).toBe('Sunday, August 30, 2026 · 4:00 PM – 5:30 PM · Bring a headlamp');
  });
  it('WeekdayOnly_WhenNothingElseIsSet', () => {
    expect(dateHover({ entry_date: '2026-08-30' })).toBe('Sunday, August 30, 2026');
  });
});

describe('statusPills — seven feature slots (Posts admin UX step 4)', () => {
  const today = '2026-12-02';
  const base = {
    id: 7,
    is_dated: true,
    on_calendar: true,
    featured: false,
    show_on_homepage: false,
    promo_end: null,
    agendaStatus: null,
    signupStatus: null,
    attendance: null,
    moneyRows: 0,
    recapId: null
  };
  const slot = (row: Parameters<typeof statusPills>[0], key: string) => statusPills(row, today).find((p) => p.slot === key);

  it('Leader_SeesSevenSlots_InFixedOrder', () => {
    expect(PILL_COLUMNS).toEqual(['home', 'calendar', 'signup', 'agenda', 'money', 'rollcall', 'recap']);
  });

  it('Leader_SeesCalendarWhenOn_AndOffCalWhenOff_BothGrey', () => {
    expect(slot(base, 'calendar')).toMatchObject({ text: 'Calendar', tone: 'closed', href: null });
    expect(slot({ ...base, on_calendar: false }, 'calendar')).toMatchObject({ text: 'Off cal.', tone: 'closed' });
  });

  it('Story_HasNoCalendarPill', () => {
    expect(slot({ ...base, is_dated: false, on_calendar: false }, 'calendar')).toBeUndefined();
  });

  it('Leader_SeesHeadline_ForAFeaturedPostOnTheHomePage', () => {
    expect(slot({ ...base, featured: true, show_on_homepage: true }, 'home')).toMatchObject({ text: 'Headline', tone: 'info' });
    expect(slot({ ...base, is_dated: false, featured: true }, 'home')).toMatchObject({ text: 'Headline', href: '/admin/calendar/7' });
  });

  it('Leader_SeesOtherNews_ForAPromotedDatedPost', () => {
    expect(slot({ ...base, show_on_homepage: true }, 'home')).toMatchObject({ text: 'Other news', tone: 'info', href: '/admin/calendar/7' });
  });

  it('Leader_SeesEnded_WhenShowUntilHasPassed', () => {
    expect(slot({ ...base, show_on_homepage: true, promo_end: '2026-11-30' }, 'home')).toMatchObject({ text: 'Ended', tone: 'closed' });
  });

  it('Leader_SeesNoHomePill_WhenNotOnTheHomePage', () => {
    expect(slot(base, 'home')).toBeUndefined();
  });

  it('Signup_OpenGreen_DraftYellow_ClosedGrey_OpensTheSignupTab', () => {
    expect(slot({ ...base, signupStatus: 'open' }, 'signup')).toMatchObject({ text: 'Signup', tone: 'live', href: '/admin/calendar/7?tab=signup' });
    expect(slot({ ...base, signupStatus: 'draft' }, 'signup')).toMatchObject({ tone: 'draft' });
    expect(slot({ ...base, signupStatus: 'closed' }, 'signup')).toMatchObject({ tone: 'closed' });
  });

  it('Agenda_PublishedGreen_DraftYellow_OpensTheAgendaTab', () => {
    expect(slot({ ...base, agendaStatus: 'published' }, 'agenda')).toMatchObject({ text: 'Agenda', tone: 'live', href: '/admin/calendar/7?tab=agenda' });
    expect(slot({ ...base, agendaStatus: 'draft' }, 'agenda')).toMatchObject({ tone: 'draft' });
  });

  it('Money_WithoutASignup_IsAFlag_NotALink', () => {
    expect(slot({ ...base, moneyRows: 3 }, 'money')).toMatchObject({ text: 'Money', href: null });
  });

  it('Money_ShowsWhenThereAreMoneyRows_AndOpensTheMoneyTab', () => {
    expect(slot(base, 'money')).toBeUndefined();
    const m = slot({ ...base, signupStatus: 'open', moneyRows: 12 }, 'money')!;
    expect(m).toMatchObject({ text: 'Money', tone: 'live', href: '/admin/calendar/7?tab=signup&view=money' });
    expect(m.label).toContain('12');
  });

  it('RollCall_ShowsThePresentCount', () => {
    expect(slot(base, 'rollcall')).toBeUndefined();
    const r = slot({ ...base, attendance: { scouts: 12, adults: 3 } }, 'rollcall')!;
    expect(r).toMatchObject({ text: 'Roll call 15', tone: 'live', href: '/admin/calendar/7?tab=roll-call' });
    expect(r.label).toContain('12 scouts + 3 adults');
  });

  it('Recap_ShowsOnAPromoWithARecap_AndOpensTheRecap', () => {
    expect(slot({ ...base, recapId: 99 }, 'recap')).toMatchObject({ text: 'Recap', tone: 'live', href: '/admin/calendar/99' });
  });
});

/** The Going column (Patrick, 2026-08-25): the signup headcount, right after
 *  Status; "If the number is 0 display nothing". Blank for entries with no
 *  signup too — a meeting's roll call is a different fact (who showed up, not
 *  who said they would) and already has its own pill. */
describe('goingLabel', () => {
  it('ZeroOrMissing_IsBlank', () => {
    expect(goingLabel(0)).toBe('');
    expect(goingLabel(null)).toBe('');
    expect(goingLabel(undefined)).toBe('');
  });

  it('PositiveCount_IsTheNumber', () => {
    expect(goingLabel(14)).toBe('14');
  });
});
