import { describe, it, expect } from 'vitest';
import { postsListUrlFromCalendar, postsListUrlFromNews } from '../src/lib/posts-list-url';
import { postStage, postTab } from '../src/lib/post-stage';

/**
 * Posts Phase 4a (Plans/Completed/Posts.md): one Posts list replaces Admin › Calendar and Admin › News. The old list addresses
 * forward with their meaning kept, and every post carries a stage and belongs to exactly one tab.
 */
describe('old list addresses → the Posts list', () => {
  it('Leader_LandsOnPostsUpcoming_WhenOpeningTheCalendar', () => {
    expect(postsListUrlFromCalendar({})).toBe('/admin/posts?tab=upcoming');
  });

  it('Leader_LandsOnPostsPast_WhenOpeningCalendarTabPast', () => {
    expect(postsListUrlFromCalendar({ tab: 'past', past: 'all' })).toBe('/admin/posts?tab=past');
  });

  it('Leader_KeepsSearchCategoryAndNew_WhenTheCalendarRedirects', () => {
    expect(postsListUrlFromCalendar({ q: 'camp', category: 'High Adventure', new: '1' })).toBe(
      '/admin/posts?tab=upcoming&q=camp&category=High+Adventure&new=1'
    );
  });

  it('Leader_LandsOnPostsNews_WhenOpeningNews', () => {
    expect(postsListUrlFromNews({})).toBe('/admin/posts?tab=news');
  });

  it('Leader_LandsOnPostsProposed_WhenOpeningNewsStatusPending', () => {
    expect(postsListUrlFromNews({ status: 'pending' })).toBe('/admin/posts?tab=proposed');
  });

  it('Leader_LandsOnPostsDrafts_WhenOpeningNewsStatusDraft', () => {
    expect(postsListUrlFromNews({ status: 'draft', q: 'wreath' })).toBe('/admin/posts?tab=drafts&q=wreath');
  });

  it('Leader_LandsOnPostsArchived_WhenOpeningNewsArchived', () => {
    expect(postsListUrlFromNews({ archived: '1' })).toBe('/admin/posts?tab=archived');
  });
});

const TODAY = '2026-12-01';
const base = { isDated: true, status: 'published' as const, archivedAt: null, entryDate: '2026-12-20', endDate: null, signupOpen: false };

describe('post stage and tab', () => {
  it('APublishedStory_IsNews', () => {
    expect(postStage({ ...base, isDated: false, entryDate: '2026-11-01' }, TODAY)).toEqual({ key: 'news', label: 'News' });
  });

  it('AProposal_IsProposed_OnTheProposedTab', () => {
    const p = { ...base, isDated: false, status: 'pending' as const };
    expect([postStage(p, TODAY).label, postTab(p, TODAY)]).toEqual(['Proposed', 'proposed']);
  });

  it('ADatedDraft_IsADraft_OnTheDraftsTab', () => {
    const p = { ...base, status: 'draft' as const };
    expect([postStage(p, TODAY).label, postTab(p, TODAY)]).toEqual(['Draft', 'drafts']);
  });

  it('AFuturePostWithAnOpenSignup_IsSignupsOpen', () => {
    expect(postStage({ ...base, signupOpen: true }, TODAY).label).toBe('Signups open');
  });

  it('AFuturePostWithoutAnOpenSignup_IsUpcoming', () => {
    expect([postStage(base, TODAY).label, postTab(base, TODAY)]).toEqual(['Upcoming', 'upcoming']);
  });

  it('AMultiDayPostUnderway_IsHappening_AndStillUpcoming', () => {
    const p = { ...base, entryDate: '2026-11-29', endDate: '2026-12-02' };
    expect([postStage(p, TODAY).label, postTab(p, TODAY)]).toEqual(['Happening', 'upcoming']);
  });

  it('APostWhoseLastDayHasPassed_IsPast', () => {
    const p = { ...base, entryDate: '2026-11-20' };
    expect([postStage(p, TODAY).label, postTab(p, TODAY)]).toEqual(['Past', 'past']);
  });

  it('AnArchivedPost_IsArchived_WhateverItsStatus', () => {
    const p = { ...base, status: 'draft' as const, archivedAt: '2026-11-30T12:00:00Z' };
    expect([postStage(p, TODAY).label, postTab(p, TODAY)]).toEqual(['Archived', 'archived']);
  });
});
