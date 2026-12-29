import { createRoot } from 'react-dom/client';
import { CombinedError, Provider, type Client, type Operation } from 'urql';
import { fromPromise, fromValue, makeSubject, map, merge, never, pipe, type Source } from 'wonka';
import type { OperationDefinitionNode } from 'graphql';
import '../../src/renderer/index.css';
import { NavigationProvider, useNavigation } from '../../src/renderer/navigation/context.js';
import { WorkspaceProvider, useWorkspace } from '../../src/renderer/workspace/context.js';
import { WorkspaceDataProvider } from '../../src/renderer/workspace/workspace-data-context.js';
import { ProjectDetail } from '../../src/renderer/components/projects/ProjectDetail.js';
import { DecisionsView } from '../../src/renderer/components/decisions/DecisionsView.js';
import { testDecision } from '../../src/renderer/components/decisions/test-decisions.js';
import {
  DecisionAskerType,
  DecisionKind,
  DecisionStatus,
  WorkspaceRole,
  type AnswerDecisionInput,
} from '../../src/renderer/graphql/__generated__/generated.js';

const HOUR_MS = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR_MS).toISOString();
const user = (id: string, name: string) => ({ __typename: 'User' as const, id, name });
const kyle = user('u-kyle', 'Kyle');
const orca = { __typename: 'Workspace' as const, id: 'ws-1', name: 'Orca', slug: 'orca' };
const pillar = { __typename: 'Workspace' as const, id: 'ws-2', name: 'Pillar', slug: 'pillar' };

const blockedProject = { __typename: 'Project' as const, id: 'p1', name: 'Mail client' };
let syncEngine = testDecision({ updatedAt: ago(0.1) });
const pillarBeta = testDecision({
  kind: DecisionKind.Check,
  background: '1. Install the beta.\n2. Verify that it opens.',
  id: 'd4',
  displayId: 'PILLAR-D4',
  question: 'Ship the beta to TestFlight this week?',
  workspace: pillar,
  askedBy: {
    __typename: 'DecisionAsker',
    type: DecisionAskerType.Bot,
    name: 'Release bot',
    user: kyle,
  },
  options: [],
  recommendedOption: null,
  blockedTasks: [],
  createdAt: ago(1),
});
const noRecommendation = testDecision({
  id: 'd5',
  displayId: 'ORCA-D5',
  title: 'What should we call the tracker?',
  recommendedOption: null,
  recommendationReason: null,
  createdAt: ago(0.5),
});
const rename = testDecision({
  id: 'd3',
  displayId: 'ORCA-D3',
  question: 'Rename the tracker to Pods?',
  title: 'Tracker name',
  askedBy: {
    __typename: 'DecisionAsker',
    type: DecisionAskerType.Person,
    name: 'Kyle',
    user: kyle,
  },
  decider: user('u-sam', 'Sam Okafor'),
  createdAt: ago(5),
});
const answered = testDecision({
  id: 'd2',
  displayId: 'ORCA-D2',
  question: 'Keep task numbers per workspace?',
  status: DecisionStatus.Answered,
  chosenOption: 'A',
  answeredBy: kyle,
  answeredAt: ago(30),
});

const mine = new Map([syncEngine, pillarBeta, noRecommendation].map((d) => [d.id, d]));
const params = new URLSearchParams(location.search);
if (params.has('longQueue')) {
  syncEngine = {
    ...syncEngine,
    background: `${syncEngine.background}\n\n${'Supporting context for the offline queue.\n\n'.repeat(35)}`,
  };
  mine.set(syncEngine.id, syncEngine);
  for (let i = 1; i <= 24; i++) {
    const filler = testDecision({
      id: `filler-${i}`,
      displayId: `PILLAR-D${i + 10}`,
      title: i === 24 ? 'A long decision ' + 'titlewithoutbreaks'.repeat(8) : `Other decision ${i}`,
      createdAt: ago(100 + i),
      workspace: pillar,
      askedBy: { ...pillarBeta.askedBy, name: i === 24 ? '' : pillarBeta.askedBy.name },
      blockedTasks: [],
    });
    mine.set(filler.id, filler);
  }
}

const decisionChanges = makeSubject<DemoDecision>();
type DemoDecision = ReturnType<typeof testDecision>;
const impact = new Map([
  [syncEngine.id, 6],
  [pillarBeta.id, 2],
  [noRecommendation.id, 1],
]);

