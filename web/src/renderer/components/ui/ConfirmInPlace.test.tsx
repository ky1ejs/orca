// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ConfirmInPlace } from './ConfirmInPlace.js';

afterEach(cleanup);

function renderButton(onConfirm = vi.fn()) {
  render(
    <ConfirmInPlace question="Delete this project?" onConfirm={onConfirm}>
      Delete project
    </ConfirmInPlace>,
  );
  render(<input aria-label="Other field" />);
  return onConfirm;
}

describe('ConfirmInPlace', () => {
  it('asks before deleting', async () => {
    const onConfirm = renderButton();
    fireEvent.click(screen.getByRole('button', { name: 'Delete project' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('group', { name: 'Delete this project?' })).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete' })));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('puts focus back on the button after Cancel', () => {
    const onConfirm = renderButton();
    fireEvent.click(screen.getByRole('button', { name: 'Delete project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete project' }));
  });

  it('prevents repeat submission and keeps the actions available after a rejection', async () => {
    let reject!: (error: Error) => void;
    const response = new Promise<void>((_, fail) => {
      reject = fail;
    });
    const onConfirm = renderButton(
      vi.fn().mockReturnValueOnce(response).mockResolvedValueOnce(undefined),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    const pending = screen.getByRole<HTMLButtonElement>('button', { name: 'Deleting…' });
    expect(pending.getAttribute('aria-busy')).toBe('true');
    expect(pending.disabled).toBe(true);
    fireEvent.click(pending);
    expect(onConfirm).toHaveBeenCalledOnce();

    await act(async () => reject(new Error('service unavailable')));
    expect(screen.getByRole('alert').textContent).toContain('Try again');
    const confirm = screen.getByRole('button', { name: 'Delete' });
    expect(document.activeElement).toBe(confirm);
    await act(async () => fireEvent.click(confirm));
    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete project' }));
  });

  it.each([false, true])(
    'leaves another control focused when the request settles (rejects: %s)',
    async (rejects) => {
      const response = Promise.withResolvers<void>();
      renderButton(vi.fn().mockReturnValue(response.promise));
      fireEvent.click(screen.getByRole('button', { name: 'Delete project' }));
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      const field = screen.getByRole('textbox', { name: 'Other field' });
      field.focus();
      await act(async () => {
        if (rejects) response.reject(new Error('service unavailable'));
        else response.resolve();
      });
      expect(document.activeElement).toBe(field);
    },
  );
});
