import {
  DecisionAskerType,
  DecisionStatus,
  TaskStatus,
  type DecisionDetailFragment,
  type DecisionMetadataFragment,
} from '../../graphql/__generated__/generated.js';

/** A decision as the decision page's query returns it, for tests and the browser test's page. */
export function testDecision({
  question = 'Which sync engine should the mail client use?',
  title = question,
  ...overrides
}: Partial<DecisionDetailFragment & DecisionMetadataFragment> = {}): DecisionDetailFragment &
  DecisionMetadataFragment {
  return {
    __typename: 'Decision',
    id: 'd1',
    displayId: 'ORCA-D1',
    number: 1,
    title,
    kind: null,
    question,
    background: 'The offline queue has to replay **every** action in order.',
    status: DecisionStatus.Open,
    workspace: { __typename: 'Workspace', id: 'ws-1', name: 'Orca', slug: 'orca' },
    askedBy: {
      __typename: 'DecisionAsker',
      type: DecisionAskerType.Agent,
      name: 'Pillar loop',
      user: { __typename: 'User', id: 'u-kyle', name: 'Kyle' },
    },
    decider: { __typename: 'User', id: 'u-kyle', name: 'Kyle' },
    options: [
      {
        __typename: 'DecisionOption',
        key: 'A',
        title: 'Gmail history API',
        consequence: 'Fast, but a full resync after a week offline.',
      },
      {
        __typename: 'DecisionOption',
        key: 'B',
        title: 'Local queue with IMAP fallback',
        consequence: 'More code, works offline for as long as it needs.',
      },
    ],
    recommendedOption: 'B',
    recommendationReason: 'You asked for seamless offline with queued actions.',
    chosenOption: null,
    answer: null,
    attachments: [],
    noneOfTheOptions: false,
    answeredBy: null,
    answeredAt: null,
    acknowledgedAt: null,
    acknowledgedBy: null,
    earlierAnswers: [],
    blockedTasks: [
      {
        __typename: 'Task',
        id: 't1',
        displayId: 'ORCA-12',
        title: 'Build the offline queue',
        status: TaskStatus.Todo,
        isBlocked: true,
      },
    ],
    createdAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    updatedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    ...overrides,
  };
}
