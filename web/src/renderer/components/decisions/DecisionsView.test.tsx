// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { DecisionStatus } from '../../graphql/__generated__/generated.js';
import { DecisionsView } from './DecisionsView.js';
import { testDecision } from './test-decisions.js';

const mockNavigate = vi.fn();
vi.mock('../../navigation/context.js', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
vi.mock('../../workspace/context.js', () => ({
  useWorkspace: () => ({ currentWorkspace: { id: 'ws-1', slug: 'orca', name: 'Orca' } }),
}));

let mine: ReturnType<typeof testDecision>[] = [];
let open: ReturnType<typeof testDecision>[] = [];
let answered: ReturnType<typeof testDecision>[] = [];

vi.mock('../../hooks/useGraphQL.js', () => ({
  useMe: () => ({ data: { me: { id: 'u-kyle', name: 'Kyle' } } }),
  useMyOpenDecisions: () => ({ data: { myDecisions: mine } }),
  useWorkspaceDecisions: (_workspaceId: string, status: DecisionStatus) => ({
    data: { decisions: status === DecisionStatus.Open ? open : answered },
  }),
}));

beforeEach(() => {
  mine = [];
  open = [];
  answered = [];
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('DecisionsView', () => {
  it('shows what waits on you in every workspace, then what waits on others here', async () => {
    const pillar = testDecision({
      id: 'd2',
      displayId: 'PILLAR-D4',
      question: 'Ship the beta to TestFlight?',
      workspace: { __typename: 'Workspace', id: 'ws-2', name: 'Pillar', slug: 'pillar' },
    });
    const ownHere = testDecision();
    const someoneElses = testDecision({
      id: 'd3',
      displayId: 'ORCA-D3',
      question: 'Rename the tracker?',
      decider: { __typename: 'User', id: 'u-sam', name: 'Sam' },
    });
    mine = [ownHere, pillar];
    open = [ownHere, someoneElses];
    render(<DecisionsView />);

    const yours = screen.getByTestId('decisions-waiting-on-you');
    expect(within(yours).getAllByTestId('decision-row')).toHaveLength(2);
    expect(yours).toHaveTextContent('Pillar');
    expect(yours).toHaveTextContent('Blocks 1 task');

    const others = screen.getByTestId('decisions-waiting-on-others');
    expect(within(others).getAllByTestId('decision-row')).toHaveLength(1);
    expect(others).toHaveTextContent('Rename the tracker?');
    expect(others).toHaveTextContent('Sam decides');
    expect(screen.queryByTestId('decisions-answered')).not.toBeInTheDocument();

    await userEvent.click(within(yours).getByText('Ship the beta to TestFlight?'));
    expect(mockNavigate).toHaveBeenCalledWith({
      view: 'decision',
      id: 'd2',
      displayId: 'PILLAR-D4',
    });
  });

  it('lists recent answers', () => {
    answered = [
      testDecision({ status: DecisionStatus.Answered, answeredAt: new Date().toISOString() }),
    ];
    render(<DecisionsView />);

    expect(screen.getByTestId('decisions-answered')).toHaveTextContent('Answered');
    expect(screen.getByTestId('decisions-waiting-on-you')).toHaveTextContent(
      'Nothing is waiting on you.',
    );
  });

  it('explains the page when there are no decisions', () => {
    render(<DecisionsView />);
    expect(screen.getByText('No decisions yet')).toBeInTheDocument();
  });
});
