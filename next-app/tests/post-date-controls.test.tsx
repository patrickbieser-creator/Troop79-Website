import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const push = vi.fn();
const addPostDate = vi.fn();
const removePostDate = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock('../src/app/admin/(workspace)/posts/actions', () => ({
  addPostDate: (...a: unknown[]) => addPostDate(...a),
  removePostDate: (...a: unknown[]) => removePostDate(...a)
}));

import { AddDateButton, RemoveDateButton } from '../src/app/admin/(workspace)/posts/post-date-controls';

/** Posts Phase 4b: Add a date opens the dated post in the workbench; Remove the date opens the story editor. A refusal
 *  stays in the dialog, in the server's words. jsdom has no <dialog>.showModal, so it is stubbed. */
beforeEach(() => {
  push.mockReset();
  addPostDate.mockReset();
  removePostDate.mockReset();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

describe('Add a date', () => {
  it('Leader_AddsADate_AndLandsInTheWorkbench', async () => {
    addPostDate.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<AddDateButton postId={41} unsaved={false} />);
    await user.click(screen.getByRole('button', { name: 'Add a date…' }));
    await user.click(screen.getByRole('button', { name: 'Add the date' }));
    expect([addPostDate.mock.calls[0]?.[0], push.mock.calls[0]?.[0]]).toEqual([41, '/admin/calendar/41']);
  });

  it('Leader_SeesWhy_WhenTheDateIsRefused', async () => {
    addPostDate.mockResolvedValue({ ok: false, error: 'Pick the date.' });
    const user = userEvent.setup();
    render(<AddDateButton postId={41} unsaved={false} />);
    await user.click(screen.getByRole('button', { name: 'Add a date…' }));
    await user.click(screen.getByRole('button', { name: 'Add the date' }));
    expect([(await screen.findByRole('alert')).textContent, push.mock.calls.length]).toEqual(['Pick the date.', 0]);
  });

  it('Leader_MustSaveTheStoryFirst_WhenItHasUnsavedChanges', async () => {
    const user = userEvent.setup();
    render(<AddDateButton postId={41} unsaved />);
    await user.click(screen.getByRole('button', { name: 'Add a date…' }));
    expect((screen.getByRole('button', { name: 'Add the date' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Remove the date', () => {
  it('Leader_RemovesTheDate_AndLandsInTheStoryEditor', async () => {
    removePostDate.mockResolvedValue({ ok: true });
    const user = userEvent.setup();
    render(<RemoveDateButton postId={41} />);
    await user.click(screen.getByRole('button', { name: 'Remove the date…' }));
    await user.click(screen.getByRole('button', { name: 'Remove the date' }));
    expect(push.mock.calls[0]?.[0]).toBe('/admin/news/articles/41');
  });

  it('Leader_SeesWhatDependsOnTheDate_WhenRemovingIsRefused', async () => {
    removePostDate.mockResolvedValue({ ok: false, error: 'This post still has a signup, so it needs its date.' });
    const user = userEvent.setup();
    render(<RemoveDateButton postId={41} />);
    await user.click(screen.getByRole('button', { name: 'Remove the date…' }));
    await user.click(screen.getByRole('button', { name: 'Remove the date' }));
    expect((await screen.findByRole('alert')).textContent).toBe('This post still has a signup, so it needs its date.');
  });
});
