import { describe, it, expect } from 'vitest';
import { articleCategoryLabel } from '../src/lib/feed-logic';

/**
 * The card chip for a story. (This file held the old front-page order, orderFrontPage and pickHero; both went with the
 * featured / show_on_homepage flags on 2026-12-03. The home page's two lists are tested in home-feed-logic.test.ts.)
 */
describe('articleCategoryLabel (pure)', () => {
  it('ArticleCategoryLabel_IsTheFirstCategory_OrNewsWhenUncategorized', () => {
    const cats = [{ label: 'Fundraiser', slug: 'fundraiser', color: '#8b6914' }];
    expect(articleCategoryLabel(cats)).toBe('Fundraiser');
    expect(articleCategoryLabel([])).toBe('News');
  });
});
