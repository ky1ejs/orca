// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Field } from './Field.js';

afterEach(cleanup);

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