function save(decision: DemoDecision) {
  mine.set(decision.id, decision);
  if (decision.id === syncEngine.id) syncEngine = decision;
  setTimeout(() => decisionChanges.next(decision));
  return decision;
}

function answer(decision: DemoDecision, input: AnswerDecisionInput): DemoDecision {
  const timestamp = new Date().toISOString();
  return save({
    ...decision,
    status: DecisionStatus.Answered,
    chosenOption: input.chosenOption ?? null,
    answer: input.answer ?? null,
    noneOfTheOptions: input.noneOfTheOptions ?? false,
    answeredBy: kyle,
    answeredAt: timestamp,
    updatedAt: timestamp,
  });
}

function reopen(decision: DemoDecision) {
  const reopenedAt = new Date().toISOString();
  return save({
    ...decision,
    status: DecisionStatus.Open,
    chosenOption: null,
    answer: null,
    noneOfTheOptions: false,
    answeredBy: null,
    answeredAt: null,
    updatedAt: reopenedAt,
    earlierAnswers: [
      {
        __typename: 'DecisionAnswer',
        id: 'earlier',
        attachments: [],
        chosenOption: decision.chosenOption,
        chosenOptionTitle:
          decision.options.find(({ key }) => key === decision.chosenOption)?.title ?? null,
        answer: decision.answer,
        noneOfTheOptions: decision.noneOfTheOptions,
        answeredBy: decision.answeredBy,
        answeredAt: decision.answeredAt!,
        reopenedAt,
        reopenedBy: kyle,
      },
      ...decision.earlierAnswers,
    ],
  });
}

