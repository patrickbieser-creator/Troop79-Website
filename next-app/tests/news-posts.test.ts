import { describe, it, expect } from 'vitest';
import { articleFromPost, newsCategory, type NewsPostRow } from '../src/lib/news-posts';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/** Posts Phase 3: a news story is an undated post, shown through the old Article view model. */
const row: NewsPostRow = {
  id: 301,
  slug: 'bwca',
  title: 'BWCA',
  category: 'Scout News',
  description: 'Short version',
  details_md: '## The trip',
  hero_media_id: 9,
  show_hero: false,
  status: 'published',
  author_name: 'Pat B.',
  author_role: 'leader',
  published_at: '2026-08-01T12:00:00Z',
  featured: true,
  featured_order: 2,
  archived_at: null,
  archived_by: null,
  auto_archive_at: null,
  created_at: '2026-07-30T12:00:00Z',
  updated_at: '2026-08-01T12:00:00Z'
};

describe('news post ↔ article view model', () => {
  it('APost_MapsBodyAndExcerpt_FromItsStoryColumns', () => {
    const a = articleFromPost(row);
    expect([a.body, a.excerpt, a.type, a.show_hero, a.featured_order]).toEqual(['## The trip', 'Short version', 'news', false, 2]);
  });

  it('APostInTheRecognitionCategory_IsARecognitionStory', () => {
    expect(articleFromPost({ ...row, category: 'Ceremony / Recognition' }).type).toBe('recognition');
  });

  it('APostWithNoBody_HasAnEmptyBody_NotNull', () => {
    expect(articleFromPost({ ...row, details_md: null }).body).toBe('');
  });

  it('OneCategoryPerPost_TakesTheFirstChosen_OrScoutNews', () => {
    expect([newsCategory(['Fundraiser', 'Community']), newsCategory([])]).toEqual(['Fundraiser', 'Scout News']);
  });
});

describe('nothing reads or writes the article tables any more', () => {
  const SRC = join(__dirname, '..', 'src');
  const TOUCH = /\.from\(\s*['"`](articles|article_categories|articles_public|articles_archived)['"`]\s*\)|article_categories\(/;
  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.(ts|tsx)$/.test(name)) out.push(p);
    }
    return out;
  }

  it('NoSourceFile_TouchesArticlesOrTheirCategories', () => {
    const found = walk(SRC)
      .filter((f) => TOUCH.test(readFileSync(f, 'utf8')))
      .map((f) => relative(SRC, f).replace(/\\/g, '/'));
    expect(found).toEqual([]);
  });
});
