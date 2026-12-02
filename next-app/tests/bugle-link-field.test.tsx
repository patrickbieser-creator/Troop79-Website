import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BugleLinkField, bugleRegisterLink, BUGLE_MERGE_TAG } from '../src/app/admin/(workspace)/events/[id]/bugle-link-field';

/** Plans/Bugle-Register-Now-Links.md, decision B11 — the one place the
 *  EmailOctopus merge tag is spelled. */
describe('BugleLinkField', () => {
  // Posts decision 20: straight at /posts/<slug>/signup, not through the /events/<id> redirect.
  it('BugleLink_TargetsTheIntake_WithTheMergeTagAndThisPostsSignupPath', () => {
    const link = bugleRegisterLink('winter-camp-2027', 'https://www.troop-79.com');
    expect(link).toBe(`https://www.troop-79.com/signin/hint?for=${BUGLE_MERGE_TAG}&next=%2Fposts%2Fwinter-camp-2027%2Fsignup`);
  });

  it('BugleLink_MergeTag_IsNotUrlEncoded', () => {
    // EmailOctopus must see the literal tag to substitute it; an encoded
    // `%7B%7BEmailAddress%7D%7D` would ship to every family verbatim.
    expect(bugleRegisterLink('x', 'https://x')).toContain('for={{EmailAddress}}');
  });

  it('BugleLinkField_RendersTheLinkReadOnly_WithACopyButton', () => {
    render(<BugleLinkField slug="fall-campout-2026" />);
    const input = screen.getByLabelText('Bugle Register Now link') as HTMLInputElement;
    expect(input.readOnly).toBe(true);
    expect(input.value).toContain('/signin/hint?for={{EmailAddress}}&next=%2Fposts%2Ffall-campout-2026%2Fsignup');
    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
  });
});
