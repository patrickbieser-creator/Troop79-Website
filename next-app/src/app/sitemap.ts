import type { MetadataRoute } from 'next';
import { createAdminClient } from '@/lib/supabase/server';
import { fetchAllRows } from '@/lib/supabase/paginate';
import { siteUrl } from '@/lib/site-url';
import { centralToday } from '@/lib/dates';
import { buildSitemap, loadSeoSettings, resolveSeo, seoFlagOn, type SitemapInput } from '@/lib/seo';

/**
 * /sitemap.xml — generated from live content (Patrick, 2026-08-22).
 *
 * Next's file convention: this module IS the route. What goes in it is decided
 * by lib/seo.ts's buildSitemap(), which is pure and tested — this file only
 * fetches rows. In particular the PII rule lives there, not here: individual
 * scout pages are advertised only when a leader turns on the setting in
 * Lookups & Admin, and NEVER_SITEMAPPED paths cannot be added at all.
 *
 * force-dynamic for the same reason /advancement carries it:
 * with no Dynamic API in the module Next would prerender it once at build and
 * a new article or event would be missing from the sitemap until the next
 * deploy — the exact failure this feature exists to prevent. Revalidation is
 * cheap: it is a handful of indexed reads.
 *
 * Reads paginate through fetchAllRows(). articles and calendar_entries are
 * both past PostgREST's 1000-row default cap territory as history grows, and
 * a silently truncated sitemap is invisible — it just quietly stops listing
 * the older half of the site.
 */
export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = siteUrl();
  const supabase = createAdminClient();

  const [settings, events, categories, meritBadges, ranks, scouts] = await Promise.all([
    loadSeoSettings(supabase),
    // Every PUBLISHED post with a public page: events (on the calendar or not) and stories, but not an archived story
    // (its page is the archive's, as the old articles_public view had it), nor one past its auto-archive day.
    fetchAllRows<{ slug: string; updated_at: string | null }>((from, to) =>
      supabase
        .from('calendar_entries')
        .select('slug, updated_at')
        .eq('status', 'published')
        .or(`is_dated.eq.true,and(archived_at.is.null,or(auto_archive_at.is.null,auto_archive_at.gt.${centralToday()}))`)
        .order('id')
        .range(from, to)
    ),
    fetchAllRows<{ slug: string }>((from, to) =>
      supabase.from('calendar_categories').select('slug').order('slug').range(from, to)
    ),
    fetchAllRows<{ id: string }>((from, to) => supabase.from('merit_badges').select('id').order('id').range(from, to)),
    fetchAllRows<{ id: string }>((from, to) => supabase.from('ranks').select('id').order('id').range(from, to)),
    fetchAllRows<{ id: string }>((from, to) =>
      supabase.from('scouts').select('id').eq('active', true).order('id').range(from, to)
    )
  ]);

  const input: SitemapInput = {
    origin,
    events: events ?? [],
    categories: (categories ?? []).filter((c) => !!c.slug),
    meritBadges: meritBadges ?? [],
    libraryRanks: (ranks ?? []).map((r) => ({ path: `/library/rank/${r.id}` })),
    indexScoutPages: seoFlagOn(resolveSeo(settings, 'seo.index_scout_pages')),
    scouts: scouts ?? []
  };

  return buildSitemap(input).map((e) => ({
    url: e.url,
    lastModified: e.lastModified ? new Date(e.lastModified) : undefined,
    changeFrequency: e.changeFrequency,
    priority: e.priority
  }));
}