function respond(operation: Operation): Source<unknown> {
  const definition = operation.query.definitions[0] as OperationDefinitionNode;
  const result = (data: unknown) => fromValue({ operation, data, stale: false, hasNext: false });
  const legacyErrors: Record<string, string> = {
    DecisionQueue: 'Unknown argument "includeFullDecisionQueue" on field "Query.home".',
    DecisionProjectLinks: 'Cannot query field "blockedProjects" on type "Decision".',
    ProjectDecisionLinks: 'Cannot query field "blockingDecisions" on type "Project".',
  };
  const failure = (message: string, code?: string) =>
    fromValue({
      operation,
      error: new CombinedError({ graphQLErrors: [{ message, extensions: { code } }] }),
      stale: false,
      hasNext: false,
    });
  const error = legacyErrors[definition.name?.value ?? ''];
  if (error && new URLSearchParams(location.search).has('legacyBackend')) {
    return merge([
      fromValue({
        operation,
        error: new CombinedError({ graphQLErrors: [error] }),
        stale: false,
        hasNext: false,
      }),
      never,
    ]);
  }
  switch (definition.name?.value) {
    case 'Me':
      return result({ me: { ...kyle, email: 'kyle@example.com' } });
    case 'Workspaces':
      return result({
        workspaces: [
          { ...orca, role: WorkspaceRole.Owner, createdAt: ago(900), updatedAt: ago(900) },
          { ...pillar, role: WorkspaceRole.Owner, createdAt: ago(900), updatedAt: ago(900) },
        ],
      });
    case 'Project':
      return result({
        project: {
          ...blockedProject,
          completedAt: null,
          attachments: [],
          tasks: [],
        },
      });
    case 'DecisionProjectLinks':
      return result({
        decision: {
          id: operation.variables.id,
          blockedProjects: operation.variables.id === syncEngine.id ? [blockedProject] : [],
        },
      });
    case 'ProjectDecisionLinks':
      return result({
        project: {
          id: blockedProject.id,
          blockingDecisions: [
            {
              ...syncEngine,
              blockedProjects: [blockedProject],
              decider: { ...syncEngine.decider, name: 'Alexandriamaximilian'.repeat(4) },
            },
          ],
        },
      });
    case 'ProjectActivity':
      return result({
        project: {
          id: blockedProject.id,
          activity: { edges: [], pageInfo: { endCursor: null, hasNextPage: false } },
        },
      });
    case 'ProjectComments':
      return result({ project: { id: blockedProject.id, comments: [] } });
    case 'DecisionComments':
      return result({ decision: { id: operation.variables.id, comments: [] } });
    case 'DecisionQueue': {
      const fetchQueue = () => ({
        operation,
        data: {
          home: {
            needsYou: {
              items: [...mine.values()]
                .filter((d) => d.status === DecisionStatus.Open)
                .map((decision) => ({ decision, blockedTaskCount: impact.get(decision.id) ?? 0 })),
            },
          },
        },
        stale: false,
        hasNext: false,
      });
      return merge([fromValue(fetchQueue()), pipe(decisionChanges.source, map(fetchQueue))]);
    }
    case 'MyDecisions': {
      const fetchMine = () => ({
        operation,
        data: { myDecisions: [...mine.values()].filter((d) => d.status === DecisionStatus.Open) },
        stale: false,
        hasNext: false,
      });
      return merge([fromValue(fetchMine()), pipe(decisionChanges.source, map(fetchMine))]);
    }
    case 'WorkspaceDecisions': {
      const status = operation.variables.status as DecisionStatus;
      return result({
        decisions: [syncEngine, rename, answered].filter((d) => d.status === status),
      });
    }
    case 'DecisionEdits':
      return result({
        decision: {
          id: operation.variables.id,
          askerChangedFieldsSinceReopen: params.has('changed')
            ? ['background', 'options']
            : params.has('changedBlockers')
              ? [
                  'blockedTasksAdded',
                  'blockedTasksRemoved',
                  'blockedProjectsRemoved',
                  'blockedProjectsAdded',
                ]
              : [],
        },
      });
    case 'Decision': {
      const ref = operation.variables.id as string;
      const decision = [...mine.values(), rename, answered].find(
        (d) => d.id === ref || d.displayId === ref,
      );
      if (!decision || !mine.has(decision.id)) return result({ decision: decision ?? null });
      return merge([
        result({ decision }),
        pipe(
          decisionChanges.source,
          map(() => ({
            operation,
            data: { decision: mine.get(decision.id) },
            stale: false,
            hasNext: false,
          })),
        ),
      ]);
    }
    case 'AnswerDecision': {
      if (params.has('failAnswer'))
        return failure('The decision changed while you were acting on it');
      const decision = mine.get(operation.variables.id)!;
      const data = () => ({
        answerDecision: answer(decision, operation.variables.input as AnswerDecisionInput),
      });
      if (params.has('slowAnswer')) {
        return fromPromise(
          new Promise((resolve) => {
            window.addEventListener(
              'finish-test-answer',
              () => resolve({ operation, data: data(), stale: false, hasNext: false }),
              { once: true },
            );
          }),
        );
      }
      return result(data());
    }
    case 'ReopenDecision':
    case 'UndoDecision': {
      if (params.has('acknowledged') && !operation.variables.undo?.allowAcknowledged) {
        return failure('The asker has already acknowledged this answer.', 'ANSWER_ACKNOWLEDGED');
      }
      const decision = mine.get(operation.variables.id)!;
      return result({ reopenDecision: reopen(decision) });
    }
    default:
      return never;
  }
}

const client = {
  executeQuery: respond,
  executeMutation: respond,
  executeSubscription: () => never,
} as unknown as Client;

function Page() {
  const { current } = useNavigation();
  if (current.view === 'project') return <ProjectDetail projectId={current.id} />;
  if (current.view === 'my-tasks') return <h1>My Tasks</h1>;
  return <DecisionsView decisionRef={current.displayId ?? current.id} />;
}

/** Addresses follow the open workspace, as in the app. */
function Shell() {
  const { currentWorkspace } = useWorkspace();
  return (
    <NavigationProvider workspaceSlug={currentWorkspace?.slug ?? null} addressMode="hash">
      <div className="md:h-dvh">
        <Page />
      </div>
    </NavigationProvider>
  );
}

// Every test starts in Orca, whichever workspace the last one left open.
localStorage.clear();

createRoot(document.getElementById('root')!).render(
  <Provider value={client}>
    <WorkspaceProvider>
      <WorkspaceDataProvider>
        <Shell />
      </WorkspaceDataProvider>
    </WorkspaceProvider>
  </Provider>,
);

window.addEventListener('rank-test-queue', () => {
  const decision = testDecision({
    id: 'd6',
    displayId: 'ORCA-D6',
    title: 'Newly ranked decision',
  });
  impact.set(decision.id, 12);
  const existing = [...mine.values()];
  mine.clear();
  mine.set(decision.id, decision);
  for (const item of existing) mine.set(item.id, item);
  decisionChanges.next(decision);
});
