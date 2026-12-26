// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { WorktreeListView } from './WorktreeListView.js';

const worktree = (taskId: string) => ({
  task_id: taskId,
  repo_path: '/repo',
  worktree_path: `/worktrees/${taskId}`,
  branch_name: `branch-${taskId}`,
  safety: { dirty: false, unpushedCommits: false, branchMerged: false, prMerged: false },
  created_at: null,
});
const task = (id: string, title: string, isBlocked: boolean) => ({
  id,
  displayId: id.toUpperCase(),
  title,
  isBlocked,
});

vi.mock('../../platform/usePlatform.js', () => ({
  usePlatform: () => ({ kind: 'electron', orca: {} }),
}));
vi.mock('../../hooks/useWorktreeList.js', () => ({
  useWorktreeList: () => ({
    worktrees: ['t1', 't2', 't3'].map(worktree),
    loading: false,
    removeWorktree: vi.fn(),
    refetch: vi.fn(),
  }),
}));
vi.mock('../../hooks/useHasVscode.js', () => ({ useHasVscode: () => false }));
vi.mock('../../navigation/context.js', () => ({ useNavigation: () => ({ navigate: vi.fn() }) }));
vi.mock('../../workspace/workspace-data-context.js', () => ({
  useWorkspaceData: () => ({
    projects: [
      {
        id: 'p1',
        name: 'Checkout',
        tasks: [task('t1', 'Held up', true), task('t2', 'Free to go', false)],
      },
    ],
    inboxTasks: [task('t3', 'Held up in the inbox', true)],
  }),
}));

afterEach(cleanup);

describe('WorktreeListView', () => {
  it('marks the worktrees whose task is blocked', () => {
    render(<WorktreeListView />);

    const row = (name: string) => screen.getByRole('button', { name: new RegExp(name) });
    expect(row('T1.*Held up')).toHaveTextContent('Blocked');
    expect(row('T2.*Free to go')).not.toHaveTextContent('Blocked');
    expect(row('T3.*Held up in the inbox')).toHaveTextContent('Blocked');
  });
});
