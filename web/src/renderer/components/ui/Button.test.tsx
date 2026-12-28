// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Button } from './Button.js';

afterEach(cleanup);

it('renders a non-submitting native button and prevents activation while busy', () => {
  const onClick = vi.fn();
  const { rerender } = render(<Button onClick={onClick}>Start loop</Button>);
  const button = screen.getByRole('button', { name: 'Start loop' });
  expect(button.getAttribute('type')).toBe('button');
  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledOnce();

  rerender(
    <Button onClick={onClick} busy busyLabel="Starting…">
      Start loop
    </Button>,
  );
  const busy = screen.getByRole('button', { name: 'Starting…' });
  expect(busy.getAttribute('aria-busy')).toBe('true');
  expect(busy.hasAttribute('disabled')).toBe(true);
  fireEvent.click(busy);
  expect(onClick).toHaveBeenCalledOnce();
});
