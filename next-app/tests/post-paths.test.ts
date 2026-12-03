import { describe, it, expect } from 'vitest';
import { postPath, postSignupPath, withQuery } from '../src/lib/post-paths';

/** Posts Phase 2: every link to a post is /posts/<slug> (Plans/Completed/Posts.md decision 1). */
describe('post paths', () => {
  it('PostPath_IsUnderPosts', () => {
    expect(postPath('winter-camp-2027')).toBe('/posts/winter-camp-2027');
  });

  it('PostSignupPath_AddsSignup', () => {
    expect(postSignupPath('winter-camp-2027')).toBe('/posts/winter-camp-2027/signup');
  });

  it('WithQuery_KeepsEveryParameter_IncludingRepeatsAndEmptyValues', () => {
    expect(withQuery('/posts/x/signup', { household: '', saved: '1', tag: ['a', 'b'], gone: undefined })).toBe(
      '/posts/x/signup?household=&saved=1&tag=a&tag=b'
    );
  });

  it('WithQuery_LeavesThePathAlone_WhenThereIsNoQuery', () => {
    expect(withQuery('/posts/x', {})).toBe('/posts/x');
  });
});
