/**
 * The admin error page tells an access refusal from a crash using the error's digest, because in production
 * that is all that reaches the browser (see tests/admin-refusal.test.ts).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import WorkspaceError from '../src/app/admin/(workspace)/error';
import { adminRefusal } from '../src/lib/admin-refusal';

const PROD_MESSAGE = 'An error occurred in the Server Components render.';

afterEach(cleanup);

describe('admin workspace error page', () => {
  it('names a production refusal as "You can’t open this page"', () => {
    const digest = adminRefusal('This action requires: Manage Secret Santa.').digest;
    render(<WorkspaceError error={Object.assign(new Error(PROD_MESSAGE), { digest })} reset={() => {}} />);
    expect(screen.getByRole('heading', { name: 'You can’t open this page' })).toBeTruthy();
  });

  it('shows which right the page needs', () => {
    const digest = adminRefusal('This action requires: Manage Secret Santa.').digest;
    render(<WorkspaceError error={Object.assign(new Error(PROD_MESSAGE), { digest })} reset={() => {}} />);
    expect(screen.getByText('This action requires: Manage Secret Santa.')).toBeTruthy();
  });

  it('keeps the generic message for a real failure', () => {
    render(<WorkspaceError error={Object.assign(new Error(PROD_MESSAGE), { digest: '2938471' })} reset={() => {}} />);
    expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeTruthy();
  });
});
