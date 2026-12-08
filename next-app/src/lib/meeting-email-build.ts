/**
 * Meeting Planner III Emails (Plans/Meeting-Planner-III-Emails.md, E3): what a household's plan email or "Coming?"
 * reminder says, built from each scout's plan AS EMAILED (planSent, stored on the email's log row). Pure: the Emails
 * screen's preview and the sender render with the same functions, so the log shows exactly what went.
 *
 *   - The template's wording (Admin › Lookups › Email templates, or the default) or the one-off "Edit this email"
 *     wording, then one block per scout: their group and teacher, then the planned requirements.
 *   - The answer buttons sit outside the template and can't be edited away. Each maps to exactly one choice on the
 *     family page (N5): Yes, coming / Pick something else / Not this week; for a Merit badge group household,
 *     Yes, merit badge / I'd like to teach / Not this week.
 *   - Every email's footer says the troop can see when it's opened.
 */
import { theGroup, type FamilyChoice } from '@/lib/family-week-shared';
import { isBadgeGroupKey } from '@/lib/focus-plan';
import type { FamilyScoutKind, FamilyWeek } from '@/lib/family-week';
import { fillTokens } from '@/lib/signup-confirmation';
import type { InviteTemplate } from '@/lib/meeting-invite-email';

export const TRACKING_LINE = 'Troop 79 can see when this email is opened.';

export interface ScoutPlanSent {
  name: string;
  kind: FamilyScoutKind;
  group: string | null;
  groupName: string | null;
  teachers: string[];
  /** The plan BEFORE a family's unticks; `on: false` = the family took it off (not listed in the email). */
  items: { key: string; code: string; label: string; on?: boolean }[];
  /** A Merit badge group scout: the group they could help teach. */
  helpName: string | null;
  /** What the group is called ('Scout group', 'Scout Group 2'); absent on plans sent before split groups. */
  groupTitle?: string | null;
  helpTitle?: string | null;
  /** Station rotations: each round's station as the family reads it ('Climbing MB - Safety with Mr. R'), in order. */
  route?: string[];
  /** The stations' topic keys in round order: a reordering is a plan change, a named teacher isn't. */
  routeKeys?: string[];
  /** "Also" assignments by title ('Scoutmaster conference with Mr. S'). */
  also?: string[];
  /** Meeting Plan IV: sent from a meeting on the card plan. */
  cardPlan?: boolean;
}

/** By person id (a JSON object key). */
export type PlanSent = Record<string, ScoutPlanSent>;

export function planSentOf(week: Pick<FamilyWeek, 'scouts'>): PlanSent {
  const out: PlanSent = {};
  for (const s of week.scouts) {
    out[String(s.personId)] = {
      name: s.firstName,
      kind: s.kind,
      group: s.group?.key ?? null,
      groupName: s.group?.name ?? null,
      teachers: s.group?.teachers ?? [],
      items: s.items.map((i) => ({ key: i.key, code: i.code, label: i.label, on: i.on })),
      helpName: s.helpGroup?.name ?? null,
      groupTitle: s.group?.title ?? null,
      helpTitle: s.helpGroup?.title ?? null,
      ...(s.route ? { route: s.route.map((r) => (r.teachers.length ? `${r.title} with ${r.teachers.join(' and ')}` : r.title)), routeKeys: s.route.map((r) => r.key) } : {}),
      ...(s.alsoIn?.length ? { also: s.alsoIn } : {}),
      ...(s.cardPlan ? { cardPlan: true } : {})
    };
  }
  return out;
}

/** "Plan changed since sent": the group or the planned requirements differ. The family's own unticks never count,
 *  because both sides are the plan BEFORE a family's changes (tech-lead #5). */
export function planChanged(sent: ScoutPlanSent | undefined, now: ScoutPlanSent | undefined): boolean {
  if (!sent || !now) return false;
  const keys = (p: ScoutPlanSent) => p.items.map((i) => i.key).sort().join('|');
  return sent.group !== now.group || keys(sent) !== keys(now) || (sent.routeKeys ?? []).join('|') !== (now.routeKeys ?? []).join('|');
}

export interface EmailButton {
  label: string;
  /** The family page's choice the button opens with (?a=), null for a plain link. */
  answer: FamilyChoice | null;
}

