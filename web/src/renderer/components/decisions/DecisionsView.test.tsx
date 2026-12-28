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
const refresh = vi.fn();
vi.mock('./DecisionDetail.js', () => ({
  DecisionDetail: ({ decisionRef }: { decisionRef: string }) => <h1>{decisionRef}</h1>,
}));
let open: ReturnType<typeof testDecision>[] = [];
let answered: ReturnType<typeof testDecision>[] = [];

vi.mock('../../hooks/useGraphQL.js', () => ({
  useDecisionQueue: () => ({
    data: {
      home: { needsYou: { items: mine.map((decision) => ({ decision, blockedTaskCount: 6 })) } },
    },
    refetch: refresh,
  }),
  useMe: () => ({ data: { me: { id: 'u-kyle', name: 'Kyle' } } }),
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
});

describe('DecisionsView', () => {
  it('shows what waits on you in every workspace, then what waits on others here', async () => {
    const pillar = testDecision({
      id: 'd2',
      displayId: 'PILLAR-D4',
      question: 'Ship the beta to TestFlight?',
      title: 'Beta release',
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
    expect(within(yours).getAllByTestId('queue-decision')).toHaveLength(2);
    expect(within(yours).getAllByText(/6 tasks held up/)).toHaveLength(2);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(ownHere.displayId);

    const others = screen.getByTestId('decisions-waiting-on-others');
    expect(others).toContainOneByTestId('decision-row');
    expect(others).toHaveTextContent('Rename the tracker?');
    expect(others).toHaveTextContent('Sam decides');
    expect(screen.getByTestId('decisions-answered')).toHaveTextContent('No recent answers');

    await userEvent.click(within(yours).getByText('Beta release'));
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
    expect(screen.getByText('You’re all caught up')).toBeInTheDocument();
  });

  it('explains the page when there are no decisions', () => {
    render(<DecisionsView />);
    expect(screen.getByRole('button', { name: 'See your to-dos' })).toBeInTheDocument();
  });
});
