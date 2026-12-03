import Link from 'next/link';
import { PILL_COLUMNS, statusPills, type PillSlot, type StatusPillInput } from '@/lib/calendar-list';
import styles from './calendar.module.css';

/**
 * What a post carries, at a glance, and the way into each feature (Plans/Completed/Posts-Admin-UX.md, step 4): seven fixed
 * slots, Home · Calendar · Signup · Agenda · Money · Roll call · Recap, a word per pill. Green is live, yellow a draft,
 * grey closed or not showing, navy the home page. The full wording is on hover; every pill but Calendar opens its
 * tab. Rules and order are `statusPills` in lib/calendar-list.ts. Specimen: /admin/styleguide/admin → Badges &
 * Status Pills. An empty slot keeps its width so pills line up down the list.
 */
const SLOT_CLASS: Record<PillSlot, string> = {
  home: styles.slotHome,
  calendar: styles.slotCalendar,
  signup: styles.slotSignup,
  agenda: styles.slotAgenda,
  money: styles.slotMoney,
  rollcall: styles.slotRollcall,
  recap: styles.slotRecap
};

export function StatusPills({ row, today }: { row: StatusPillInput; today: string }) {
  const tone = { live: styles.pillLive, draft: styles.pillDraft, closed: styles.pillClosed, info: styles.pillInfo };
  const pills = statusPills(row, today);
  return (
    <span className={styles.statusCell}>
      {PILL_COLUMNS.map((slot) => {
        const p = pills.find((x) => x.slot === slot);
        if (!p) return <span key={slot} className={`${styles.pillSlot} ${SLOT_CLASS[slot]}`} aria-hidden="true" />;
        const cls = `${styles.pill} ${SLOT_CLASS[slot]} ${tone[p.tone]}`;
        return p.href ? (
          <Link key={slot} href={p.href} className={cls} title={p.label} aria-label={p.label}>
            {p.text}
          </Link>
        ) : (
          <span key={slot} className={cls} title={p.label} aria-label={p.label} role="img">
            {p.text}
          </span>
        );
      })}
    </span>
  );
}
