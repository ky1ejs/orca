// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ConfirmDeleteButton } from './ConfirmDeleteButton.js';

afterEach(cleanup);

function renderButton(onConfirm = vi.fn()) {
  render(
    <ConfirmDeleteButton className="" question="Delete this project?" onConfirm={onConfirm}>
      Delete project
    </ConfirmDeleteButton>,
  );
  return onConfirm;
}

describe('ConfirmDeleteButton', () => {
  it('asks before deleting', () => {
    const onConfirm = renderButton();
    fireEvent.click(screen.getByRole('button', { name: 'Delete project' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('group', { name: 'Delete this project?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('puts focus back on the button after Cancel', () => {
    const onConfirm = renderButton();
    fireEvent.click(screen.getByRole('button', { name: 'Delete project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete project' }));
  });
});
