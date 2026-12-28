import {
  DecisionStatus,
  TaskStatus,
  type ProjectsOverviewQuery,
} from '../../graphql/__generated__/generated.js';
import { splitDoneProjects } from '../../utils/done-projects.js';

type Workspace = ProjectsOverviewQuery['workspaces'][number];
type Project = Workspace['projects'][number];

export type OverviewProject = Project & {
  workspace: Pick<Workspace, 'id' | 'name' | 'slug'>;
  doneCount: number;
  openCount: number;
  taskCount: number;
  needsYou: number;
  quietDays: number;
  started: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function groupProjects(workspaces: Workspace[], userId: string, now: number) {
  const projects = workspaces.flatMap((workspace) =>
    workspace.projects.map((project): OverviewProject => {
      const tasks = project.tasks.filter((task) => task.status !== TaskStatus.Cancelled);
      const openTasks = tasks.filter((task) => task.status !== TaskStatus.Done);
      const decisions = [
        ...project.blockingDecisions,
        ...openTasks.flatMap((task) => task.blockingDecisions),
      ];
      const needsYou = new Set(
        decisions
          .filter(
            (decision) => decision.status === DecisionStatus.Open && decision.decider.id === userId,
          )
          .map((decision) => decision.id),
      ).size;
      const lastChange = project.tasks.reduce(
        (latest, task) =>
          Math.max(
            latest,
            Date.parse(task.updatedAt),
            task.pullRequestsChangedAt ? Date.parse(task.pullRequestsChangedAt) : 0,
          ),
        Date.parse(project.updatedAt),
      );
      return {
        ...project,
        workspace,
        doneCount: tasks.length - openTasks.length,
        openCount: openTasks.length,
        taskCount: tasks.length,
        needsYou,
        quietDays: Math.max(0, Math.floor((now - lastChange) / DAY_MS)),
        started: tasks.some((task) => task.status !== TaskStatus.Todo),
      };
    }),
  );
  const { active, done } = splitDoneProjects(projects);
  return {
    working: active
      .filter((project) => project.doneWhen.length && project.started)
      .sort((a, b) => Number(b.needsYou > 0) - Number(a.needsYou > 0)),
    notStarted: active.filter((project) => project.doneWhen.length && !project.started),
    lists: active
      .filter((project) => !project.doneWhen.length)
      .sort((a, b) => b.openCount - a.openCount),
    done,
  };
}
