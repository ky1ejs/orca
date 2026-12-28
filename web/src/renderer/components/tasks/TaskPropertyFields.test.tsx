// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

it('keeps the labels menu open for multiple selections and shows labels as chips', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <LabelPicker
      workspaceId="ws1"
      selectedLabelIds={['bug']}
      selectedLabels={[{ id: 'bug', name: 'Bug', color: '#f00' }]}
      onChange={onChange}
    />,
  );
  const trigger = screen.getByRole('button', { name: 'Labels' });
  expect(trigger.textContent).toContain('Bug');
  await user.click(trigger);
  expect(screen.getByRole('menuitemcheckbox', { name: /Bug/ }).getAttribute('aria-checked')).toBe(
    'true',
  );
  await user.click(screen.getByRole('menuitemcheckbox', { name: /Urgent/ }));
  expect(onChange).toHaveBeenCalledWith(['bug', 'urgent']);
  expect(screen.getByRole('menu')).toBeTruthy();
  await user.click(screen.getByRole('menuitemcheckbox', { name: /Bug/ }));
  expect(onChange).toHaveBeenLastCalledWith([]);
  expect(screen.getByRole('menu')).toBeTruthy();
  fireEvent.keyDown(document.activeElement ?? trigger, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
});

it('uses an action prompt when the labels field is empty', () => {
  render(
    <LabelPicker workspaceId="ws1" selectedLabelIds={[]} selectedLabels={[]} onChange={vi.fn()} />,
  );
  expect(screen.getByRole('button', { name: 'Labels' }).textContent).toContain('Add labels');
});
