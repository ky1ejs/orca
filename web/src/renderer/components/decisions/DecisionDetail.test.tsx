vi.mock('../../graphql/uploads.js', () => ({ uploadFiles: async () => ['pending'] }));
// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import {
  AttachmentKind,
  DecisionAskerType,
  DecisionKind,
  DecisionStatus,
} from '../../graphql/__generated__/generated.js';
import { DecisionDetailContent } from './DecisionDetail.js';
import { testDecision } from './test-decisions.js';

const mockNavigate = vi.fn();
vi.mock('../../navigation/context.js', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

afterEach(() => {
  cleanup();
});

function renderDecision(
  decision = testDecision(),
  meId: string | null = 'u-kyle',
  actions: {
    onAnswer?: ReturnType<typeof vi.fn>;
    onCancel?: ReturnType<typeof vi.fn>;
    onReopen?: ReturnType<typeof vi.fn>;
    onAcknowledge?: ReturnType<typeof vi.fn>;
  } = {},
) {
  const onAnswer = actions.onAnswer ?? vi.fn().mockResolvedValue(null);
  const onCancel = actions.onCancel ?? vi.fn().mockResolvedValue(null);
  const onReopen = actions.onReopen ?? vi.fn().mockResolvedValue(null);
  const onAcknowledge = actions.onAcknowledge ?? vi.fn().mockResolvedValue(null);
  const detail = (next: typeof decision) => (
    <DecisionDetailContent
      decision={next}
      meId={meId}
      onAnswer={onAnswer}
      onCancel={onCancel}
      onReopen={onReopen}
      onAcknowledge={onAcknowledge}
    />
  );
  const { rerender } = render(detail(decision));
  return {
    onAnswer,
    onCancel,
    onReopen,
    onAcknowledge,
    updateDecision: (next: typeof decision) => rerender(detail(next)),
  };
}

const KYLE = { __typename: 'User' as const, id: 'u-kyle', name: 'Kyle' };

function answeredDecision(overrides: Parameters<typeof testDecision>[0] = {}) {
  return testDecision({
    status: DecisionStatus.Answered,
    chosenOption: 'B',
    answer: 'Queue it all.',
    answeredBy: KYLE,
    answeredAt: new Date().toISOString(),
    ...overrides,
  });
}

describe('DecisionDetailContent', () => {
  it('shows the question, who asked, the options and the recommendation', () => {
    renderDecision();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Which sync engine should the mail client use?',
    );
    expect(screen.getByRole('radio', { name: 'Local queue with IMAP fallback' })).toBeChecked();
    expect(screen.getByText('Pillar loop')).toBeInTheDocument();
    expect(screen.getByText('agent')).toBeInTheDocument();
    expect(screen.getByText(/Decider: Kyle \(you\)/)).toBeInTheDocument();
    expect(screen.getByText(/Recommended:/)).toBeInTheDocument();
    expect(screen.getByText(/You asked for seamless offline/)).toBeInTheDocument();
    expect(screen.getByText('Build the offline queue')).toBeInTheDocument();
  });

  it('shows formatted background and a recorded answer’s attachment once', () => {
    renderDecision(
      answeredDecision({
        attachments: [
          {
            __typename: 'MessageImage',
            id: 'answer-notes',
            filename: 'answer-notes.txt',
            mimeType: 'text/plain',
            kind: AttachmentKind.Text,
            byteSize: 7,
          },
        ],
      }),
    );

    const background = screen.getByRole('region', { name: 'Background' });
    expect(background.querySelector('strong')).toHaveTextContent('every');
    expect(screen.getAllByText('answer-notes.txt')).toHaveLength(1);
    expect(background).not.toHaveTextContent('answer-notes.txt');
  });

  it('marks the tasks waiting on it that are blocked', () => {
    const [task] = testDecision().blockedTasks;
    renderDecision(
      testDecision({
        blockedTasks: [task, { ...task, id: 't2', title: 'Already shipped', isBlocked: false }],
      }),
    );

    const row = (title: string) => screen.getByText(title).closest('[role=button]');
    expect(row('Build the offline queue')).toHaveTextContent('Blocked');
    expect(row('Already shipped')).not.toHaveTextContent('Blocked');
  });

  it('lets the decider choose an option and add a note', async () => {
    const { onAnswer } = renderDecision(testDecision({ recommendedOption: null }));
    const record = screen.getByRole('button', { name: 'Answer and open next' });
    expect(record).toBeDisabled();

    await userEvent.click(screen.getAllByRole('radio')[1]);
    await userEvent.type(
      screen.getByRole('textbox', { name: /Your answer|Add a note/ }),
      '  Ship it  ',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Answer and open next' }));

    expect(onAnswer).toHaveBeenCalledWith({
      chosenOption: 'B',
      answer: 'Ship it',
      ifUpdatedAt: expect.any(String),
    });
  });

  it('keeps a chosen option and note across unrelated edits', async () => {
    const decision = testDecision();
    const { onAnswer, updateDecision } = renderDecision(decision);
    await userEvent.click(screen.getAllByRole('radio')[0]);
    await userEvent.type(
      screen.getByRole('textbox', { name: /Add a note/ }),
      'Use the history API',
    );
    const updatedAt = new Date(Date.parse(decision.updatedAt) + 1000).toISOString();
    updateDecision({ ...decision, background: 'New context', updatedAt });
    await userEvent.click(screen.getByRole('button', { name: 'Answer and open next' }));
    expect(onAnswer).toHaveBeenCalledWith({
      chosenOption: 'A',
      answer: 'Use the history API',
      ifUpdatedAt: updatedAt,
    });
  });

  it('makes the decider choose again after the selected option changes meaning', async () => {
    const decision = testDecision();
    const { updateDecision } = renderDecision(decision);
    await userEvent.click(screen.getAllByRole('radio')[0]);
    const [first, ...others] = decision.options;
    updateDecision({ ...decision, options: [{ ...first, consequence: 'Changed' }, ...others] });
    expect(screen.queryByRole('radio', { checked: true })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Answer and open next' })).toBeDisabled();
    updateDecision(decision);
    expect(screen.getByRole('button', { name: 'Answer and open next' })).toBeDisabled();
    await userEvent.click(screen.getAllByRole('radio')[0]);
    expect(screen.getByRole('button', { name: 'Answer and open next' })).toBeEnabled();
  });

  it('asks which option words alone mean, or None of these', async () => {
    const { onAnswer } = renderDecision(testDecision({ recommendedOption: null }));
    const record = screen.getByRole('button', { name: 'Answer and open next' });

    await userEvent.type(
      screen.getByRole('textbox', { name: /Your answer|Add a note/ }),
      'Neither, wait a week',
    );
    expect(record).toBeDisabled();
    expect(screen.getAllByRole('radio').every((radio) => !radio.matches(':checked'))).toBe(true);

    await userEvent.click(screen.getByRole('radio', { name: 'None of these' }));
    expect(record).toBeEnabled();
    await userEvent.click(record);

    expect(onAnswer).toHaveBeenCalledWith({
      noneOfTheOptions: true,
      answer: 'Neither, wait a week',
      ifUpdatedAt: expect.any(String),
    });
  });

  it('needs words with None of these', async () => {
    renderDecision();
    await userEvent.click(screen.getByRole('radio', { name: 'None of these' }));

    expect(screen.getByRole('button', { name: 'Answer and open next' })).toBeDisabled();
    expect(screen.getByText('Say why none of the options fits.')).toBeInTheDocument();
  });

  it('needs a written answer when there are no options', async () => {
    const { onAnswer } = renderDecision(testDecision({ options: [], recommendedOption: null }));
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();

    await userEvent.type(screen.getByRole('textbox', { name: /Your answer|Add a note/ }), 'Yes');
    await userEvent.click(screen.getByRole('button', { name: 'Answer and open next' }));

    expect(onAnswer).toHaveBeenCalledWith({ answer: 'Yes', ifUpdatedAt: expect.any(String) });
  });

  it.each([DecisionKind.Do, DecisionKind.Check])(
    'shows the %s steps and records Done without options',
    async (kind) => {
      const { onAnswer } = renderDecision(testDecision({ kind, background: '1. Check sync logs' }));
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
      expect(screen.getByText('Check sync logs')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(onAnswer).toHaveBeenCalledWith({ answer: 'Done', ifUpdatedAt: expect.any(String) });
    },
  );

  it('shows the server error when recording fails', async () => {
    renderDecision(undefined, 'u-kyle', {
      onAnswer: vi.fn().mockResolvedValue('The decision changed while you were acting on it'),
    });
    await userEvent.click(screen.getAllByRole('radio')[0]);
    await userEvent.click(screen.getByRole('button', { name: 'Answer and open next' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The decision changed');
  });

  it('tells anyone else whose decision it is, and lets them cancel it', async () => {
    const { onCancel } = renderDecision(undefined, 'u-other');

    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('textbox', { name: /Your answer|Add a note/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Waiting on Kyle to decide.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Cancel decision' }));
    expect(onCancel).toHaveBeenCalled();
  });

  it('shows the answer once decided, and can reopen it', async () => {
    const { onReopen } = renderDecision(answeredDecision());

    const outcome = screen.getByTestId('decision-outcome');
    expect(outcome).toHaveTextContent('Kyle chose B: Local queue with IMAP fallback');
    expect(outcome).toHaveTextContent('Queue it all.');
    expect(screen.getByText('Chosen')).toBeInTheDocument();
    expect(
      screen.queryByRole('textbox', { name: /Your answer|Add a note/ }),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(onReopen).toHaveBeenCalled();
  });

  it('says when none of the options was chosen', () => {
    renderDecision(answeredDecision({ chosenOption: null, noneOfTheOptions: true }));
    expect(screen.getByTestId('decision-outcome')).toHaveTextContent(
      'Kyle chose none of the options',
    );
    expect(screen.queryByText('Chosen')).not.toBeInTheDocument();
  });

  const askedByPat = {
    __typename: 'DecisionAsker' as const,
    type: DecisionAskerType.Person,
    name: 'Pat',
    user: { __typename: 'User' as const, id: 'u-pat', name: 'Pat' },
  };

  it('lets the person who asked acknowledge the answer', async () => {
    const { onAcknowledge } = renderDecision(answeredDecision({ askedBy: askedByPat }), 'u-pat');
    expect(screen.getByText('Not yet acknowledged by Pat')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Acknowledge' }));
    expect(onAcknowledge).toHaveBeenCalled();
  });

  it("leaves an agent's acknowledgement to the agent, even for the account it files through", () => {
    // Pillar loop files through Kyle's account, and Kyle is its decider.
    renderDecision(answeredDecision());
    expect(screen.getByText('Not yet acknowledged by Pillar loop')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).not.toBeInTheDocument();
  });

  it('offers acknowledging only to the person who asked, and shows who did', () => {
    renderDecision(answeredDecision({ askedBy: askedByPat }), 'u-other');
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).not.toBeInTheDocument();
    cleanup();

    renderDecision(
      answeredDecision({
        askedBy: askedByPat,
        acknowledgedAt: new Date().toISOString(),
        acknowledgedBy: askedByPat.user,
      }),
      'u-pat',
    );
    expect(screen.getByText(/Acknowledged by Pat/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Acknowledge' })).not.toBeInTheDocument();
  });

  it('keeps the answers it had before it was reopened', () => {
    renderDecision(
      testDecision({
        earlierAnswers: [
          {
            __typename: 'DecisionAnswer',
            attachments: [],
            id: 'a1',
            chosenOption: 'A',
            chosenOptionTitle: 'Gmail history API, as it was',
            answer: 'Try the history API first.',
            noneOfTheOptions: false,
            answeredBy: KYLE,
            answeredAt: new Date().toISOString(),
            reopenedBy: { __typename: 'User', id: 'u-pillar', name: 'Pillar' },
            reopenedAt: new Date().toISOString(),
          },
        ],
      }),
    );

    const earlier = screen.getByTestId('decision-earlier-answers');
    expect(earlier).toHaveTextContent('Kyle chose A: Gmail history API, as it was');
    expect(earlier).toHaveTextContent('Try the history API first.');
    expect(earlier).toHaveTextContent('Reopened by Pillar');
    // An open decision still takes a new answer.
    expect(screen.getByRole('textbox', { name: /Your answer|Add a note/ })).toBeInTheDocument();
  });

  it('says a cancelled decision needs no answer', () => {
    renderDecision(testDecision({ status: DecisionStatus.Cancelled }));
    expect(screen.getByTestId('decision-outcome')).toHaveTextContent(
      'No one needs to answer this any more',
    );
  });
});

it('attaches an image to the chosen answer', async () => {
  const { onAnswer } = renderDecision();
  await userEvent.click(screen.getAllByRole('radio')[1]);
  await userEvent.upload(
    screen.getByLabelText('Attach files'),
    new File(['abc'], 'screen.jpg', { type: 'image/jpeg' }),
  );
  await screen.findByRole('button', { name: 'Remove screen.jpg' });
  await userEvent.click(screen.getByRole('button', { name: 'Answer and open next' }));
  expect(onAnswer).toHaveBeenCalledWith({
    chosenOption: 'B',
    ifUpdatedAt: expect.any(String),
    uploadIds: ['pending'],
  });
});