export function planButtons(scouts: readonly ScoutPlanSent[]): EmailButton[] {
  if (scouts.length && scouts.every((s) => s.kind === 'mb')) {
    return [
      { label: scouts.some((s) => s.group) ? 'Yes, merit badge' : 'Yes, coming', answer: 'mb' },
      ...(scouts.some((s) => s.helpName) ? [{ label: 'I’d like to teach', answer: 'help' as const }] : []),
      { label: 'Not this week', answer: 'out' }
    ];
  }
  // A station night (decision 7): no unticking; a family asks for something else and a planner decides.
  const stations = scouts.length > 0 && scouts.every((s) => s.kind === 'stations');
  return [
    { label: 'Yes, coming', answer: 'ok' },
    { label: stations ? 'Ask for something else' : 'Pick something else', answer: 'change' },
    { label: 'Not this week', answer: 'out' }
  ];
}

/** A merit badge on the plan (Patrick, 2026-11-01): where a scout who has started it finds what's left. By the badge's
 *  name, never a link: a link would pull the family off the email before they answer. */
const libraryLine = (badge: string, name: string) => `Already started it? Look up ${badge} in the Troop Library to see which requirements ${name} still needs.`;

/** One scout's lines under the email's wording. A merit badge is named, never listed requirement by requirement. */
export function scoutBlock(s: ScoutPlanSent): string {
  const block = planBlock(s);
  return s.also?.length ? `${block}\nAlso: ${s.also.join(', ')}` : block;
}

function planBlock(s: ScoutPlanSent): string {
  const head = `**${s.name}**`;
  if (s.kind === 'stations') {
    const route = (s.route ?? []).map((r, i) => `${i + 1}. ${r}`);
    return [`${head}: ${s.groupTitle ?? 'Stations'}, one round at each station`, ...route, ...(s.groupName ? [libraryLine(s.groupName, s.name)] : [])].join('\n');
  }
  if (s.kind === 'rank' && s.group && isBadgeGroupKey(s.group)) {
    const teacher = s.teachers.length ? ` with ${s.teachers.join(' and ')}` : '';
    return [`${head}: ${s.groupTitle ? theGroup(s.groupTitle) : `the ${s.groupName} merit badge`}${teacher}`, ...(s.groupName ? [libraryLine(s.groupName, s.name)] : [])].join('\n');
  }
  if (s.kind === 'rank') {
    const teacher = s.teachers.length ? ` with ${s.teachers.join(' and ')}` : '';
    return [`${head}: ${s.groupTitle ? theGroup(s.groupTitle) : `the ${s.groupName} group`}${teacher}`, ...s.items.filter((i) => i.on !== false).map((i) => `- ${i.code} · ${i.label}`)].join('\n');
  }
  if (s.kind === 'done' && s.cardPlan) return `${head}: nothing on the plan yet. A leader will find something for Sunday.`;
  if (s.kind === 'done') return `${head} has finished everything on offer this week. A leader can pick something good, or you can suggest something.`;
  const parts = [s.groupName ? `the ${s.groupName} merit badge` : null, s.helpName ? `help teach ${s.helpTitle ? theGroup(s.helpTitle) : `the ${s.helpName} group`}` : null].filter(Boolean);
  const line = `${head}: ${parts.length ? parts.join(', or ') : 'a leader will find something for Sunday'}`;
  return s.groupName ? `${line}\n${libraryLine(s.groupName, s.name)}` : line;
}

export interface HouseholdValues {
  /** The recipient's first name. */
  name: string;
  /** 'you', 'Lily', 'Lily and Simon'. */
  people: string;
  day: string;
  focus: string;
}

/** The email's subject and markdown body (the buttons and the footer are added by the sender). */
export function renderHouseholdEmail(t: InviteTemplate, v: HouseholdValues, scouts: readonly ScoutPlanSent[], override: string | null, opts: { reminder?: boolean } = {}): { subject: string; md: string } {
  const vals: Record<string, string> = { name: v.name, people: v.people, day: v.day, focus: v.focus };
  const wording = fillTokens(override?.trim() ? override : t.body, vals);
  const blocks = opts.reminder ? '' : scouts.map(scoutBlock).join('\n\n');
  const md = `${wording}\n\n${blocks}`.replace(/\n{3,}/g, '\n\n').trim();
  return { subject: fillTokens(t.subject, vals).replace(/\s+/g, ' ').trim(), md };
}

/** 'you' for a scout's own address; else the first names: 'Lily', 'Lily and Simon', 'Ann, Lily and Simon'. */
export function peopleWords(scouts: readonly ScoutPlanSent[], toScout: boolean): string {
  if (toScout) return 'you';
  const n = scouts.map((s) => s.name);
  return n.length <= 1 ? (n[0] ?? '') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}
