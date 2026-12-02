import { createAdminClient } from '@/lib/supabase/server';
import { loadPromotedEntries } from '@/lib/home-feed';
import { publicNews } from '@/lib/news-posts';
import { centralToday } from '@/lib/dates';
import { fmtDate } from '@/lib/format-date';
import type { FrontPageItem } from './front-page-order';

/**
 * The front-page panel's data: everything currently featured (articles +
 * promoted events) in featured_order, plus the candidates a leader can add —
 * the newest published articles and every in-window promoted event.
 *
 * Moved out of the News list page (Posts Phase 4a) so the Posts list renders
 * the same FrontPageOrder panel from the same read.
 */
type FrontPageCandidate = FrontPageItem & { featured: boolean; order: number | null };

export async function loadFrontPage(): Promise<{ ordered: FrontPageItem[]; available: FrontPageItem[] }> {
  const supabase = createAdminClient();
  const [{ data: arts }, promoted] = await Promise.all([
    publicNews(supabase, 'id, title, featured, featured_order, published_at', centralToday())
      .order('published_at', { ascending: false })
      .limit(40),
    loadPromotedEntries()
  ]);
  const articleItems: FrontPageCandidate[] = ((arts ?? []) as {
    id: number;
    title: string;
    featured: boolean;
    featured_order: number | null;
  }[]).map((a) => ({
    key: `a${a.id}`,
    kind: 'article' as const,
    id: a.id,
    label: `${a.title} · news`,
    featured: a.featured,
    order: a.featured_order
  }));
  const eventItems: FrontPageCandidate[] = promoted.map((e) => ({
    key: `e${e.id}`,
    kind: 'event' as const,
    id: e.id,
    label: `${e.title} · event ${fmtDate(e.entry_date)}`,
    featured: e.featured,
    order: e.featured_order ?? null
  }));
  const all = [...articleItems, ...eventItems];
  const strip = (c: FrontPageCandidate): FrontPageItem => ({ key: c.key, kind: c.kind, id: c.id, label: c.label });
  const ordered = all
    .filter((i) => i.featured)
    .sort((x, y) => (x.order ?? 9999) - (y.order ?? 9999))
    .map(strip);
  const available = all.filter((i) => !i.featured).map(strip);
  return { ordered, available };
}
