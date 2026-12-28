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

it('keeps keyboard focus in an open listbox after the focused option is removed', () => {
  const alpha = { value: 'alpha', label: 'Alpha' };
  const beta = { value: 'beta', label: 'Beta' };
  const listbox = (items: (typeof alpha)[]) => (
    <Menu
      kind="listbox"
      label="Assignee"
      items={items}
      value="alpha"
      onSelect={() => undefined}
      trigger={(props) => <button {...props}>Assignee</button>}
    />
  );
  const { rerender } = render(listbox([alpha, beta]));
  const trigger = screen.getByRole('button', { name: 'Assignee' });
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(screen.getByRole('option', { name: 'Alpha' }));

  rerender(listbox([beta]));
  const option = screen.getByRole('option', { name: 'Beta' });
  expect(document.activeElement).toBe(option);
  fireEvent.keyDown(option, { key: 'Escape' });
  expect(document.activeElement).toBe(trigger);
  expect(screen.queryByRole('listbox')).toBeNull();

  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  rerender(listbox([]));
  expect(document.activeElement).toBe(trigger);
  expect(screen.queryByRole('listbox')).toBeNull();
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
