import { notFound, redirect } from 'next/navigation';
import { createAdminClient } from '@/lib/supabase/server';
import { requireCapability } from '@/lib/require-capability';
import type { Media } from '@/lib/supabase/types';
import { ArticleEditor, type CategoryOption } from './article-editor';
import { NEWS_POST_COLUMNS, articleFromPost, newsPosts, type NewsPostRow } from '@/lib/news-posts';
import { loadPostIdForOldArticle } from '@/lib/post-lookup';

export default async function ArticleEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Was reading the leader cookie directly, which bounced an identity actor
  // to /admin/login even when they held news.write (Phase C, 2026-08-16).
  const session = await requireCapability('news.write');

  const supabase = createAdminClient();
  // The ONE taxonomy (2026-08-21): news picks from Calendar Categories.
  const { data: cats } = await supabase
    .from('calendar_categories')
    .select('label, color')
    .order('sort_order', { ascending: true });
  const allCategories = (cats ?? []) as CategoryOption[];

  if (id === 'new') {
    return (
      <ArticleEditor
        article={null}
        selectedCategories={[]}
        heroMedia={null}
        allCategories={allCategories}
        sessionName={session.label}
      canAddDate={session.capabilities.has('calendar.write')}
      />
    );
  }

  const articleId = Number(id);
  if (!Number.isFinite(articleId)) notFound();

  // Posts Phase 3: a story is an undated post. An old article id (from a bookmark) goes to the post it became.
  const { data: article, error } = await newsPosts(supabase, `${NEWS_POST_COLUMNS}, hero_media:hero_media_id(*)`)
    .eq('id', articleId)
    .maybeSingle();
  if (error) notFound();
  if (!article) {
    const moved = await loadPostIdForOldArticle(articleId);
    if (moved && moved !== articleId) redirect(`/admin/news/articles/${moved}`);
    notFound();
  }

  const row = article as unknown as NewsPostRow & { hero_media: Media | null };
  const selectedCategories = [row.category];

  return (
    <ArticleEditor
      article={articleFromPost(row)}
      selectedCategories={selectedCategories}
      heroMedia={row.hero_media}
      allCategories={allCategories}
      sessionName={session.label}
      canAddDate={session.capabilities.has('calendar.write')}
    />
  );
}
