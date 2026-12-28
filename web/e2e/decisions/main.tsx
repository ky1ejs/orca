import { createRoot } from 'react-dom/client';
import { CombinedError, Provider, type Client, type Operation } from 'urql';
import { fromValue, makeSubject, map, merge, never, pipe, type Source } from 'wonka';
import type { OperationDefinitionNode } from 'graphql';
import '../../src/renderer/index.css';
import { NavigationProvider, useNavigation } from '../../src/renderer/navigation/context.js';
import { WorkspaceProvider, useWorkspace } from '../../src/renderer/workspace/context.js';
import { WorkspaceDataProvider } from '../../src/renderer/workspace/workspace-data-context.js';
import { ProjectDetail } from '../../src/renderer/components/projects/ProjectDetail.js';
import { DecisionsView } from '../../src/renderer/components/decisions/DecisionsView.js';
import { DecisionDetail } from '../../src/renderer/components/decisions/DecisionDetail.js';
import { testDecision } from '../../src/renderer/components/decisions/test-decisions.js';
import {
  DecisionAskerType,
  DecisionStatus,
  WorkspaceRole,
  type AnswerDecisionInput,
  type DecisionDetailFragment,
} from '../../src/renderer/graphql/__generated__/generated.js';

const HOUR_MS = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR_MS).toISOString();
const user = (id: string, name: string) => ({ __typename: 'User' as const, id, name });
const kyle = user('u-kyle', 'Kyle');
const orca = { __typename: 'Workspace' as const, id: 'ws-1', name: 'Orca', slug: 'orca' };
const pillar = { __typename: 'Workspace' as const, id: 'ws-2', name: 'Pillar', slug: 'pillar' };

const blockedProject = { __typename: 'Project' as const, id: 'p1', name: 'Mail client' };
let syncEngine = testDecision();
const pillarBeta = testDecision({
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
  createdAt: ago(26),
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

/** Pushes the decision page's new data after a mutation, as graphcache would. */
const decisionChanges = makeSubject<DecisionDetailFragment>();

function decisionResult(operation: Operation, decision: DecisionDetailFragment) {
  return { operation, data: { decision }, stale: false, hasNext: false };
}

function answer(input: AnswerDecisionInput): DecisionDetailFragment {
  syncEngine = {
    ...syncEngine,
    status: DecisionStatus.Answered,
    chosenOption: input.chosenOption ?? null,
    answer: input.answer ?? null,
    noneOfTheOptions: input.noneOfTheOptions ?? false,
    answeredBy: kyle,
    answeredAt: new Date().toISOString(),
  };
  return syncEngine;
}

function respond(operation: Operation): Source<unknown> {
  const definition = operation.query.definitions[0] as OperationDefinitionNode;
  const result = (data: unknown) => fromValue({ operation, data, stale: false, hasNext: false });
  const legacyErrors: Record<string, string> = {
    DecisionProjectLinks: 'Cannot query field "blockedProjects" on type "Decision".',
    ProjectDecisionLinks: 'Cannot query field "blockingDecisions" on type "Project".',
  };
  const error = legacyErrors[definition.name?.value ?? ''];
  if (error && new URLSearchParams(location.search).has('legacyBackend')) {
    return fromValue({
      operation,
      error: new CombinedError({ graphQLErrors: [error] }),
      stale: false,
      hasNext: false,
    });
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
    case 'MyDecisions':
      return result({ myDecisions: [syncEngine, pillarBeta].filter((d) => d.status === 'OPEN') });
    case 'WorkspaceDecisions': {
      const status = operation.variables.status as DecisionStatus;
      return result({
        decisions: [syncEngine, rename, answered].filter((d) => d.status === status),
      });
    }
    case 'Decision': {
      const ref = operation.variables.id as string;
      const decision = [syncEngine, pillarBeta, rename, answered].find(
        (d) => d.id === ref || d.displayId === ref,
      );
      if (decision !== syncEngine) return result({ decision: decision ?? null });
      return merge([
        fromValue(decisionResult(operation, syncEngine)),
        pipe(
          decisionChanges.source,
          map((changed) => decisionResult(operation, changed)),
        ),
      ]);
    }
    case 'AnswerDecision': {
      const decision = answer(operation.variables.input as AnswerDecisionInput);
      setTimeout(() => decisionChanges.next(decision));
      return result({ answerDecision: decision });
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
  if (current.view === 'decision') {
    return <DecisionDetail decisionRef={current.id ?? current.displayId ?? ''} />;
  }
  if (current.view === 'project') return <ProjectDetail projectId={current.id} />;
  return <DecisionsView />;
}

/** Addresses follow the open workspace, as in the app. */
function Shell() {
  const { currentWorkspace } = useWorkspace();
  return (
    <NavigationProvider workspaceSlug={currentWorkspace?.slug ?? null} addressMode="hash">
      <div className="py-6">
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
