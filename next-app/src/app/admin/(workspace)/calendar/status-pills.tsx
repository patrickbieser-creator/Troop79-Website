import Link from 'next/link';
import { PILL_COLUMNS, statusPills, type StatusPillInput } from '@/lib/calendar-list';
import styles from './calendar.module.css';

/**
 * What this entry carries, at a glance — and the way into each layer.
 *
 * One letter per layer (Patrick, 2026-08-24, when the Roll Call list folded
 * in here): A agenda, S signup, R roll call taken, O on the calendar. Green is
 * live, yellow is a draft, grey is closed, white is off-calendar. The whole
 * word is on hover; A, S and R open the layer's own screen. Rules and order
 * are `statusPills` in lib/calendar-list.ts. Specimen: /admin/styleguide/admin
 * → Badges & Status Pills.
 *
 * Shared by the Calendar list and the Posts list (Phase 4a), so it takes the
 * pill input rather than a calendar row. `empty` renders the four empty slots
 * only — a story has no layers, and its row keeps the column's width.
 */
export function StatusPills({ row, empty = false }: { row: StatusPillInput; empty?: boolean }) {
  const tone = { live: styles.pillLive, draft: styles.pillDraft, closed: styles.pillClosed, off: styles.pillOff };
  const pills = empty ? [] : statusPills(row);
  return (
    <span className={styles.statusCell}>
      {/* One slot per letter, always, so A/S/R/O line up down the list; an
          absent layer leaves its slot empty. */}
      {PILL_COLUMNS.map((letter) => {
        const p = pills.find((x) => x.letter === letter);
        if (!p) return <span key={letter} className={styles.pillSlot} aria-hidden="true" />;
        const cls = `${styles.pill} ${tone[p.tone]}`;
        return p.href ? (
          <Link key={letter} href={p.href} className={cls} title={p.label} aria-label={p.label}>
            {p.letter}
          </Link>
        ) : (
          <span key={letter} className={cls} title={p.label} aria-label={p.label} role="img">
            {p.letter}
          </span>
        );
      })}
    </span>
  );
}
