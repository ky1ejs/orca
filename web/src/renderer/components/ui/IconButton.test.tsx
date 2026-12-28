// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { IconButton } from './IconButton.js';

afterEach(cleanup);

it('uses its label for both the accessible name and tooltip', () => {
  const onClick = vi.fn();
  render(<IconButton label="Download" icon={<svg />} onClick={onClick} />);
  const button = screen.getByRole('button', { name: 'Download' });
  expect(button.getAttribute('title')).toBe('Download');
  expect(button.querySelector('svg')?.parentElement?.getAttribute('aria-hidden')).toBe('true');
  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledOnce();
});
