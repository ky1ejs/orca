// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Menu } from './Menu.js';

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('places destructive actions last and leaves disabled actions inactive', () => {
  const onSelect = vi.fn();
  render(
    <Menu
      label="Actions"
      trigger={(props) => <button {...props}>Actions</button>}
      items={[
        { value: 'delete', label: 'Delete', destructive: true },
        { value: 'edit', label: 'Edit', disabled: true },
      ]}
      onSelect={onSelect}
    />,
  );

  const trigger = screen.getByRole('button', { name: 'Actions' });
  fireEvent.click(trigger);
  const menu = screen.getByRole('menu');
  const [edit, remove] = within(menu).getAllByRole('menuitem');
  expect(edit.textContent).toBe('Edit');
  expect(edit.getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(edit);
  fireEvent.click(edit);
  expect(onSelect).not.toHaveBeenCalled();
  expect(remove.textContent).toBe('Delete');
  fireEvent.click(remove);
  expect(onSelect).toHaveBeenCalledWith('delete');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});
