import {
  HomeCompletionKind,
  HomeQuietKind,
  type HomeOverviewQuery,
} from '../../graphql/__generated__/generated.js';
import { STATUS_LABELS } from '../../utils/task-status.js';
import { useWorkspace } from '../../workspace/context.js';
import { Button } from '../ui/Button.js';
import { SectionHeading } from '../ui/SectionHeading.js';
import { HomeLink } from './HomeLink.js';

type Overview = HomeOverviewQuery['home'];
type Completion = Overview['sinceLastVisit']['items'][number];

export function HomeActivity({
  home,
  completions,
  moreCompletions,
  completionError,
  loadingCompletions,
}: {
  home: Overview;
  completions: Completion[];
  moreCompletions?: () => void;
  completionError: boolean;
  loadingCompletions: boolean;
}) {
  const { workspaces } = useWorkspace();
  const workspaceSlug = (workspaceId: string) =>
    workspaces.find(({ id }) => id === workspaceId)?.slug;
  return (
    <div className="min-w-0 space-y-9">
      <section aria-label="Moving">
        <SectionHeading title="Moving" />
        {home.moving.items.length === 0 && (
          <p className="text-body text-fg-muted">No projects are moving.</p>
        )}
        <ul>
          {home.moving.items.slice(0, 5).map((project) => (
            <li
              key={project.projectId}
              className="space-y-1.5 border-b border-edge-subtle pb-4 pt-1 not-first:pt-4"
            >
              <div className="flex justify-between gap-3 text-body">
                <HomeLink
                  entry={{ view: 'project', id: project.projectId, projectName: project.name }}
                  slug={workspaceSlug(project.workspaceId)}
                  className="font-semibold wrap-anywhere"
                >
                  {project.name}
                </HomeLink>
                <span className="shrink-0 text-fg-muted">
                  {project.doneCount} of {project.taskCount}
                </span>
              </div>
              <progress
                className="block h-1 w-full overflow-hidden rounded-full bg-surface-inset [&::-webkit-progress-bar]:bg-surface-inset [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-fg-secondary"
                value={project.doneCount}
                max={project.taskCount}
                aria-label={`${project.name} progress`}
              />
              <p className="text-label-sm text-fg-muted wrap-anywhere">
                {project.latestTask.displayId} · {STATUS_LABELS[project.latestTask.status]} ·{' '}
                {project.latestTask.title}
              </p>
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Gone quiet">
        <SectionHeading title="Gone quiet" />
        {home.goneQuiet.items.length === 0 && (
          <p className="text-body text-fg-muted">Nothing has gone quiet.</p>
        )}
        <ul>
          {home.goneQuiet.items.slice(0, 5).map((item) => {
            const project = item.kind === HomeQuietKind.Project;
            const days = Math.floor(item.quietForSeconds / 86400);
            return (
              <li key={item.kind + item.id} className="border-b border-edge-subtle py-2">
                <div className="flex justify-between gap-3 text-body">
                  <HomeLink
                    entry={
                      project
                        ? { view: 'project', id: item.id, projectName: item.title }
                        : { view: 'task', id: item.id, displayId: item.displayId ?? undefined }
                    }
                    slug={workspaceSlug(item.workspaceId)}
                    className="wrap-anywhere"
                  >
                    {item.title}
                  </HomeLink>
                  <span className="shrink-0 text-warning">{`${days} ${days === 1 ? 'day' : 'days'}`}</span>
                </div>
                <p className="text-label-sm text-fg-muted">
                  {project
                    ? `${item.doneCount} of ${item.taskCount} done`
                    : item.status && STATUS_LABELS[item.status]}
                </p>
              </li>
            );
          })}
        </ul>
      </section>
      <section aria-label="Since you last looked">
        <SectionHeading title="Since you last looked" />
        {completions.length === 0 && (
          <p className="text-body text-fg-muted">Nothing new to show.</p>
        )}
        <ul>
          {completions.map((item) => (
            <li
              key={item.kind + item.id}
              className="grid grid-cols-[3rem_minmax(0,1fr)] gap-2 border-b border-edge-subtle py-2 text-body"
            >
              <span className="text-code text-fg-muted">
                {item.number ? `#${item.number}` : 'Done'}
              </span>
              {item.kind === HomeCompletionKind.Project ? (
                <HomeLink
                  entry={{ view: 'project', id: item.id, projectName: item.title }}
                  slug={workspaceSlug(item.workspaceId)}
                  className="wrap-anywhere"
                >
                  {item.title}
                </HomeLink>
              ) : (
                <a
                  className="focus-ring rounded-sm wrap-anywhere hover:underline"
                  href={item.url ?? undefined}
                  target="_blank"
                  rel="noreferrer"
                >
                  {item.title}
                </a>
              )}
            </li>
          ))}
        </ul>
        {completionError && (
          <p role="alert" className="mt-2 text-body text-error">
            Couldn’t load more completions. Try again.
          </p>
        )}
        {moreCompletions && (
          <Button
            variant="quiet"
            busy={loadingCompletions}
            busyLabel="Loading…"
            onClick={moreCompletions}
            className="mt-2"
          >
            Show more completions
          </Button>
        )}
      </section>
    </div>
  );
}
