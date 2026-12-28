import { ArrowUpRight, Scale } from 'lucide-react';
import { iconSize, iconStroke } from '../../tokens/icon-size.js';
import {
  DecisionStatus,
  type DecisionSummaryFragment,
} from '../../graphql/__generated__/generated.js';
import { useMe, useMyOpenDecisions, useWorkspaceDecisions } from '../../hooks/useGraphQL.js';
import { useNavigation } from '../../navigation/context.js';
import { useWorkspace } from '../../workspace/context.js';
import { formatRelativeTime } from '../../utils/formatRelativeTime.js';
import { EmptyState } from '../layout/EmptyState.js';
import { TaskSectionHeading } from '../tasks/TaskSectionHeading.js';
import { DecisionAsker, DecisionStatusBadge } from './DecisionStatusBadge.js';

/** How many answered decisions the page shows. */
const RECENT_ANSWERED = 10;

/**
 * Every decision waiting on you, in all your workspaces, then this
 * workspace's other open decisions and its latest answers.
 */
export function DecisionsView() {
  const { currentWorkspace } = useWorkspace();
  const workspaceId = currentWorkspace?.id ?? '';
  const { data: meData } = useMe();
  const meId = meData?.me?.id;
  const mine = useMyOpenDecisions();
  const open = useWorkspaceDecisions(workspaceId, DecisionStatus.Open);
  const answered = useWorkspaceDecisions(workspaceId, DecisionStatus.Answered, RECENT_ANSWERED);

  const waitingOnYou = mine.data?.myDecisions ?? [];
  const waitingOnOthers = (open.data?.decisions ?? []).filter((d) => d.decider.id !== meId);
  const recentlyAnswered = answered.data?.decisions ?? [];
  const loaded = mine.data !== undefined && open.data !== undefined;
  const error = mine.error ?? open.error ?? answered.error;

  return (
    <div className="px-4 max-md:pt-4 md:px-6 pb-10">
      <div className="flex items-center gap-3 mb-6">
        <h1 className="text-heading-lg font-semibold text-fg">Decisions</h1>
        {waitingOnYou.length > 0 && (
          <span className="text-label-sm text-fg-faint bg-surface-inset rounded-full px-2 py-0.5">
            {waitingOnYou.length}
          </span>
        )}
      </div>

      {error && (
        <p className="text-body-sm text-error mb-4" role="alert">
          Couldn't load decisions: {error.message}
        </p>
      )}

      {loaded &&
      waitingOnYou.length === 0 &&
      waitingOnOthers.length === 0 &&
      recentlyAnswered.length === 0 ? (
        <EmptyState
          icon={<Scale className={iconSize.lg} strokeWidth={iconStroke.lg} />}
          title="No decisions yet"
          description="When a person, agent or bot needs someone to decide something, the question appears here."
        />
      ) : (
        <div className="space-y-8">
          <DecisionSection
            title="Waiting on you"
            decisions={waitingOnYou}
            empty="Nothing is waiting on you."
            currentWorkspaceId={workspaceId}
            testId="decisions-waiting-on-you"
          />
          <DecisionSection
            title="Waiting on others"
            decisions={waitingOnOthers}
            empty="No one else has a decision open in this workspace."
            currentWorkspaceId={workspaceId}
            showDecider
            testId="decisions-waiting-on-others"
          />
          {recentlyAnswered.length > 0 && (
            <DecisionSection
              title="Recently answered"
              decisions={recentlyAnswered}
              currentWorkspaceId={workspaceId}
              showDecider
              testId="decisions-answered"
            />
          )}
        </div>
      )}
    </div>
  );
}

function DecisionSection({
  title,
  decisions,
  empty,
  currentWorkspaceId,
  showDecider = false,
  testId,
}: {
  title: string;
  decisions: DecisionSummaryFragment[];
  empty?: string;
  currentWorkspaceId: string;
  showDecider?: boolean;
  testId: string;
}) {
  return (
    <section data-testid={testId}>
      <TaskSectionHeading title={title} count={decisions.length} />
      {decisions.length === 0 ? (
        <p className="text-body-sm text-fg-faint">{empty}</p>
      ) : (
        <ul className="space-y-1.5">
          {decisions.map((decision) => (
            <li key={decision.id}>
              <DecisionRow
                decision={decision}
                otherWorkspace={
                  decision.workspace.id !== currentWorkspaceId ? decision.workspace.name : null
                }
                showDecider={showDecider}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** One decision in a list: opens it on click. */
function DecisionRow({
  decision,
  otherWorkspace = null,
  showDecider = false,
}: {
  decision: DecisionSummaryFragment;
  /** The decision's workspace name, when it isn't the open one. */
  otherWorkspace?: string | null;
  showDecider?: boolean;
}) {
  const { navigate } = useNavigation();
  const open = () => navigate({ view: 'decision', id: decision.id, displayId: decision.displayId });
  const blocked = decision.blockedTasks.length;
  const details = [
    <span className="inline-flex items-center gap-1">
      Asked by <DecisionAsker asker={decision.askedBy} />
    </span>,
    showDecider && `${decision.decider.name} decides`,
    blocked > 0 && `Blocks ${blocked} ${blocked === 1 ? 'task' : 'tasks'}`,
    formatRelativeTime(decision.answeredAt ?? decision.createdAt),
  ].filter(Boolean);

  return (
    <button
      type="button"
      onClick={open}
      data-testid="decision-row"
      className="group w-full text-left flex items-start gap-3 px-3 py-2.5 bg-surface-raised border border-edge-subtle rounded-md transition-colors hover:bg-surface-hover/40 hover:border-edge"
    >
      <span className="text-fg-muted font-mono text-code flex-shrink-0 pt-0.5">
        {decision.displayId}
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-fg text-body-sm max-md:line-clamp-2 max-md:break-words md:truncate">
          {decision.title ?? decision.question}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-label-sm text-fg-faint">
          {otherWorkspace && (
            <span className="text-fg-muted bg-surface-inset rounded-sm px-1.5">
              {otherWorkspace}
            </span>
          )}
          {details.map((detail, index) => (
            <span key={index} className="inline-flex items-center gap-2">
              {index > 0 && <span aria-hidden="true">·</span>}
              {detail}
            </span>
          ))}
        </span>
      </span>
      {decision.status !== DecisionStatus.Open && <DecisionStatusBadge status={decision.status} />}
      <ArrowUpRight
        className={`${iconSize.xs} text-fg-faint opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0 mt-1`}
      />
    </button>
  );
}
