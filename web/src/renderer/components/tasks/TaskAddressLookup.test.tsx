// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { TaskAddressLookup } from './TaskAddressLookup.js';

const mockReplace = vi.fn();
let mockQueryResult: { data?: unknown; fetching: boolean; error?: Error } = { fetching: true };
const mockUseQuery = vi.fn(() => [mockQueryResult]);

vi.mock('urql', () => ({ useQuery: (args: unknown) => mockUseQuery(args) }));
vi.mock('../../navigation/context.js', () => ({
  useNavigation: () => ({
    current: { view: 'task', displayId: 'ORCA-42', tab: 'graph' },
    replace: mockReplace,
  }),
}));
vi.mock('../../workspace/context.js', () => ({
  useWorkspace: () => ({ currentWorkspace: { id: 'ws-1', name: 'Orca' } }),
}));
vi.mock('../layout/Skeleton.js', () => ({
  TaskDetailSkeleton: () => <div data-testid="skeleton" />,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mockQueryResult = { fetching: true };
});

describe('TaskAddressLookup', () => {
  it('looks the task up in the open workspace', () => {
    render(<TaskAddressLookup displayId="ORCA-42" />);

    expect(mockUseQuery).toHaveBeenCalledWith(
      expect.objectContaining({ variables: { displayId: 'ORCA-42', workspaceId: 'ws-1' } }),
    );
    expect(screen.getByTestId('skeleton')).toBeInTheDocument();
  });

  it('opens the task it finds, keeping the tab and the history entry', () => {
    mockQueryResult = {
      fetching: false,
      data: {
        taskByDisplayId: {
          id: 't42',
          displayId: 'ORCA-42',
          title: 'Fix links',
          projectId: 'p1',
          project: { id: 'p1', name: 'Web' },
        },
      },
    };

    render(<TaskAddressLookup displayId="ORCA-42" />);

    expect(mockReplace).toHaveBeenCalledWith({
      view: 'task',
      id: 't42',
      displayId: 'ORCA-42',
      tab: 'graph',
    });
  });

  it('says so when the workspace has no such task', () => {
    mockQueryResult = { fetching: false, data: { taskByDisplayId: null } };

    render(<TaskAddressLookup displayId="ORCA-42" />);

    expect(screen.getByTestId('task-address-not-found')).toHaveTextContent(
      "ORCA-42 isn't in Orca.",
    );
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
