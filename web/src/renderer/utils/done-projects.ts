/** Splits projects into the active ones, in order, and the done ones, latest first. */
export function splitDoneProjects<T extends { completedAt?: string | null }>(
  projects: T[],
): { active: T[]; done: T[] } {
  const active = projects.filter((project) => !project.completedAt);
  const done = projects
    .filter((project) => project.completedAt)
    .sort((a, b) => Date.parse(b.completedAt!) - Date.parse(a.completedAt!));
  return { active, done };
}
