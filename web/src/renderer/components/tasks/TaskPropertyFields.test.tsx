// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import userEvent from '@testing-library/user-event';
import { TaskPriority, TaskStatus } from '../../graphql/__generated__/generated.js';
import { StatusChip } from './StatusChip.js';
import { PriorityChip } from './PriorityChip.js';
import { AssigneeChip } from './AssigneeChip.js';
import { ProjectChip } from './ProjectChip.js';
import { LabelPicker } from '../labels/LabelPicker.js';

vi.mock('../../hooks/useGraphQL.js', () => ({
  useLabels: () => ({
    data: {
      labels: [
        { id: 'bug', name: 'Bug', color: '#f00' },
        { id: 'urgent', name: 'Urgent', color: '#f80' },
        { id: 'design', name: 'Design', color: '#1ba' },
      ],
    },
  }),
}));

afterEach(() => cleanup());

it('shows the selected status and priority and saves the chosen value', async () => {
  const user = userEvent.setup();
  const onStatusChange = vi.fn();
  const onPriorityChange = vi.fn();
  render(
    <>
      <StatusChip status={TaskStatus.Todo} onChange={onStatusChange} />
      <PriorityChip priority={TaskPriority.None} onChange={onPriorityChange} />
    </>,
  );

  const status = screen.getByRole('button', { name: 'Change status' });
  expect(status.className).toContain('h-10');
  await user.click(status);
  expect(screen.getByTestId('status-option-TODO').querySelector('svg.lucide-check')).toBeTruthy();
  await user.click(screen.getByRole('menuitem', { name: /In Progress/ }));
  expect(onStatusChange).toHaveBeenCalledWith(TaskStatus.InProgress);
  expect(screen.queryByRole('menu')).toBeNull();

  const priority = screen.getByRole('button', { name: 'Change priority' });
  expect(priority.textContent).toContain('Set priority');
  await user.click(priority);
  expect(screen.getByTestId('priority-option-NONE').querySelector('svg.lucide-check')).toBeTruthy();
  await user.click(screen.getByRole('menuitem', { name: /High/ }));
  expect(onPriorityChange).toHaveBeenCalledWith(TaskPriority.High);
  expect(screen.queryByRole('menu')).toBeNull();
});

it('provides an actionable empty assignee field and keyboard menu navigation', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <AssigneeChip
      assignee={null}
      members={[{ user: { id: 'u1', name: 'Ada Lovelace' } }]}
      onChange={onChange}
    />,
  );
  const trigger = screen.getByRole('button', { name: 'Change assignee' });
  expect(trigger.textContent).toContain('Assign someone');
  trigger.focus();
  await user.keyboard('{Enter}');
  expect(
    screen.getByTestId('assignee-option-unassigned').querySelector('svg.lucide-check'),
  ).toBeTruthy();
  await user.keyboard('{ArrowDown}');
  await user.keyboard('{Enter}');
  expect(onChange).toHaveBeenCalledWith('u1');
  expect(screen.queryByRole('menu')).toBeNull();
});

it('shows the current project and saves a project selection', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <ProjectChip
      projectId="project-1"
      projects={[
        { id: 'project-1', name: 'Checkout' },
        { id: 'project-2', name: 'Website' },
      ]}
      onChange={onChange}
    />,
  );
  await user.click(screen.getByRole('button', { name: 'Change project' }));
  expect(
    screen.getByTestId('project-option-project-1').querySelector('svg.lucide-check'),
  ).toBeTruthy();
  await user.click(screen.getByTestId('project-option-project-2'));
  expect(onChange).toHaveBeenCalledWith('project-2');
  expect(screen.queryByRole('menu')).toBeNull();
});

function pendingSave() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((succeed, fail) => {
    resolve = succeed;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const bug = { id: 'bug', name: 'Bug', color: '#f00' };

it('keeps the menu open and accumulates label changes while a save is pending', async () => {
  const user = userEvent.setup();
  const firstSave = pendingSave();
  const lastSave = pendingSave();
  const onChange = vi
    .fn()
    .mockReturnValueOnce(firstSave.promise)
    .mockReturnValueOnce(lastSave.promise);
  const { rerender } = render(
    <LabelPicker workspaceId="ws1" selectedLabels={[bug]} onChange={onChange} />,
  );
  const trigger = screen.getByRole('button', { name: 'Labels' });
  expect(trigger).toHaveAccessibleDescription('Bug');
  await user.click(trigger);
  const option = (name: string) => screen.getByRole('menuitemcheckbox', { name });
  expect(option('Bug')).toHaveAttribute('aria-checked', 'true');
  await user.click(option('Urgent'));
  await user.click(option('Design'));
  expect(onChange.mock.calls).toEqual([[['bug', 'urgent']]]);
  expect(option('Urgent')).toHaveAttribute('aria-checked', 'true');
  expect(option('Design')).toHaveAttribute('aria-checked', 'true');
  expect(trigger).toHaveTextContent('Design');

  await act(() => firstSave.resolve());
  expect(onChange.mock.calls).toEqual([[['bug', 'urgent']], [['bug', 'urgent', 'design']]]);
  rerender(
    <LabelPicker
      workspaceId="ws1"
      selectedLabels={[bug, { id: 'urgent', name: 'Urgent', color: '#f80' }]}
      onChange={onChange}
    />,
  );
  expect(option('Design')).toHaveAttribute('aria-checked', 'true');

  fireEvent.keyDown(document.activeElement ?? trigger, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  rerender(
    <LabelPicker
      workspaceId="ws1"
      selectedLabels={[
        bug,
        { id: 'urgent', name: 'Urgent', color: '#f80' },
        { id: 'design', name: 'Design', color: '#1ba' },
      ]}
      onChange={onChange}
    />,
  );
  await act(() => lastSave.resolve());
  expect(trigger).toHaveAccessibleDescription('Bug, Urgent, Design');
});

it('returns to the saved labels and reports a failed save', async () => {
  const user = userEvent.setup();
  const save = pendingSave();
  const onChange = vi.fn().mockReturnValue(save.promise);
  render(<LabelPicker workspaceId="ws1" selectedLabels={[bug]} onChange={onChange} />);
  const trigger = screen.getByRole('button', { name: 'Labels' });
  await user.click(trigger);
  const option = screen.getByRole('menuitemcheckbox', { name: 'Bug' });
  await user.click(option);
  expect(option).toHaveAttribute('aria-checked', 'false');
  expect(onChange).toHaveBeenCalledWith([]);

  await act(() => save.reject(new Error('Save failed')));
  expect(option).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByRole('menu')).toContainElement(screen.getByRole('alert'));
  expect(screen.getByRole('alert')).toHaveTextContent('Could not save labels');

  fireEvent.keyDown(document.activeElement ?? trigger, { key: 'Escape' });
  expect(trigger).toHaveAccessibleDescription('Bug Could not save labels. Try again.');
  expect(screen.getByRole('alert')).toHaveTextContent('Could not save labels');
});

it('uses an action prompt when the labels field is empty', () => {
  render(<LabelPicker workspaceId="ws1" selectedLabels={[]} onChange={vi.fn()} />);
  expect(screen.getByRole('button', { name: 'Labels' })).toHaveAccessibleDescription('Add labels');
});
