// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Field } from './Field.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(['saving', 'disabled'] as const)('closes a select that becomes %s', (flag) => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const onChange = vi.fn();
  const field = (unavailable: boolean) => (
    <Field
      type="select"
      label="Status"
      value="pending"
      onChange={onChange}
      {...{ [flag]: unavailable }}
      options={[
        { value: 'pending', label: 'Pending' },
        { value: 'done', label: 'Done' },
      ]}
    />
  );
  const { rerender } = render(field(false));
  const trigger = screen.getByRole('button', { name: 'Status' });
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  const done = screen.getByRole('option', { name: 'Done' });
  fireEvent.keyDown(document.activeElement!, { key: 'End' });
  expect(document.activeElement).toBe(done);
  rerender(field(true));
  expect(trigger.hasAttribute('disabled')).toBe(true);
  expect(screen.queryByRole('listbox')).toBeNull();
  fireEvent.click(done);
  expect(onChange).not.toHaveBeenCalled();
  rerender(field(false));
  expect(screen.queryByRole('listbox')).toBeNull();
});

it('reports text edits and links a validation error to the field', () => {
  const onChange = vi.fn();
  render(<Field label="Branch" value="" error="Enter a branch name" onChange={onChange} />);
  const field = screen.getByRole('textbox', { name: 'Branch' });
  expect(field.getAttribute('aria-invalid')).toBe('true');
  expect(document.getElementById(field.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
    'Enter a branch name',
  );
  fireEvent.change(field, { target: { value: 'feature/gallery' } });
  expect(onChange).toHaveBeenCalledWith('feature/gallery');
});
