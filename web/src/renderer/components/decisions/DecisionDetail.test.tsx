// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { DecisionStatus } from '../../graphql/__generated__/generated.js';
import { DecisionDetailContent } from './DecisionDetail.js';
import { testDecision } from './test-decisions.js';

const mockNavigate = vi.fn();
vi.mock('../../navigation/context.js', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderDecision(
  decision = testDecision(),
  meId: string | null = 'u-kyle',
  actions: {
    onAnswer?: ReturnType<typeof vi.fn>;
    onCancel?: ReturnType<typeof vi.fn>;
    onReopen?: ReturnType<typeof vi.fn>;
  } = {},
) {
  const onAnswer = actions.onAnswer ?? vi.fn().mockResolvedValue(null);
  const onCancel = actions.onCancel ?? vi.fn().mockResolvedValue(null);
  const onReopen = actions.onReopen ?? vi.fn().mockResolvedValue(null);
  render(
    <DecisionDetailContent
      decision={decision}
      meId={meId}
      onAnswer={onAnswer}
      onCancel={onCancel}
      onReopen={onReopen}
    />,
  );
  return { onAnswer, onCancel, onReopen };
}

describe('DecisionDetailContent', () => {
  it('shows the question, who asked, the options and the recommendation', () => {
    renderDecision();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Which sync engine should the mail client use?',
    );
    expect(screen.getByText('Pillar loop')).toBeInTheDocument();
    expect(screen.getByText('agent')).toBeInTheDocument();
    expect(screen.getByText('Kyle (you)')).toBeInTheDocument();
    expect(screen.getByText('Recommended')).toBeInTheDocument();
    expect(screen.getByText(/You asked for seamless offline/)).toBeInTheDocument();
    expect(screen.getByText('Build the offline queue')).toBeInTheDocument();
  });

  it('lets the decider choose an option and add a note', async () => {
    const { onAnswer } = renderDecision();
    const record = screen.getByRole('button', { name: 'Record answer' });
    expect(record).toBeDisabled();

    await userEvent.click(screen.getAllByRole('radio')[1]);
    await userEvent.type(screen.getByLabelText('Your answer'), '  Ship it  ');
    await userEvent.click(screen.getByRole('button', { name: 'Choose B' }));

    expect(onAnswer).toHaveBeenCalledWith({ chosenOption: 'B', answer: 'Ship it' });
  });

  it('needs a written answer when there are no options', async () => {
    const { onAnswer } = renderDecision(testDecision({ options: [], recommendedOption: null }));
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Your answer'), 'Yes');
    await userEvent.click(screen.getByRole('button', { name: 'Record answer' }));

    expect(onAnswer).toHaveBeenCalledWith({ answer: 'Yes' });
  });

  it('shows the server error when recording fails', async () => {
    renderDecision(undefined, 'u-kyle', {
      onAnswer: vi.fn().mockResolvedValue('The decision changed while you were acting on it'),
    });
    await userEvent.click(screen.getAllByRole('radio')[0]);
    await userEvent.click(screen.getByRole('button', { name: 'Choose A' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The decision changed');
  });

  it('tells anyone else whose decision it is, and lets them cancel it', async () => {
    const { onCancel } = renderDecision(undefined, 'u-other');

    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Your answer')).not.toBeInTheDocument();
    expect(screen.getByText('Waiting on Kyle to decide.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Cancel decision' }));
    expect(onCancel).toHaveBeenCalled();
  });

  it('shows the answer once decided, and can reopen it', async () => {
    const { onReopen } = renderDecision(
      testDecision({
        status: DecisionStatus.Answered,
        chosenOption: 'B',
        answer: 'Queue it all.',
        answeredBy: { __typename: 'User', id: 'u-kyle', name: 'Kyle' },
        answeredAt: new Date().toISOString(),
      }),
    );

    const outcome = screen.getByTestId('decision-outcome');
    expect(outcome).toHaveTextContent('Kyle chose B: Local queue with IMAP fallback');
    expect(outcome).toHaveTextContent('Queue it all.');
    expect(screen.getByText('Chosen')).toBeInTheDocument();
    expect(screen.queryByLabelText('Your answer')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(onReopen).toHaveBeenCalled();
  });

  it('says a cancelled decision needs no answer', () => {
    renderDecision(testDecision({ status: DecisionStatus.Cancelled }));
    expect(screen.getByTestId('decision-outcome')).toHaveTextContent(
      'No one needs to answer this any more',
    );
  });
});
