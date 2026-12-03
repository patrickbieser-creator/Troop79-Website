import Link from 'next/link';
import { postPath } from '@/lib/post-paths';
import type { PostLink, WhoWent } from '@/lib/post-recap-links';
import styles from './recap-blocks.module.css';

/**
 * The recap fork on the public page (Plans/Completed/Posts.md decisions 8 and 12): the archived promo points at its recap, the
 * recap points back at the planning page and says who went.
 */
export function ReadTheRecap({ recap }: { recap: PostLink }) {
  return (
    <p className={styles.link}>
      <Link href={postPath(recap.slug)}>Read the recap &rarr;</Link>
    </p>
  );
}

export function RecapOf({ original, whoWent }: { original: PostLink; whoWent: WhoWent }) {
  const any = whoWent.adults.length + whoWent.scouts.length > 0;
  return (
    <aside className={styles.recapOf}>
      <p className={styles.link}>
        <Link href={postPath(original.slug)}>Planning page &rarr;</Link>
      </p>
      {any && (
        <section aria-labelledby="who-went">
          <h2 id="who-went" className={styles.heading}>
            Who went
          </h2>
          {whoWent.scouts.length > 0 && (
            <p className={styles.names}>
              <span className={styles.label}>Scouts</span> {whoWent.scouts.join(', ')}
            </p>
          )}
          {whoWent.adults.length > 0 && (
            <p className={styles.names}>
              <span className={styles.label}>Adults</span> {whoWent.adults.join(', ')}
            </p>
          )}
        </section>
      )}
    </aside>
  );
}
