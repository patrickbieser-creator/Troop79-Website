/**
 * The Past seasons tab of /admin/secret-santa: a closed exchange, view only. Who gave to whom and what each
 * recipient asked for. Opening it leaves an audit row (lib/secret-santa loadPastSeason); nothing here can change it.
 */
import { FormSection } from '../../_components/form-panel';
import { Badge } from '../_components/badge';
import { TabStrip } from '../_components/tab-strip';
import type { PastSeason } from '@/lib/secret-santa';
import { budgetLabel, type Exchange } from '@/lib/secret-santa-shared';
import { fmtDate } from '@/lib/format-date';
import styles from './secret-santa.module.css';

export function PastSeasonView({ seasons, season }: { seasons: Exchange[]; season: PastSeason | null }) {
  if (!season) {
    return <p className={styles.lede}>No season has closed yet. When you close one, its matches are kept here to look back on.</p>;
  }
  const e = season.exchange;
  return (
    <>
      {seasons.length > 1 && (
        <TabStrip
          ariaLabel="Seasons"
          activeKey={String(e.id)}
          items={seasons.map((s) => ({ key: String(s.id), label: s.name, href: `/admin/secret-santa?tab=past&season=${s.id}` }))}
        />
      )}
      <FormSection num={1} title={e.name}>
        <p className={styles.lede}>
          {season.party ? `${season.party.title}, ${fmtDate(season.party.date)}. ` : ''}
          <strong>{season.matches.length}</strong> {season.matches.length === 1 ? 'scout' : 'scouts'} took part. Gift budget {budgetLabel(e)}. View only.
        </p>
        {season.matches.length > 0 ? (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Scout</th>
                  <th>Gave to</th>
                  <th>Their wishlist</th>
                  <th>Please avoid</th>
                </tr>
              </thead>
              <tbody>
                {season.matches.map((m) => (
                  <tr key={m.giver.personId} className={m.giverDropped ? styles.out : undefined}>
                    <td>{m.giver.name}</td><td>{m.recipient.name}{m.giverDropped && <> <Badge variant="muted">Giver dropped out: backup gift</Badge></>}</td>
                    <td className={styles.wish}>{m.wishlist}</td>
                    <td className={styles.wish}>{m.avoid}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={styles.hint}>This season closed without a draw.</p>
        )}
      </FormSection>
    </>
  );
}
