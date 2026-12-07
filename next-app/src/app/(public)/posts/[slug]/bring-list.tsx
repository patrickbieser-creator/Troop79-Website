import type { SignupSlot } from '@/lib/event-signup';
import type { SlotOffer } from '@/lib/slot-offers';
import styles from './event-detail.module.css';

/**
 * What families are bringing, read-only: shown on the sign-up page once sign-up has closed and the form (which
 * carries the same list beside each item) is gone. Items nobody wrote a note for are left out; with no notes at
 * all it renders nothing.
 */
export function BringList({ title, slots, offers }: { title: string; slots: SignupSlot[]; offers: Record<number, SlotOffer[]> }) {
  const withOffers = slots.filter((sl) => (offers[sl.id]?.length ?? 0) > 0);
  if (withOffers.length === 0) return null;
  return (
    <section className={styles.block}>
      <h2 className={styles.blockHead}>{title}</h2>
      {withOffers.map((sl) => (
        <div key={sl.id} className={styles.bringItem}>
          <p className={styles.offersHead}>{sl.label}</p>
          <ul className={styles.offerList} aria-label={`Offered for ${sl.label}`}>
            {offers[sl.id].map((o, i) => (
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
      ))}
    </section>
  );
}
